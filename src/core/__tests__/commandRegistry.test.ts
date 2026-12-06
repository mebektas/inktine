import { describe, expect, it, vi } from "vitest";
import {
  CommandRegistry,
  UNBOUND_SHORTCUT,
  captureShortcutFromKeyEvent,
  formatShortcutTokens,
  parseShortcut,
  type KeyEventLike,
} from "../commandRegistry";

function makeKeyEvent(overrides: Partial<KeyEventLike> = {}): KeyEventLike {
  return {
    code: "KeyS",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    target: { tagName: "DIV" },
    preventDefault: vi.fn(),
    ...overrides,
  };
}

describe("CommandRegistry", () => {
  it("matches physical KeyboardEvent.code with platform-aware Mod modifier", () => {
    const linuxRegistry = new CommandRegistry(false);
    const macRegistry = new CommandRegistry(true);
    const runLinux = vi.fn();
    const runMac = vi.fn();

    linuxRegistry.register({
      id: "file.save",
      title: "Save",
      category: "File",
      defaultShortcut: "Mod+KeyS",
      execute: runLinux,
    });
    macRegistry.register({
      id: "file.save",
      title: "Save",
      category: "File",
      defaultShortcut: "Mod+KeyS",
      execute: runMac,
    });

    const ctrlS = makeKeyEvent({ code: "KeyS", ctrlKey: true });
    const metaS = makeKeyEvent({ code: "KeyS", metaKey: true });

    expect(linuxRegistry.handleKeyDown(ctrlS)).toBe(true);
    expect(linuxRegistry.handleKeyDown(metaS)).toBe(false);
    expect(runLinux).toHaveBeenCalledTimes(1);
    expect(ctrlS.preventDefault).toHaveBeenCalledTimes(1);

    expect(macRegistry.handleKeyDown(metaS)).toBe(true);
    expect(macRegistry.handleKeyDown(ctrlS)).toBe(false);
    expect(runMac).toHaveBeenCalledTimes(1);
  });

  it("applies user keybinding overrides, supports unbinding, and detects conflicts", () => {
    const registry = new CommandRegistry(false);
    const save = vi.fn();
    const toggle = vi.fn();

    registry.register({
      id: "file.save",
      title: "Save",
      category: "File",
      defaultShortcut: "Mod+KeyS",
      execute: save,
    });
    registry.register({
      id: "view.toggleSidebar",
      title: "Toggle Sidebar",
      category: "View",
      defaultShortcut: "Mod+KeyB",
      execute: toggle,
    });

    registry.setUserKeybindings({
      "view.toggleSidebar": "Mod+KeyS",
    });

    expect(registry.findConflicts()).toEqual([
      {
        shortcut: "Ctrl+KeyS",
        commandIds: ["file.save", "view.toggleSidebar"],
      },
    ]);

    registry.setUserKeybindings({
      "file.save": UNBOUND_SHORTCUT,
      "view.toggleSidebar": "Alt+Enter",
    });

    expect(registry.getShortcut("file.save")).toBeNull();
    expect(registry.findConflicts()).toEqual([]);

    const altEnter = makeKeyEvent({ code: "Enter", altKey: true });
    expect(registry.handleKeyDown(altEnter)).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("blocks plain shortcuts inside editable inputs but allows Mod/Alt shortcuts", () => {
    const registry = new CommandRegistry(false);
    const plain = vi.fn();
    const modded = vi.fn();

    registry.register({
      id: "nav.quick",
      title: "Quick Jump",
      category: "Navigation",
      defaultShortcut: "KeyJ",
      execute: plain,
    });
    registry.register({
      id: "file.save",
      title: "Save",
      category: "File",
      defaultShortcut: "Mod+KeyS",
      execute: modded,
    });

    const textareaTarget = { tagName: "TEXTAREA" };
    expect(
      registry.handleKeyDown(makeKeyEvent({ code: "KeyJ", target: textareaTarget })),
    ).toBe(false);
    expect(plain).not.toHaveBeenCalled();

    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "KeyS", ctrlKey: true, target: textareaTarget }),
      ),
    ).toBe(true);
    expect(modded).toHaveBeenCalledTimes(1);
  });

  it("parses and rejects malformed shortcut strings", () => {
    expect(parseShortcut("Mod+Shift+Backslash", false)).toEqual({
      code: "Backslash",
      ctrl: true,
      meta: false,
      alt: false,
      shift: true,
    });
    expect(parseShortcut("Mod+Ctrl", false)).toBeNull();
    expect(parseShortcut("KeyA+KeyB", false)).toBeNull();
  });

  it("matches KeyboardEvent.code and detects conflicts case-insensitively", () => {
    const registry = new CommandRegistry(false);
    const navBack = vi.fn();
    const second = vi.fn();

    registry.register({
      id: "nav.back",
      title: "Navigate Back",
      category: "Navigation",
      defaultShortcut: "mod+bracketleft",
      execute: navBack,
    });

    const event = makeKeyEvent({ code: "BracketLeft", ctrlKey: true });
    expect(registry.handleKeyDown(event)).toBe(true);
    expect(navBack).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);

    registry.register({
      id: "nav.other",
      title: "Other",
      category: "Navigation",
      defaultShortcut: "Mod+BracketLeft",
      execute: second,
    });

    const conflicts = registry.findConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].commandIds).toEqual(["nav.back", "nav.other"]);
  });

  it("matches zoom shortcuts across Turkish Q, US, and Numpad layouts", () => {
    const registry = new CommandRegistry(false);
    const zoomIn = vi.fn();
    const zoomOut = vi.fn();
    const zoomReset = vi.fn();

    registry.register({
      id: "view.zoomIn",
      title: "Zoom In",
      category: "View",
      defaultShortcut: "Mod+Plus",
      execute: zoomIn,
    });
    registry.register({
      id: "view.zoomOut",
      title: "Zoom Out",
      category: "View",
      defaultShortcut: "Mod+Minus",
      execute: zoomOut,
    });
    registry.register({
      id: "view.zoomReset",
      title: "Reset Zoom",
      category: "View",
      defaultShortcut: "Mod+Digit0",
      execute: zoomReset,
    });

    // Turkish Q: `+` is Shift+4, `-` sits on physical Equal key.
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "Digit4", key: "+", ctrlKey: true, shiftKey: true }),
      ),
    ).toBe(true);
    expect(
      registry.handleKeyDown(makeKeyEvent({ code: "Equal", key: "-", ctrlKey: true })),
    ).toBe(true);

    // US layout: `=` without Shift, `+` with Shift, `-` on Minus.
    expect(
      registry.handleKeyDown(makeKeyEvent({ code: "Equal", key: "=", ctrlKey: true })),
    ).toBe(true);
    expect(
      registry.handleKeyDown(makeKeyEvent({ code: "Minus", key: "-", ctrlKey: true })),
    ).toBe(true);

    // Numpad `+`, `-`, `0`.
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "NumpadAdd", key: "+", ctrlKey: true }),
      ),
    ).toBe(true);
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "NumpadSubtract", key: "-", ctrlKey: true }),
      ),
    ).toBe(true);
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "Numpad0", key: "0", ctrlKey: true }),
      ),
    ).toBe(true);

    expect(zoomIn).toHaveBeenCalledTimes(3);
    expect(zoomOut).toHaveBeenCalledTimes(3);
    expect(zoomReset).toHaveBeenCalledTimes(1);
  });

  it("captures shortcuts interactively, rejects bare keys, allows F-keys, and freezes when suspended", () => {
    const registry = new CommandRegistry(false);
    const runSettings = vi.fn();

    registry.register({
      id: "app.openSettings",
      title: "Open Settings",
      category: "App",
      defaultShortcut: "Mod+Comma",
      execute: runSettings,
    });

    // Live modifier accumulation while holding Ctrl+Shift
    expect(
      captureShortcutFromKeyEvent(
        makeKeyEvent({ code: "ShiftLeft", key: "Shift", ctrlKey: true, shiftKey: true }),
        false,
      ),
    ).toEqual({ kind: "modifiers", tokens: ["Ctrl", "Shift"] });

    // Cancel on Escape
    expect(
      captureShortcutFromKeyEvent(makeKeyEvent({ code: "Escape", key: "Escape" }), false),
    ).toEqual({ kind: "cancel" });

    // Reject bare character keys (must include Ctrl/Alt/Meta)
    const bareLetter = captureShortcutFromKeyEvent(
      makeKeyEvent({ code: "KeyA", key: "a" }),
      false,
    );
    expect(bareLetter.kind).toBe("invalid");

    const bareSpace = captureShortcutFromKeyEvent(
      makeKeyEvent({ code: "Space", key: " " }),
      false,
    );
    expect(bareSpace.kind).toBe("invalid");

    // Allow F2 without modifiers
    const fnKey = captureShortcutFromKeyEvent(
      makeKeyEvent({ code: "F2", key: "F2" }),
      false,
    );
    expect(fnKey.kind).toBe("captured");
    if (fnKey.kind === "captured") {
      expect(fnKey.canonical).toBe("F2");
    }

    // Format readable badge tokens
    expect(formatShortcutTokens("Mod+Comma", false)).toEqual(["Ctrl", ","]);
    expect(formatShortcutTokens("Mod+Shift+Alt+KeyC", true)).toEqual([
      "Option",
      "Shift",
      "\u2318",
      "C",
    ]);
    expect(formatShortcutTokens("Alt+Enter", false)).toEqual(["Alt", "Enter"]);

    // Global layout matching: Comma produced on another physical key still triggers Mod+Comma
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "Backslash", key: ",", ctrlKey: true }),
      ),
    ).toBe(true);
    expect(runSettings).toHaveBeenCalledTimes(1);

    // Suspended registry ignores all global shortcuts while recording
    registry.setSuspended(true);
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "Comma", key: ",", ctrlKey: true }),
      ),
    ).toBe(false);
    expect(runSettings).toHaveBeenCalledTimes(1);
    registry.setSuspended(false);

    // Conflict lookup
    expect(
      registry.findConflictingCommands("Mod+Comma", "vaultbar.open").map((c) => c.id),
    ).toEqual(["app.openSettings"]);
  });

  it("never lets physical Backslash steal Ctrl+, on layouts where comma sits on Backslash", () => {
    const registry = new CommandRegistry(false);
    const toggleRightPanel = vi.fn();
    const openSettings = vi.fn();

    registry.register({
      id: "view.toggleRightPanel",
      title: "Toggle Right Panel",
      category: "View",
      defaultShortcut: "Mod+Backslash",
      execute: toggleRightPanel,
    });
    registry.register({
      id: "app.openSettings",
      title: "Open Settings",
      category: "App",
      defaultShortcut: "Mod+Comma",
      execute: openSettings,
    });

    // Pressing Ctrl+, on a layout where `,` sits on physical Backslash
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "Backslash", key: ",", ctrlKey: true }),
      ),
    ).toBe(true);
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(toggleRightPanel).not.toHaveBeenCalled();

    // Pressing Ctrl+\ still triggers Toggle Right Panel cleanly
    expect(
      registry.handleKeyDown(
        makeKeyEvent({ code: "Backslash", key: "\\", ctrlKey: true }),
      ),
    ).toBe(true);
    expect(toggleRightPanel).toHaveBeenCalledTimes(1);
  });
});
