import { isSameOrDescendantPath, remapRenamedPath } from "../lib/relativePath";
import type { DocumentState } from "../types/vault";
import type { VaultnEventBus } from "./eventBus";
import { Store } from "./store";
import type { VaultService } from "./vaultService";

const DEFAULT_AUTOSAVE_DELAY_MS = 350;

function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Unexpected operation error";
}

interface OpenDocumentRecord {
  readonly docId: number;
  relativePath: string;
  state: DocumentState;
  loadToken: number;
  saveTimer: ReturnType<typeof setTimeout> | null;
  inFlightSave: Promise<void> | null;
  pendingClose: boolean;
}

/**
 * Central source of truth for open note documents, exposed by `relativePath`.
 * Internally each open document has a path-independent `docId` so in-flight
 * loads and saves land on the current path even if the file is moved mid-flight.
 * Also tracks `lastKnownHash` / `lastKnownMtime` to prevent 350ms autosave
 * from silently overwriting external edits.
 */
export class DocumentStore extends Store<ReadonlyMap<string, DocumentState>> {
  private readonly recordsById = new Map<number, OpenDocumentRecord>();
  private readonly idByPath = new Map<string, number>();
  private nextDocId = 1;
  private nextLoadToken = 1;
  private readonly unsubscribers: (() => void)[] = [];

  constructor(
    private readonly vaultService: VaultService,
    private readonly eventBus: VaultnEventBus,
    private readonly autosaveDelayMs: number = DEFAULT_AUTOSAVE_DELAY_MS,
  ) {
    super(new Map());
    this.connect();
  }

  /**
   * Idempotently subscribe to `EventBus` lifecycle events.
   * Safe to call repeatedly across React StrictMode mount/unmount/remount cycles.
   */
  connect(): void {
    if (this.unsubscribers.length > 0) {
      return;
    }

    this.unsubscribers.push(
      this.eventBus.on("file:moved", ({ fromPath, toPath }) => {
        this.handleMoved(fromPath, toPath);
      }),
      this.eventBus.on("file:deleted", ({ relativePath }) => {
        this.handleDeleted(relativePath);
      }),
      this.eventBus.on("vault:opened", () => {
        this.clearAll();
      }),
      this.eventBus.on("vault:closed", () => {
        this.clearAll();
      }),
    );

    // Reschedule autosave for any dirty, non-conflicted documents left without a timer.
    for (const record of this.recordsById.values()) {
      if (
        !record.pendingClose &&
        !record.state.isLoading &&
        !record.state.loadFailed &&
        record.state.externalConflict === null &&
        record.state.content !== record.state.savedContent &&
        record.saveTimer === null &&
        record.inFlightSave === null
      ) {
        this.scheduleAutosave(record);
      }
    }
  }

  /**
   * Detach `EventBus` subscriptions and clear pending timers without destroying
   * the store instance, allowing `connect()` to cleanly re-attach later.
   */
  disconnect(): void {
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers.length = 0;

    for (const record of this.recordsById.values()) {
      this.clearRecordTimer(record);
    }
  }

  get(relativePath: string): DocumentState | undefined {
    return this.getSnapshot().get(relativePath);
  }

  async open(relativePath: string): Promise<void> {
    const existing = this.getRecordByPath(relativePath);
    if (existing) {
      existing.pendingClose = false;
      if (!existing.state.loadFailed) {
        return;
      }
    }

    await this.loadFromDisk(relativePath, existing);
  }

  /**
   * Re-read an already-open document from disk (e.g. after `mergeNotes` updates it).
   * Does nothing if the document is not currently open.
   */
  async reload(relativePath: string): Promise<void> {
    const existing = this.getRecordByPath(relativePath);
    if (!existing) {
      return;
    }
    existing.pendingClose = false;
    await this.loadFromDisk(relativePath, existing);
  }

  /**
   * React to an external filesystem modification reported by the Rust watcher.
   * Clean buffers reload silently; dirty buffers pause 350ms autosave and enter conflict state.
   */
  async handleExternalModified(relativePath: string): Promise<void> {
    const record = this.getRecordByPath(relativePath);
    if (!record || record.state.isLoading || record.pendingClose) {
      return;
    }

    const { docId } = record;
    let diskFile;
    try {
      diskFile = await this.vaultService.readNote(record.relativePath);
    } catch {
      return;
    }

    const latest = this.recordsById.get(docId);
    if (!latest || latest.state.isLoading || latest.pendingClose) {
      return;
    }

    if (
      latest.state.lastKnownHash !== null &&
      diskFile.hash === latest.state.lastKnownHash &&
      latest.state.externalConflict === null
    ) {
      return;
    }

    const isDirty =
      latest.state.content !== latest.state.savedContent ||
      latest.inFlightSave !== null;

    if (!isDirty) {
      this.clearRecordTimer(latest);
      latest.state = {
        ...latest.state,
        content: diskFile.content,
        savedContent: diskFile.content,
        lastKnownHash: diskFile.hash,
        lastKnownMtime: diskFile.modifiedMs ?? null,
        externalConflict: null,
        loadFailed: false,
        saveStatus: "saved",
        errorMessage: null,
      };
      this.publishSnapshot();
      return;
    }

    // Dirty buffer: pause 350ms autosave immediately so we never overwrite external edits.
    this.clearRecordTimer(latest);
    latest.state = {
      ...latest.state,
      externalConflict: "modified",
      saveStatus: "dirty",
      errorMessage: null,
    };
    this.publishSnapshot();
  }

