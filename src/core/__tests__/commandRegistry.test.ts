import { describe, expect, it, vi } from "vitest";
import {
  CommandRegistry,
  UNBOUND_SHORTCUT,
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
});
