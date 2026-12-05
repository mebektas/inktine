import { describe, expect, it, vi } from "vitest";
import type { VaultFsApi } from "../../lib/vaultFs";
import { DocumentStore } from "../documentStore";
import { EventBus, type VaultnEvents } from "../eventBus";
import { VaultService } from "../vaultService";

function createMockFs(overrides: Partial<VaultFsApi> = {}): VaultFsApi {
  return {
    getAppState: vi.fn().mockResolvedValue({ name: "MyVault" }),
    pickAndOpenVault: vi.fn().mockResolvedValue({ name: "PickedVault" }),
    closeVault: vi.fn().mockResolvedValue(undefined),
    listVaultTree: vi.fn().mockResolvedValue([]),
    readNote: vi.fn().mockResolvedValue("initial content"),
    writeNote: vi.fn().mockResolvedValue(undefined),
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
    deleteEntry: vi.fn().mockResolvedValue(undefined),
    readVaultSettings: vi.fn().mockResolvedValue({
      defaultNoteExtension: "md",
      sortOrder: "foldersFirst",
      showHiddenFiles: false,
    }),
    writeVaultSettings: vi.fn().mockImplementation((s) => Promise.resolve(s)),
    readAppSettings: vi.fn().mockResolvedValue({
      zoomLevel: 1,
      swapSidebars: false,
      sidebarOpen: true,
      rightPanelOpen: false,
      leftSidebarWidth: 260,
      rightPanelWidth: 260,
    }),
    writeAppSettings: vi.fn().mockImplementation((s) => Promise.resolve(s)),
    setWindowZoom: vi.fn().mockImplementation((z) => Promise.resolve(z)),
    readKeybindings: vi.fn().mockResolvedValue({}),
    writeKeybindings: vi.fn().mockImplementation((b) => Promise.resolve(b)),
    readVaultTheme: vi.fn().mockResolvedValue({
      mode: "dark",
      useCustomAccent: false,
      accentColor: "#0078d4",
      editorFontSize: 14,
      disabledSnippets: [],
    }),
    writeVaultTheme: vi.fn().mockImplementation((t) => Promise.resolve(t)),
    readVaultLayout: vi.fn().mockResolvedValue({
      version: 1,
      root: { kind: "leaf", id: "pane-1", tabs: [], activeTabId: null },
      focusedPaneId: "pane-1",
    }),
    writeVaultLayout: vi.fn().mockImplementation((l) => Promise.resolve(l)),
    listCssSnippets: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe("DocumentStore & VaultService", () => {
  it("opens, edits, autosaves, and emits file:saved through VaultService", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<VaultnEvents>();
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

    expect(fs.writeNote).toHaveBeenCalledWith("notes/hello.md", "updated text");
    expect(store.get("notes/hello.md")?.saveStatus).toBe("saved");
    expect(savedEvents).toEqual([
      { relativePath: "notes/hello.md", content: "updated text" },
    ]);

    store.dispose();
    vi.useRealTimers();
  });

  it("remaps open document paths and pending saves on file:moved (file and folder)", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<VaultnEvents>();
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
    expect(fs.writeNote).toHaveBeenCalledWith("archive/note.md", "unsaved edits");

    store.dispose();
    vi.useRealTimers();
  });

  it("removes documents and cancels pending autosave on file:deleted (no zombie writes)", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<VaultnEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 200);

    await store.open("docs/a.md");
    await store.open("other.md");
    store.updateContent("docs/a.md", "about to be deleted");

    await service.deleteEntry("docs");

    expect(store.get("docs/a.md")).toBeUndefined();
    expect(store.get("other.md")).toBeDefined();

    await vi.advanceTimersByTimeAsync(300);
    expect(fs.writeNote).not.toHaveBeenCalled();

    store.dispose();
    vi.useRealTimers();
  });

  it("never overwrites a file whose initial read failed", async () => {
    const bus = new EventBus<VaultnEvents>();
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
    const bus = new EventBus<VaultnEvents>();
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

    await service.deleteEntry("notes/b.md");
    expect(store.get("notes/b.md")).toBeUndefined();

    store.dispose();
  });

  it("applies in-flight open() result to the new path when file:moved arrives mid-load", async () => {
    let resolveRead!: (value: string) => void;
    const readPromise = new Promise<string>((resolve) => {
      resolveRead = resolve;
    });

    const bus = new EventBus<VaultnEvents>();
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

    resolveRead("loaded after move");
    await openPromise;

    const finalDoc = store.get("archive/final.md");
    expect(finalDoc?.isLoading).toBe(false);
    expect(finalDoc?.loadFailed).toBe(false);
    expect(finalDoc?.content).toBe("loaded after move");
    expect(finalDoc?.saveStatus).toBe("saved");

    store.dispose();
  });

  it("applies in-flight saveNow() completion to the new path when file:moved arrives mid-save", async () => {
    let resolveWrite!: () => void;
    const writePromise = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });

    const bus = new EventBus<VaultnEvents>();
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

    resolveWrite();
    await savePromise;

    const movedDoc = store.get("b.md");
    expect(movedDoc?.saveStatus).toBe("saved");
    expect(movedDoc?.savedContent).toBe("edited");

    store.dispose();
  });

  it("flushes dirty changes immediately on flushAndClose without waiting for autosave", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<VaultnEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 800);

    await store.open("closing.md");
    store.updateContent("closing.md", "last second edit");

    await store.flushAndClose("closing.md");

    expect(fs.writeNote).toHaveBeenCalledTimes(1);
    expect(fs.writeNote).toHaveBeenCalledWith("closing.md", "last second edit");
    expect(store.get("closing.md")).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1000);
    expect(fs.writeNote).toHaveBeenCalledTimes(1);

    store.dispose();
    vi.useRealTimers();
  });

  it("flushes all dirty documents immediately on flushAll before vault switch", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<VaultnEvents>();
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
    expect(fs.writeNote).toHaveBeenCalledWith("one.md", "dirty one");
    expect(fs.writeNote).toHaveBeenCalledWith("two.md", "dirty two");
    expect(store.get("one.md")?.saveStatus).toBe("saved");
    expect(store.get("two.md")?.saveStatus).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });

  it("reschedules autosave when content reverts to previous savedContent while a newer save is in flight", async () => {
    vi.useFakeTimers();
    let resolveFirstSave!: () => void;
    let callCount = 0;
    const writeNote = vi.fn().mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<void>((resolve) => {
          resolveFirstSave = resolve;
        });
      }
      return Promise.resolve();
    });

    const bus = new EventBus<VaultnEvents>();
    const fs = createMockFs({ writeNote });
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus, 200);

    await store.open("revert.md");
    store.updateContent("revert.md", "v2");
    const firstSave = store.saveNow("revert.md");

    // User reverts back to initial content while "v2" is still being written.
    store.updateContent("revert.md", "initial content");

    resolveFirstSave();
    await firstSave;

    expect(store.get("revert.md")?.saveStatus).toBe("dirty");

    await vi.advanceTimersByTimeAsync(200);
    expect(writeNote).toHaveBeenCalledTimes(2);
    expect(writeNote).toHaveBeenLastCalledWith("revert.md", "initial content");
    expect(store.get("revert.md")?.saveStatus).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });

  it("defaults to 350ms silent autosave and flushes immediately on tab switch via flush()", async () => {
    vi.useFakeTimers();
    const bus = new EventBus<VaultnEvents>();
    const fs = createMockFs();
    const service = new VaultService(fs, bus);
    const store = new DocumentStore(service, bus);

    await store.open("fast.md");
    store.updateContent("fast.md", "auto 350");

    await vi.advanceTimersByTimeAsync(349);
    expect(fs.writeNote).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fs.writeNote).toHaveBeenCalledWith("fast.md", "auto 350");

    // Immediate flush without waiting for timer (e.g. tab switch / blur).
    store.updateContent("fast.md", "flushed now");
    await store.flush("fast.md");
    expect(fs.writeNote).toHaveBeenCalledTimes(2);
    expect(fs.writeNote).toHaveBeenLastCalledWith("fast.md", "flushed now");
    expect(store.get("fast.md")?.saveStatus).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });
});