  /**
   * React to an external deletion reported by the Rust watcher.
   * Pauses autosave and marks open documents as externally deleted without crashing.
   */
  handleExternalDeleted(deletedPath: string): void {
    let changed = false;

    for (const record of this.recordsById.values()) {
      if (isSameOrDescendantPath(record.relativePath, deletedPath)) {
        this.clearRecordTimer(record);
        if (record.state.externalConflict !== "deleted") {
          record.state = {
            ...record.state,
            externalConflict: "deleted",
            errorMessage: null,
          };
          changed = true;
        }
      }
    }

    if (changed) {
      this.publishSnapshot();
    }
  }

  /** Discard local unsaved edits and reload the latest disk contents. */
  async resolveConflictReload(relativePath: string): Promise<void> {
    const record = this.getRecordByPath(relativePath);
    if (!record) {
      return;
    }
    this.clearRecordTimer(record);
    await this.loadFromDisk(record.relativePath, record);
  }

  /** Overwrite disk (or recreate if externally deleted) with local buffer and resume autosave. */
  async resolveConflictKeepMine(relativePath: string): Promise<void> {
    const record = this.getRecordByPath(relativePath);
    if (!record || record.state.isLoading || record.state.loadFailed) {
      return;
    }

    if (record.state.externalConflict === "deleted") {
      await this.recreateById(record.docId);
      return;
    }

    await this.saveById(record.docId, { force: true });
  }

  private async loadFromDisk(
    relativePath: string,
    existing: OpenDocumentRecord | undefined,
  ): Promise<void> {
    const token = this.nextLoadToken++;
    let record: OpenDocumentRecord;

    if (existing) {
      this.clearRecordTimer(existing);
      existing.loadToken = token;
      existing.state = {
        relativePath: existing.relativePath,
        content: "",
        savedContent: "",
        lastKnownHash: null,
        lastKnownMtime: null,
        externalConflict: null,
        isLoading: true,
        loadFailed: false,
        saveStatus: "saved",
        errorMessage: null,
      };
      record = existing;
    } else {
      const docId = this.nextDocId++;
      record = {
        docId,
        relativePath,
        state: {
          relativePath,
          content: "",
          savedContent: "",
          lastKnownHash: null,
          lastKnownMtime: null,
          externalConflict: null,
          isLoading: true,
          loadFailed: false,
          saveStatus: "saved",
          errorMessage: null,
        },
        loadToken: token,
        saveTimer: null,
        inFlightSave: null,
        pendingClose: false,
      };
      this.recordsById.set(docId, record);
      this.idByPath.set(relativePath, docId);
    }

    const { docId } = record;
    this.publishSnapshot();

    try {
      const loaded = await this.vaultService.readNote(relativePath);
      const latest = this.recordsById.get(docId);
      if (!latest || latest.loadToken !== token) {
        return;
      }
      latest.state = {
        relativePath: latest.relativePath,
        content: loaded.content,
        savedContent: loaded.content,
        lastKnownHash: loaded.hash,
        lastKnownMtime: loaded.modifiedMs ?? null,
        externalConflict: null,
        isLoading: false,
        loadFailed: false,
        saveStatus: "saved",
        errorMessage: null,
      };
      this.publishSnapshot();
    } catch (err) {
      const latest = this.recordsById.get(docId);
      if (!latest || latest.loadToken !== token) {
        return;
      }
      const message = formatError(err);
      latest.state = {
        relativePath: latest.relativePath,
        content: "",
        savedContent: "",
        lastKnownHash: null,
        lastKnownMtime: null,
        externalConflict: null,
        isLoading: false,
        loadFailed: true,
        saveStatus: "error",
        errorMessage: message,
      };
      this.publishSnapshot();
    }
  }

