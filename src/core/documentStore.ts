import { isSameOrDescendantPath, remapRenamedPath } from "../lib/relativePath";
import type { DocumentState } from "../types/vault";
import type { VaultnEventBus } from "./eventBus";
import { Store } from "./store";
import type { VaultService } from "./vaultService";

const DEFAULT_AUTOSAVE_DELAY_MS = 800;

function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Unexpected operation error";
}

/**
 * Central source of truth for open note documents, keyed by `relativePath`.
 * Multiple tabs/panes pointing at the same file share one `DocumentState`.
 */
export class DocumentStore extends Store<ReadonlyMap<string, DocumentState>> {
  private readonly saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly loadTokens = new Map<string, number>();
  private nextLoadToken = 1;
  private readonly unsubscribers: (() => void)[] = [];

  constructor(
    private readonly vaultService: VaultService,
    eventBus: VaultnEventBus,
    private readonly autosaveDelayMs: number = DEFAULT_AUTOSAVE_DELAY_MS,
  ) {
    super(new Map());

    this.unsubscribers.push(
      eventBus.on("file:moved", ({ fromPath, toPath }) => {
        this.handleMoved(fromPath, toPath);
      }),
      eventBus.on("file:deleted", ({ relativePath }) => {
        this.handleDeleted(relativePath);
      }),
      eventBus.on("vault:opened", () => {
        this.clearAll();
      }),
      eventBus.on("vault:closed", () => {
        this.clearAll();
      }),
    );
  }

  get(relativePath: string): DocumentState | undefined {
    return this.getSnapshot().get(relativePath);
  }

  async open(relativePath: string): Promise<void> {
    const existing = this.get(relativePath);
    if (existing && !existing.loadFailed) {
      return;
    }

    const token = this.nextLoadToken++;
    this.loadTokens.set(relativePath, token);

    const loadingDoc: DocumentState = {
      relativePath,
      content: "",
      savedContent: "",
      isLoading: true,
      loadFailed: false,
      saveStatus: "saved",
      errorMessage: null,
    };
    this.mutate((next) => next.set(relativePath, loadingDoc));

    try {
      const content = await this.vaultService.readNote(relativePath);
      if (this.loadTokens.get(relativePath) !== token) {
        return;
      }
      this.mutate((next) => {
        if (!next.has(relativePath)) return;
        next.set(relativePath, {
          relativePath,
          content,
          savedContent: content,
          isLoading: false,
          loadFailed: false,
          saveStatus: "saved",
          errorMessage: null,
        });
      });
    } catch (err) {
      if (this.loadTokens.get(relativePath) !== token) {
        return;
      }
      const message = formatError(err);
      this.mutate((next) => {
        if (!next.has(relativePath)) return;
        next.set(relativePath, {
          relativePath,
          content: "",
          savedContent: "",
          isLoading: false,
          loadFailed: true,
          saveStatus: "error",
          errorMessage: message,
        });
      });
    }
  }

  updateContent(relativePath: string, nextContent: string): void {
    const current = this.get(relativePath);
    if (!current || current.isLoading || current.loadFailed) {
      return;
    }

    const isDirty = nextContent !== current.savedContent;
    this.mutate((next) => {
      next.set(relativePath, {
        ...current,
        content: nextContent,
        saveStatus: isDirty ? "dirty" : "saved",
        errorMessage: null,
      });
    });

    this.clearTimer(relativePath);
    if (isDirty) {
      const timer = setTimeout(() => {
        this.saveTimers.delete(relativePath);
        void this.saveNow(relativePath);
      }, this.autosaveDelayMs);
      this.saveTimers.set(relativePath, timer);
    }
  }

  async saveNow(relativePath: string): Promise<void> {
    this.clearTimer(relativePath);
    const current = this.get(relativePath);
    if (!current || current.isLoading || current.loadFailed) {
      return;
    }

    const contentSnapshot = current.content;
    this.mutate((next) => {
      const latest = next.get(relativePath);
      if (!latest) return;
      next.set(relativePath, {
        ...latest,
        saveStatus: "saving",
        errorMessage: null,
      });
    });

    try {
      await this.vaultService.saveNote(relativePath, contentSnapshot);
      this.mutate((next) => {
        const latest = next.get(relativePath);
        if (!latest) return;
        const unchanged = latest.content === contentSnapshot;
        next.set(relativePath, {
          ...latest,
          savedContent: contentSnapshot,
          saveStatus: unchanged ? "saved" : "dirty",
          errorMessage: null,
        });
      });
    } catch (err) {
      const message = formatError(err);
      this.mutate((next) => {
        const latest = next.get(relativePath);
        if (!latest) return;
        next.set(relativePath, {
          ...latest,
          saveStatus: "error",
          errorMessage: message,
        });
      });
    }
  }

  close(relativePath: string): void {
    this.clearTimer(relativePath);
    this.loadTokens.delete(relativePath);
    if (!this.getSnapshot().has(relativePath)) {
      return;
    }
    this.mutate((next) => {
      next.delete(relativePath);
    });
  }

  clearAll(): void {
    for (const timer of this.saveTimers.values()) {
      clearTimeout(timer);
    }
    this.saveTimers.clear();
    this.loadTokens.clear();
    if (this.getSnapshot().size > 0) {
      this.setState(new Map());
    }
  }

  dispose(): void {
    this.clearAll();
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers.length = 0;
  }

  private handleMoved(fromPath: string, toPath: string): void {
    const current = this.getSnapshot();
    let changed = false;
    const next = new Map<string, DocumentState>();

    for (const [key, doc] of current.entries()) {
      const remapped = remapRenamedPath(key, fromPath, toPath);
      if (remapped !== key) {
        changed = true;
        this.remapTimer(key, remapped);
        this.loadTokens.delete(key);
        next.set(remapped, { ...doc, relativePath: remapped });
      } else {
        next.set(key, doc);
      }
    }

    if (changed) {
      this.setState(next);
    }
  }

  private handleDeleted(deletedPath: string): void {
    const current = this.getSnapshot();
    let changed = false;
    const next = new Map<string, DocumentState>();

    for (const [key, doc] of current.entries()) {
      if (isSameOrDescendantPath(key, deletedPath)) {
        changed = true;
        this.clearTimer(key);
        this.loadTokens.delete(key);
      } else {
        next.set(key, doc);
      }
    }

    if (changed) {
      this.setState(next);
    }
  }

  private remapTimer(oldPath: string, newPath: string): void {
    const timer = this.saveTimers.get(oldPath);
    if (timer === undefined) {
      return;
    }
    clearTimeout(timer);
    this.saveTimers.delete(oldPath);
    const nextTimer = setTimeout(() => {
      this.saveTimers.delete(newPath);
      void this.saveNow(newPath);
    }, this.autosaveDelayMs);
    this.saveTimers.set(newPath, nextTimer);
  }

  private clearTimer(relativePath: string): void {
    const timer = this.saveTimers.get(relativePath);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.saveTimers.delete(relativePath);
    }
  }

  private mutate(updater: (next: Map<string, DocumentState>) => void): void {
    const next = new Map(this.getSnapshot());
    updater(next);
    this.setState(next);
  }
}
