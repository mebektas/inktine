import { describe, expect, it, vi } from "vitest";
import {
  SETTINGS_CATALOG,
  filterSettingsCatalog,
  findSettingById,
} from "../settingsCatalog";
import { UnifiedUndoManager } from "../unifiedUndoManager";

describe("UnifiedUndoManager", () => {
  it("executes in-place chronological undo/redo, coalesces rapid steps, and isolates vault scope", async () => {
    let clock = 1000;
    const revealed: string[] = [];
    const manager = new UnifiedUndoManager({
      coalesceWindowMs: 500,
      now: () => clock,
      onRevealResource: (path) => {
        revealed.push(path);
      },
    });

    let zoom = 1.0;
    let fontSize = 14;

    manager.pushStep({
      label: "Window Zoom (110%)",
      scope: "app",
      undo: () => {
        zoom = 1.0;
      },
      redo: () => {
        zoom = 1.1;
      },
    });
    zoom = 1.1;

    // Rapid font slider updates within coalesce window merge into a single undo step
    manager.pushStep({
      label: "Editor font size (16px)",
      scope: "vault",
      coalesceKey: "theme.editorFontSize",
      undo: () => {
        fontSize = 14;
      },
      redo: () => {
        fontSize = 16;
      },
    });
    clock += 100;
    manager.pushStep({
      label: "Editor font size (20px)",
      scope: "vault",
      coalesceKey: "theme.editorFontSize",
      undo: () => {
        fontSize = 16;
      },
      redo: () => {
        fontSize = 20;
      },
    });
    fontSize = 20;

    expect(manager.peekUndoLabel()).toBe("Editor font size (20px)");

    // Undo jumps straight back to 14px in one step (in-place, no reveal)
    expect(await manager.undo()).toBe(true);
    expect(fontSize).toBe(14);
    expect(revealed).toEqual([]);
    expect(manager.getSnapshot().lastNotification?.message).toBe(
      "Undone: Editor font size (20px)",
    );

    // Redo restores 20px
    expect(await manager.redo()).toBe(true);
    expect(fontSize).toBe(20);

    // External editor step hook (`pushExternalStep`) reveals off-screen note path
    const externalUndo = vi.fn();
    const externalRedo = vi.fn();
    manager.pushExternalStep({
      label: "Edit notes/todo.md",
      scope: "vault",
      revealResourcePath: "notes/todo.md",
      undo: externalUndo,
      redo: externalRedo,
    });

    expect(await manager.undo()).toBe(true);
    expect(revealed).toEqual(["notes/todo.md"]);
    expect(externalUndo).toHaveBeenCalledTimes(1);

    // Switching vault clears vault-scoped steps while preserving app-scoped steps
    manager.clearScope("vault");
    expect(manager.peekUndoLabel()).toBe("Window Zoom (110%)");
    expect(await manager.undo()).toBe(true);
    expect(zoom).toBe(1.0);
    expect(manager.canUndo()).toBe(false);
  });

  it("reports errors cleanly without dropping the failed step", async () => {
    const manager = new UnifiedUndoManager();
    manager.pushStep({
      label: "Restore deleted note",
      scope: "vault",
      undo: async () => {
        throw new Error("Target already exists");
      },
      redo: () => {},
    });

    expect(await manager.undo()).toBe(false);
    expect(manager.getSnapshot().lastNotification?.kind).toBe("error");
    expect(manager.getSnapshot().lastNotification?.message).toContain(
      "Target already exists",
    );
    expect(manager.canUndo()).toBe(true);
  });
});

describe("settingsCatalog", () => {
  it("filters settings across all sections by title, keyword, and section name", () => {
    expect(filterSettingsCatalog("").length).toBe(SETTINGS_CATALOG.length);

    const fontHits = filterSettingsCatalog("font");
    expect(fontHits.some((s) => s.settingId === "appearance.editorFontSize")).toBe(
      true,
    );

    const telemetryHits = filterSettingsCatalog("telemetry");
    expect(telemetryHits.some((s) => s.settingId === "about.info")).toBe(true);

    const excluded = findSettingById("vault.excludedFolders");
    expect(excluded?.section).toBe("vault");
  });

  it("remaps revealResourcePath and Edit labels across undo/redo stacks on file moves", async () => {
    const revealed: string[] = [];
    const undonePaths: string[] = [];
    const redonePaths: string[] = [];
    const mgr = new UnifiedUndoManager({
      onRevealResource: (path) => {
        revealed.push(path);
      },
    });

    mgr.pushExternalStep({
      scope: "vault",
      label: "Edit draft.md",
      revealResourcePath: "projects/draft.md",
      undo: (resolved) => {
        undonePaths.push(resolved ?? "missing");
      },
      redo: (resolved) => {
        redonePaths.push(resolved ?? "missing");
      },
    });

    mgr.remapResourcePaths("projects", "archive");
    expect(mgr.peekUndoLabel()).toBe("Edit draft.md");

    mgr.remapResourcePaths("archive/draft.md", "archive/final.md");
    expect(mgr.peekUndoLabel()).toBe("Edit final.md");

    expect(await mgr.undo()).toBe(true);
    expect(revealed).toEqual(["archive/final.md"]);
    expect(undonePaths).toEqual(["archive/final.md"]);

    mgr.remapResourcePaths("archive/final.md", "published/final-v2.md");
    expect(mgr.peekRedoLabel()).toBe("Edit final-v2.md");

    expect(await mgr.redo()).toBe(true);
    expect(revealed).toEqual(["archive/final.md", "published/final-v2.md"]);
    expect(redonePaths).toEqual(["published/final-v2.md"]);
  });
});