  updateContent(relativePath: string, nextContent: string): void {
    const record = this.getRecordByPath(relativePath);
    if (!record || record.state.isLoading || record.state.loadFailed) {
      return;
    }

    const isDirty = nextContent !== record.state.savedContent;
    record.state = {
      ...record.state,
      content: nextContent,
      saveStatus: isDirty ? "dirty" : "saved",
      errorMessage: null,
    };
    this.publishSnapshot();

    this.clearRecordTimer(record);
    if (isDirty && record.state.externalConflict === null) {
      this.scheduleAutosave(record);
    }
  }

  async saveNow(relativePath: string): Promise<void> {
    const record = this.getRecordByPath(relativePath);
    if (!record) {
      return;
    }
    await this.saveById(record.docId);
  }

  /**
   * Immediately persist pending edits for `relativePath` without closing it.
   * Useful on tab switches so edits land on disk without waiting for the debounce timer.
   */
  async flush(relativePath: string): Promise<void> {
    const record = this.getRecordByPath(relativePath);
    if (!record) {
      return;
    }
    await this.flushById(record.docId);
  }

  /**
   * Flush any unsaved changes (or in-flight save) for `relativePath`, then close it
   * unless the document was reopened while the flush was in flight.
   */
  async flushAndClose(relativePath: string): Promise<void> {
    const record = this.getRecordByPath(relativePath);
    if (!record) {
      return;
    }

    const { docId } = record;
    record.pendingClose = true;
    this.clearRecordTimer(record);

    if (this.needsFlush(record)) {
      await this.flushById(docId);
    }

    const latest = this.recordsById.get(docId);
    if (latest && latest.pendingClose) {
      this.removeRecord(latest);
      this.publishSnapshot();
    }
  }

  /**
   * Immediately flush every dirty or currently-saving document to disk.
   * Call before switching or closing a vault so pending edits are never lost.
   */
  async flushAll(): Promise<void> {
    const docIds = [...this.recordsById.keys()];
    await Promise.all(docIds.map((docId) => this.flushById(docId)));
  }

  close(relativePath: string): void {
    const record = this.getRecordByPath(relativePath);
    if (!record) {
      return;
    }
    this.removeRecord(record);
    this.publishSnapshot();
  }

  clearAll(): void {
    for (const record of this.recordsById.values()) {
      this.clearRecordTimer(record);
    }
    this.recordsById.clear();
    this.idByPath.clear();
    if (this.getSnapshot().size > 0) {
      this.setState(new Map());
    }
  }

  dispose(): void {
    this.disconnect();
    this.clearAll();
  }

  private getRecordByPath(relativePath: string): OpenDocumentRecord | undefined {
    const docId = this.idByPath.get(relativePath);
    return docId === undefined ? undefined : this.recordsById.get(docId);
  }

  private needsFlush(record: OpenDocumentRecord): boolean {
    if (record.inFlightSave !== null) {
      return true;
    }
    if (
      record.state.isLoading ||
      record.state.loadFailed ||
      record.state.externalConflict !== null
    ) {
      return false;
    }
    return record.state.content !== record.state.savedContent;
  }

  private async flushById(docId: number): Promise<void> {
    const record = this.recordsById.get(docId);
    if (!record) {
      return;
    }
    this.clearRecordTimer(record);

    while (true) {
      const pending = this.recordsById.get(docId)?.inFlightSave ?? null;
      if (!pending) {
        break;
      }
      await pending;
    }

    const latest = this.recordsById.get(docId);
    if (
      latest &&
      !latest.state.isLoading &&
      !latest.state.loadFailed &&
      latest.state.externalConflict === null &&
      latest.state.content !== latest.state.savedContent
    ) {
      await this.saveById(docId);
    }
  }

  private async recreateById(docId: number): Promise<void> {
    const current = this.recordsById.get(docId);
    if (!current || current.state.isLoading || current.state.loadFailed) {
      return;
    }
    this.clearRecordTimer(current);

    const savePath = current.relativePath;
    const contentSnapshot = current.state.content;
    current.state = {
      ...current.state,
      saveStatus: "saving",
      errorMessage: null,
    };
    this.publishSnapshot();

    try {
      const result = await this.vaultService.recreateNote(savePath, contentSnapshot);
      const latest = this.recordsById.get(docId);
      if (!latest) {
        return;
      }
      const unchanged = latest.state.content === contentSnapshot;
      latest.state = {
        ...latest.state,
        savedContent: contentSnapshot,
        lastKnownHash: result.hash,
        lastKnownMtime: result.modifiedMs ?? null,
        externalConflict: null,
        saveStatus: unchanged ? "saved" : "dirty",
        errorMessage: null,
      };
      this.publishSnapshot();
      if (!unchanged && !latest.pendingClose && this.unsubscribers.length > 0) {
        this.scheduleAutosave(latest);
      }
    } catch (err) {
      const latest = this.recordsById.get(docId);
      if (!latest) {
        return;
      }
      latest.state = {
        ...latest.state,
        saveStatus: "error",
        errorMessage: formatError(err),
      };
      this.publishSnapshot();
    }
  }

