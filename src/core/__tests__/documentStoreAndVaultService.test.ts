import { describe, expect, it, vi } from "vitest";
import type { VaultFsApi } from "../../lib/vaultFs";
import { DocumentStore } from "../documentStore";
import { EventBus, type InktineEvents } from "../eventBus";
import { VaultService } from "../vaultService";

function makeNoteFile(content: string, hash = `hash:${content}`, modifiedMs = 1000) {
  return { content, hash, modifiedMs };
}

function createMockFs(overrides: Partial<VaultFsApi> = {}): VaultFsApi {
  return {
    getAppState: vi.fn().mockResolvedValue({ name: "MyVault" }),
    pickAndOpenVault: vi.fn().mockResolvedValue({ name: "PickedVault" }),
    openRecentVault: vi.fn().mockResolvedValue({ name: "RecentVault" }),
    removeRecentVault: vi.fn().mockResolvedValue({
      zoomLevel: 1,
      swapSidebars: false,
      sidebarOpen: true,
      rightPanelOpen: false,
      leftSidebarWidth: 260,
      rightPanelWidth: 260,
      leftSidebarPanels: ["explorer", "bookmarks"],
      rightSidebarPanels: ["inspector"],
      recentVaults: [],
      keybindings: {},
      editor: {
        fontFamily: "",
        readableLineWidth: true,
        lineHeight: 1.7,
        tabSize: 2,
        autoPairBrackets: true,
        wrapSelection: true,
        showInlineTitle: true,
      },
      language: "auto",
      autoTrashUnusedAttachments: true,
      unusedAttachmentGraceMinutes: 15,
      checkUpdatesOnStartup: true,
    }),
    createAndOpenVault: vi.fn().mockResolvedValue(null),
    closeVault: vi.fn().mockResolvedValue(undefined),
    listVaultTree: vi.fn().mockResolvedValue([]),
    readNote: vi.fn().mockResolvedValue(makeNoteFile("initial content")),
    writeNote: vi
      .fn()
      .mockImplementation((_path: string, content: string) =>
        Promise.resolve({ hash: `hash:${content}`, modifiedMs: 2000, conflict: false }),
      ),
    recreateNote: vi
      .fn()
      .mockImplementation((_path: string, content: string) =>
        Promise.resolve({ hash: `hash:${content}`, modifiedMs: 3000, conflict: false }),
      ),
    saveAttachment: vi
      .fn()
      .mockImplementation((fileName: string) => Promise.resolve(`attachments/${fileName}`)),
    consumeDroppedAttachments: vi
      .fn()
      .mockResolvedValue({ savedPaths: [], errors: [] }),
    importClipboardFiles: vi
      .fn()
      .mockResolvedValue({ savedPaths: [], errors: [] }),
    readBinaryFile: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
    openAttachmentsFolder: vi.fn().mockResolvedValue(undefined),
    scanUnusedAttachments: vi.fn().mockResolvedValue({ files: [], totalBytes: 0 }),
    trashUnusedAttachments: vi
      .fn()
      .mockResolvedValue({ trashedCount: 0, freedBytes: 0, failedCount: 0 }),
    createNote: vi.fn().mockResolvedValue({
      name: "new.md",
      relativePath: "new.md",
      kind: "file",
    }),
    createFolder: vi.fn().mockResolvedValue({
      name: "sub",
      relativePath: "sub",
      kind: "folder",
      children: [],
    }),
    renameEntry: vi.fn().mockImplementation((_from: string, to: string) =>
      Promise.resolve(to),
    ),
    moveEntry: vi.fn().mockImplementation((source: string, targetDir: string) => {
      const name = source.split("/").pop() ?? source;
      return Promise.resolve(targetDir ? `${targetDir}/${name}` : name);
    }),
    trashEntry: vi.fn().mockImplementation((relPath: string) =>
      Promise.resolve({ relativePath: relPath, deletedAtSec: 1700000000 }),
    ),
    restoreTrashedEntry: vi.fn().mockImplementation((relPath: string) =>
      Promise.resolve(relPath),
    ),
    deleteEntryPermanently: vi.fn().mockResolvedValue(undefined),
    duplicateNote: vi.fn().mockResolvedValue("new 1.md"),
    mergeNotes: vi.fn().mockImplementation((sourceRelPath: string) =>
      Promise.resolve({ relativePath: sourceRelPath, deletedAtSec: 1700000000 }),
    ),
    revealInFileManager: vi.fn().mockResolvedValue(undefined),
    getEntryAbsolutePath: vi.fn().mockImplementation((relPath: string) =>
      Promise.resolve(`/vault/${relPath}`),
    ),
    openExternalUrl: vi.fn().mockResolvedValue(undefined),
    checkForUpdates: vi.fn().mockResolvedValue({
      currentVersion: "1.0",
      latestVersion: "1.0",
      updateAvailable: false,
      releaseUrl: "https://github.com/mebektas/inktine/releases/latest",
    }),
    readVaultSettings: vi.fn().mockResolvedValue({
      defaultNoteExtension: "md",
      sortOrder: "nameAsc",
      showHiddenFiles: false,
      showAttachmentsFolder: false,
      excludedFolders: [],
    }),
    writeVaultSettings: vi.fn().mockImplementation((s) => Promise.resolve(s)),
    readAppSettings: vi.fn().mockResolvedValue({
      zoomLevel: 1,
      swapSidebars: false,
      sidebarOpen: true,
      rightPanelOpen: false,
      leftSidebarWidth: 260,
      rightPanelWidth: 260,
      leftSidebarPanels: ["explorer", "bookmarks"],
      rightSidebarPanels: ["inspector"],
      recentVaults: [],
      keybindings: {},
      editor: {
        fontFamily: "",
        readableLineWidth: true,
        lineHeight: 1.7,
        tabSize: 2,
        autoPairBrackets: true,
        wrapSelection: true,
        showInlineTitle: true,
      },
      language: "auto",
      autoTrashUnusedAttachments: true,
      unusedAttachmentGraceMinutes: 15,
      checkUpdatesOnStartup: true,
    }),
    writeAppSettings: vi.fn().mockImplementation((s) => Promise.resolve(s)),
    setWindowZoom: vi.fn().mockImplementation((z) => Promise.resolve(z)),
    saveWindowState: vi.fn().mockResolvedValue(undefined),
    readVaultTheme: vi.fn().mockResolvedValue({
      mode: "dark",
      darkSurface: "classic",
      lightSurface: "paper",
      useCustomAccent: false,
      accentColor: "#0078d4",
      editorFontSize: 14,
      enabledSnippets: [],
    }),
    writeVaultTheme: vi.fn().mockImplementation((t) => Promise.resolve(t)),
    readVaultLayout: vi.fn().mockResolvedValue({
      version: 1,
      root: { kind: "leaf", id: "pane-1", tabs: [], activeTabId: null },
      focusedPaneId: "pane-1",
    }),
    writeVaultLayout: vi.fn().mockImplementation((l) => Promise.resolve(l)),
    loadBookmarks: vi.fn().mockResolvedValue({ version: 1, items: [] }),
    saveBookmarks: vi.fn().mockImplementation((b) => Promise.resolve(b)),
    listCssSnippets: vi.fn().mockResolvedValue([]),
    listSystemFonts: vi.fn().mockResolvedValue([]),
    scanVaultSpotlightIndex: vi.fn().mockResolvedValue({ files: [], folders: [] }),
    scanSpotlightFileTags: vi.fn().mockResolvedValue([]),
    searchVault: vi.fn().mockResolvedValue({
      files: [],
      totalFiles: 0,
      totalMatches: 0,
      truncated: false,
    }),
    getNoteBacklinks: vi.fn().mockResolvedValue({
      linked: [],
      unlinked: [],
      outgoing: [],
    }),
    getVaultTags: vi.fn().mockResolvedValue([]),
    getWikilinkCandidates: vi.fn().mockResolvedValue([]),
    getVaultGraph: vi.fn().mockResolvedValue({ nodes: [], edges: [] }),
    rewriteWikilinksForMove: vi.fn().mockResolvedValue({
      updatedFiles: [],
      totalReplacements: 0,
    }),
    getInksyncStatus: vi.fn().mockResolvedValue({
      gitAvailable: true,
      gitVersion: "git version 2.47.0",
      config: {
        enabled: false,
        remoteUrl: "",
        branch: "main",
        authMode: "system",
        autoSyncOnOpen: true,
        autoSyncIntervalMinutes: 5,
        deviceName: "test-host",
        rememberPassphrase: true,
        lastConflicts: [],
      },
      hasSavedPassphrase: false,
      hasSavedToken: false,
    }),
    setupAndSyncInksync: vi.fn(),
    syncNowInksync: vi.fn(),
    updateInksyncPreferences: vi.fn(),
    forgetInksyncPassphrase: vi.fn(),
    disconnectInksync: vi.fn(),
    subscribeVaultFsChanged: vi.fn().mockResolvedValue(() => {}),
    subscribeOsDragState: vi.fn().mockResolvedValue(() => {}),
    subscribeOsFileDrop: vi.fn().mockResolvedValue(() => {}),
    ...overrides,
  };
}

