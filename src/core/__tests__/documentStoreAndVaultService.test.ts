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
      accentHue: 245,
      accentChroma: 0.16,
      editorFontSize: 14,
      disabledSnippets: [],
    }),
    writeVaultTheme: vi.fn().mockImplementation((t) => Promise.resolve(t)),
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
});