  private async saveById(
    docId: number,
    options: { force?: boolean } = {},
  ): Promise<void> {
    const initial = this.recordsById.get(docId);
    if (!initial) {
      return;
    }
    this.clearRecordTimer(initial);

    // Serialize saves per document so concurrent triggers never write out of order.
    while (true) {
      const pending = this.recordsById.get(docId)?.inFlightSave ?? null;
      if (!pending) {
        break;
      }
      await pending;
    }

    const current = this.recordsById.get(docId);
    if (!current || current.state.isLoading || current.state.loadFailed) {
      return;
    }
    if (!options.force && current.state.externalConflict !== null) {
      return;
    }

    const savePath = current.relativePath;
    const contentSnapshot = current.state.content;
    const expectedHash = options.force ? null : current.state.lastKnownHash;
    current.state = {
      ...current.state,
      saveStatus: "saving",
      errorMessage: null,
    };
    this.publishSnapshot();

    let savePromise: Promise<void> | null = null;
    savePromise = (async () => {
      try {
        const result = await this.vaultService.saveNote(
          savePath,
          contentSnapshot,
          expectedHash,
        );
        const latest = this.recordsById.get(docId);
        if (!latest) {
          return;
        }
        if (result.conflict) {
          this.clearRecordTimer(latest);
          latest.state = {
            ...latest.state,
            externalConflict: "modified",
            saveStatus: "dirty",
            errorMessage: null,
          };
          this.publishSnapshot();
          return;
        }

        const unchanged = latest.state.content === contentSnapshot;
        latest.state = {
          ...latest.state,
          savedContent: contentSnapshot,
          lastKnownHash: result.hash,
          lastKnownMtime: result.modifiedMs ?? null,
          externalConflict: null,
          saveStatus: unchanged ? "saved" : "dirty",
          errorMessage: null,
        };
        this.publishSnapshot();
        if (
          !unchanged &&
          !latest.pendingClose &&
          latest.saveTimer === null &&
          latest.state.externalConflict === null &&
          this.unsubscribers.length > 0
        ) {
          this.scheduleAutosave(latest);
        }
      } catch (err) {
        const message = formatError(err);
        const latest = this.recordsById.get(docId);
        if (!latest) {
          return;
        }
        latest.state = {
          ...latest.state,
          saveStatus: "error",
          errorMessage: message,
        };
        this.publishSnapshot();
      } finally {
        const latest = this.recordsById.get(docId);
        if (latest && latest.inFlightSave === savePromise) {
          latest.inFlightSave = null;
        }
      }
    })();

    current.inFlightSave = savePromise;
    await savePromise;
  }

  private handleMoved(fromPath: string, toPath: string): void {
    let changed = false;

    for (const record of this.recordsById.values()) {
      const remapped = remapRenamedPath(record.relativePath, fromPath, toPath);
      if (remapped !== record.relativePath) {
        changed = true;
        record.relativePath = remapped;
        record.state = { ...record.state, relativePath: remapped };
      }
    }

    if (!changed) {
      return;
    }

    this.idByPath.clear();
    for (const record of this.recordsById.values()) {
      this.idByPath.set(record.relativePath, record.docId);
    }
    this.publishSnapshot();
  }

  private handleDeleted(deletedPath: string): void {
    let changed = false;

    for (const record of [...this.recordsById.values()]) {
      if (isSameOrDescendantPath(record.relativePath, deletedPath)) {
        changed = true;
        this.removeRecord(record);
      }
    }

    if (changed) {
      this.publishSnapshot();
    }
  }

  private scheduleAutosave(record: OpenDocumentRecord): void {
    this.clearRecordTimer(record);
    if (record.state.externalConflict !== null) {
      return;
    }
    const { docId } = record;
    record.saveTimer = setTimeout(() => {
      const current = this.recordsById.get(docId);
      if (current) {
        current.saveTimer = null;
      }
      void this.saveById(docId);
    }, this.autosaveDelayMs);
  }

  private clearRecordTimer(record: OpenDocumentRecord): void {
    if (record.saveTimer !== null) {
      clearTimeout(record.saveTimer);
      record.saveTimer = null;
    }
  }

  private removeRecord(record: OpenDocumentRecord): void {
    this.clearRecordTimer(record);
    this.recordsById.delete(record.docId);
    if (this.idByPath.get(record.relativePath) === record.docId) {
      this.idByPath.delete(record.relativePath);
    }
  }

  private publishSnapshot(): void {
    const next = new Map<string, DocumentState>();
    for (const record of this.recordsById.values()) {
      next.set(record.relativePath, record.state);
    }
    this.setState(next);
  }
}