describe("DocumentStore & VaultService", () => {
  it("opens, edits, autosaves, and emits file:saved through VaultService", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 100);
    const savedEvents: { relativePath: string; content: string }[] = [];
    bus.on("file:saved", (payload) => savedEvents.push(payload));

    await store.open("notes/hello.md");
    expect(store.get("notes/hello.md")?.content).toBe("initial content");

    store.updateContent("notes/hello.md", "updated text");
    expect(store.get("notes/hello.md")?.saveStatus).toBe("dirty");

    await vi.advanceTimersByTimeAsync(100);

    expect(fs.writeNote).toHaveBeenCalledWith(
      "notes/hello.md",
      "updated text",
      "hash:initial content",
    );
    expect(store.get("notes/hello.md")?.saveStatus).toBe("saved");
    expect(savedEvents).toEqual([
      { relativePath: "notes/hello.md", content: "updated text" },
    ]);

    store.dispose();
    vi.useRealTimers();
  });

  it("remaps open document paths and pending saves on file:moved (file and folder)", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 200);

    await store.open("folder/note.md");
    store.updateContent("folder/note.md", "unsaved edits");

    await service.renameEntry("folder", "archive");

    expect(store.get("folder/note.md")).toBeUndefined();
    expect(store.get("archive/note.md")?.relativePath).toBe("archive/note.md");
    expect(store.get("archive/note.md")?.content).toBe("unsaved edits");

    await vi.advanceTimersByTimeAsync(200);
    expect(fs.writeNote).toHaveBeenCalledWith(
      "archive/note.md",
      "unsaved edits",
      "hash:initial content",
    );

    store.dispose();
    vi.useRealTimers();
  });

  it("removes documents and cancels pending autosave on file:deleted (no zombie writes)", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 200);

    await store.open("docs/a.md");
    await store.open("other.md");
    store.updateContent("docs/a.md", "about to be deleted");

    await service.trashEntry("docs");

    expect(store.get("docs/a.md")).toBeUndefined();
    expect(store.get("other.md")).toBeDefined();

    await vi.advanceTimersByTimeAsync(300);
    expect(fs.writeNote).not.toHaveBeenCalled();

    store.dispose();
    vi.useRealTimers();
  });

  it("never overwrites a file whose initial read failed", async () => {
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({
      readNote: vi.fn().mockRejectedValue("File exceeds maximum allowed size"),
    });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 50);

    await store.open("huge.md");
    const doc = store.get("huge.md");
    expect(doc?.loadFailed).toBe(true);
    expect(doc?.saveStatus).toBe("error");

    store.updateContent("huge.md", "attempt");
    await store.saveNow("huge.md");
    expect(fs.writeNote).not.toHaveBeenCalled();

    store.dispose();
  });

  it("survives React StrictMode disconnect/connect cycles without losing EventBus subscriptions", async () => {
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 100);

    // Simulate StrictMode cleanup followed by remount on the same store instance.
    store.disconnect();
    store.connect();
    // Calling connect() again must remain idempotent.
    store.connect();

    await store.open("notes/a.md");
    await service.renameEntry("notes/a.md", "notes/b.md");
    expect(store.get("notes/a.md")).toBeUndefined();
    expect(store.get("notes/b.md")?.content).toBe("initial content");

    await service.deleteEntryPermanently("notes/b.md");
    expect(store.get("notes/b.md")).toBeUndefined();

    store.dispose();
  });

  it("applies in-flight open() result to the new path when file:moved arrives mid-load", async () => {
    let resolveRead!: (value: { content: string; hash: string; modifiedMs: number }) => void;
    const readPromise = new Promise<{ content: string; hash: string; modifiedMs: number }>((resolve) => {
      resolveRead = resolve;
    });

    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({
      readNote: vi.fn().mockReturnValue(readPromise),
    });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 100);

    const openPromise = store.open("draft.md");
    expect(store.get("draft.md")?.isLoading).toBe(true);

    await service.renameEntry("draft.md", "archive/final.md");
    expect(store.get("draft.md")).toBeUndefined();
    expect(store.get("archive/final.md")?.isLoading).toBe(true);

    resolveRead(makeNoteFile("loaded after move"));
    await openPromise;

    const finalDoc = store.get("archive/final.md");
    expect(finalDoc?.isLoading).toBe(false);
    expect(finalDoc?.loadFailed).toBe(false);
    expect(finalDoc?.content).toBe("loaded after move");
    expect(finalDoc?.saveStatus).toBe("saved");

    store.dispose();
  });

  it("applies in-flight saveNow() completion to the new path when file:moved arrives mid-save", async () => {
    let resolveWrite!: (value: { hash: string; modifiedMs: number; conflict: boolean }) => void;
    const writePromise = new Promise<{ hash: string; modifiedMs: number; conflict: boolean }>((resolve) => {
      resolveWrite = resolve;
    });

    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({
      writeNote: vi.fn().mockReturnValue(writePromise),
    });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 800);

    await store.open("a.md");
    store.updateContent("a.md", "edited");

    const savePromise = store.saveNow("a.md");
    expect(store.get("a.md")?.saveStatus).toBe("saving");

    await service.renameEntry("a.md", "b.md");
    expect(store.get("a.md")).toBeUndefined();
    expect(store.get("b.md")?.saveStatus).toBe("saving");

    resolveWrite({ hash: "hash:edited", modifiedMs: 2500, conflict: false });
    await savePromise;

    const movedDoc = store.get("b.md");
    expect(movedDoc?.saveStatus).toBe("saved");
    expect(movedDoc?.savedContent).toBe("edited");

    store.dispose();
  });

  it("flushes dirty changes immediately on flushAndClose without waiting for autosave", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 800);

    await store.open("closing.md");
    store.updateContent("closing.md", "last second edit");

    await store.flushAndClose("closing.md");

    expect(fs.writeNote).toHaveBeenCalledTimes(1);
    expect(fs.writeNote).toHaveBeenCalledWith(
      "closing.md",
      "last second edit",
      "hash:initial content",
    );
    expect(store.get("closing.md")).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1000);
    expect(fs.writeNote).toHaveBeenCalledTimes(1);

    store.dispose();
    vi.useRealTimers();
  });

  it("flushes all dirty documents immediately on flushAll before vault switch", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 800);

    await store.open("one.md");
    await store.open("two.md");
    await store.open("clean.md");
    store.updateContent("one.md", "dirty one");
    store.updateContent("two.md", "dirty two");

    await store.flushAll();

    expect(fs.writeNote).toHaveBeenCalledTimes(2);
    expect(fs.writeNote).toHaveBeenCalledWith("one.md", "dirty one", "hash:initial content");
    expect(fs.writeNote).toHaveBeenCalledWith("two.md", "dirty two", "hash:initial content");
    expect(store.get("one.md")?.saveStatus).toBe("saved");
    expect(store.get("two.md")?.saveStatus).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });

  it("reschedules autosave when content reverts to previous savedContent while a newer save is in flight", async () => {
    vi.useFakeTimers();
    let resolveFirstSave!: (value: { hash: string; modifiedMs: number; conflict: boolean }) => void;
    let callCount = 0;
    const writeNote = vi.fn().mockImplementation((_path: string, content: string) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<{ hash: string; modifiedMs: number; conflict: boolean }>((resolve) => {
          resolveFirstSave = resolve;
        });
      }
      return Promise.resolve({ hash: `hash:${content}`, modifiedMs: 2500, conflict: false });
    });

    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({ writeNote });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 200);

    await store.open("revert.md");
    store.updateContent("revert.md", "v2");
    const firstSave = store.saveNow("revert.md");

    // User reverts back to initial content while "v2" is still being written.
    store.updateContent("revert.md", "initial content");

    resolveFirstSave({ hash: "hash:v2", modifiedMs: 2000, conflict: false });
    await firstSave;

    expect(store.get("revert.md")?.saveStatus).toBe("dirty");

    await vi.advanceTimersByTimeAsync(200);
    expect(writeNote).toHaveBeenCalledTimes(2);
    expect(writeNote).toHaveBeenLastCalledWith("revert.md", "initial content", "hash:v2");
    expect(store.get("revert.md")?.saveStatus).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });

  it("defaults to 350ms silent autosave and flushes immediately on tab switch via flush()", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus);

    await store.open("fast.md");
    store.updateContent("fast.md", "auto 350");

    await vi.advanceTimersByTimeAsync(349);
    expect(fs.writeNote).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fs.writeNote).toHaveBeenCalledWith(
      "fast.md",
      "auto 350",
      "hash:initial content",
    );

    // Immediate flush without waiting for timer (e.g. tab switch / blur).
    store.updateContent("fast.md", "flushed now");
    await store.flush("fast.md");
    expect(fs.writeNote).toHaveBeenCalledTimes(2);
    expect(fs.writeNote).toHaveBeenLastCalledWith(
      "fast.md",
      "flushed now",
      "hash:auto 350",
    );
    expect(store.get("fast.md")?.saveStatus).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });

  it("emits file:moved on moveEntry, file:deleted on trash/merge, and reloads merged target", async () => {
    let targetDiskContent = "target before merge";
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({
      readNote: vi.fn().mockImplementation((path: string) =>
        Promise.resolve(
          makeNoteFile(
            path === "archive/target.md" ? targetDiskContent : "source body",
          ),
        ),
      ),
      mergeNotes: vi.fn().mockImplementation(async () => {
        targetDiskContent = "target before merge\n\nsource body";
      }),
    });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 100);

    await store.open("inbox/source.md");
    await store.open("inbox/target.md");

    // Moving folder remaps every open document inside it
    await service.moveEntry("inbox", "archive");
    expect(store.get("inbox/target.md")).toBeUndefined();
    expect(store.get("archive/inbox/target.md")).toBeDefined();

    // Merge closes source and reload updates target content
    await store.open("archive/target.md");
    await service.mergeNotes("archive/inbox/source.md", "archive/target.md");
    expect(store.get("archive/inbox/source.md")).toBeUndefined();

    await store.reload("archive/target.md");
    expect(store.get("archive/target.md")?.content).toBe(
      "target before merge\n\nsource body",
    );

    // Trashing folder removes remaining descendants
    await service.trashEntry("archive/inbox");
    expect(store.get("archive/inbox/target.md")).toBeUndefined();

    store.dispose();
  });

  it("reloads clean buffers silently and pauses 350ms autosave on dirty external conflict", async () => {
    vi.useFakeTimers();
    let diskContent = "v1";
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({
      readNote: vi.fn().mockImplementation(() => Promise.resolve(makeNoteFile(diskContent))),
    });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 350);

    await store.open("note.md");
    expect(store.get("note.md")?.content).toBe("v1");
    expect(store.get("note.md")?.lastKnownHash).toBe("hash:v1");

    // External change on clean buffer silently reloads
    diskContent = "external v2";
    await store.handleExternalModified("note.md");
    expect(store.get("note.md")?.content).toBe("external v2");
    expect(store.get("note.md")?.externalConflict).toBeNull();

    // User makes local edits (350ms autosave scheduled), then external edit arrives
    store.updateContent("note.md", "local unsaved edit");
    diskContent = "external v3";
    await store.handleExternalModified("note.md");

    expect(store.get("note.md")?.externalConflict).toBe("modified");
    await vi.advanceTimersByTimeAsync(1000);
    // Autosave MUST stay paused while conflicted
    expect(fs.writeNote).not.toHaveBeenCalled();

    // Keep Mine forces overwrite (`expectedHash: null`) and clears conflict
    await store.resolveConflictKeepMine("note.md");
    expect(fs.writeNote).toHaveBeenCalledWith("note.md", "local unsaved edit", null);
    expect(store.get("note.md")?.externalConflict).toBeNull();
    expect(store.get("note.md")?.saveStatus).toBe("saved");

    // Reload from Disk discards local edits and restores disk content
    store.updateContent("note.md", "another local edit");
    diskContent = "external v4";
    await store.handleExternalModified("note.md");
    expect(store.get("note.md")?.externalConflict).toBe("modified");
    await store.resolveConflictReload("note.md");
    expect(store.get("note.md")?.content).toBe("external v4");
    expect(store.get("note.md")?.externalConflict).toBeNull();

    store.dispose();
    vi.useRealTimers();
  });

  it("handles external deletion without crashing or recreating via autosave", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 350);

    await store.open("vanished.md");
    store.updateContent("vanished.md", "keep my text");

    store.handleExternalDeleted("vanished.md");
    expect(store.get("vanished.md")?.externalConflict).toBe("deleted");

    await vi.advanceTimersByTimeAsync(1000);
    await store.flushAll();
    expect(fs.writeNote).not.toHaveBeenCalled();

    // Explicit Keep Mine recreates the file
    await store.resolveConflictKeepMine("vanished.md");
    expect(fs.recreateNote).toHaveBeenCalledWith("vanished.md", "keep my text");
    expect(store.get("vanished.md")?.externalConflict).toBeNull();

    store.dispose();
    vi.useRealTimers();
  });

  it("keeps getErrorPaths snapshot referentially stable across normal edits", async () => {
    let failNextSave = false;
    const bus = new EventBus<InktineEvents>();
    const fs = createMockFs({
      writeNote: vi.fn().mockImplementation((_p: string, content: string) => {
        if (failNextSave) {
          return Promise.reject(new Error("disk full"));
        }
        return Promise.resolve({
          hash: `hash:${content}`,
          modifiedMs: 200,
          conflict: false,
        });
      }),
    });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 350);

    await store.open("note.md");
    const initialErrors = store.getErrorPaths();
    expect(initialErrors.size).toBe(0);

    // Normal typing and saving must never allocate a new error Set reference.
    store.updateContent("note.md", "hello");
    store.updateContent("note.md", "hello world");
    expect(store.getErrorPaths()).toBe(initialErrors);
    await store.saveNow("note.md");
    expect(store.getErrorPaths()).toBe(initialErrors);

    // Entering error state emits a new Set containing the failed path.
    failNextSave = true;
    store.updateContent("note.md", "will fail");
    await store.saveNow("note.md");
    const errored = store.getErrorPaths();
    expect(errored).not.toBe(initialErrors);
    expect(errored.has("note.md")).toBe(true);

    // Editing clears error status and updates the Set again.
    store.updateContent("note.md", "retry");
    expect(store.getErrorPaths().size).toBe(0);

    store.dispose();
  });
});
