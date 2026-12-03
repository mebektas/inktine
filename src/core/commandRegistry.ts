import { isMacOS } from "../lib/platform";
import type { KeybindingsMap } from "../types/vault";

export interface CommandDescriptor {
  id: string;
  title: string;
  category: string;
  /** Physical-key shortcut, e.g. `Mod+KeyS`, `Mod+Backslash`, `Alt+Enter`. */
  defaultShortcut?: string;
  when?: () => boolean;
  execute: () => void | Promise<void>;
}

/** Shortcut resolved to physical modifiers for the current platform. */
export interface ResolvedShortcut {
  code: string;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

export interface ShortcutConflict {
  shortcut: string;
  commandIds: string[];
}

/** Subset of `KeyboardEvent` used by the router (keeps it testable without a DOM). */
export interface KeyEventLike {
  code: string;
  key?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  target: unknown;
  preventDefault(): void;
}

/** User keybinding value that removes a command's shortcut. */
export const UNBOUND_SHORTCUT = "none";

function normalizeCode(token: string): string | null {
  if (token === "+") {
    return "Plus";
  }
  if (token === "-") {
    return "Minus";
  }
  if (/^[a-z]$/i.test(token)) {
    return `Key${token.toUpperCase()}`;
  }
  if (/^[0-9]$/.test(token)) {
    return `Digit${token}`;
  }
  const keyMatch = /^key([a-z])$/i.exec(token);
  if (keyMatch) {
    return `Key${keyMatch[1].toUpperCase()}`;
  }
  const digitMatch = /^digit([0-9])$/i.exec(token);
  if (digitMatch) {
    return `Digit${digitMatch[1]}`;
  }
  if (/^[a-z][a-z0-9]*$/i.test(token)) {
    return token[0].toUpperCase() + token.slice(1);
  }
  return null;
}

export function parseShortcut(input: string, isMac: boolean): ResolvedShortcut | null {
  const tokens = input
    .split("+")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const result: ResolvedShortcut = { code: "", ctrl: false, meta: false, alt: false, shift: false };
  for (const token of tokens) {
    switch (token.toLowerCase()) {
      case "mod":
        if (isMac) result.meta = true;
        else result.ctrl = true;
        break;
      case "ctrl":
      case "control":
        result.ctrl = true;
        break;
      case "meta":
      case "cmd":
      case "super":
        result.meta = true;
        break;
      case "alt":
      case "option":
        result.alt = true;
        break;
      case "shift":
        result.shift = true;
        break;
      default: {
        const code = normalizeCode(token);
        if (!code || result.code) {
          return null;
        }
        result.code = code;
      }
    }
  }
  return result.code ? result : null;
}

export function formatShortcut(shortcut: ResolvedShortcut): string {
  const parts: string[] = [];
  if (shortcut.ctrl) parts.push("Ctrl");
  if (shortcut.meta) parts.push("Meta");
  if (shortcut.alt) parts.push("Alt");
  if (shortcut.shift) parts.push("Shift");
  parts.push(shortcut.code);
  return parts.join("+");
}

function matchesEvent(shortcut: ResolvedShortcut, event: KeyEventLike): boolean {
  if (
    event.ctrlKey !== shortcut.ctrl ||
    event.metaKey !== shortcut.meta ||
    event.altKey !== shortcut.alt
  ) {
    return false;
  }

  const targetCode = shortcut.code.toLowerCase();
  const eventCode = event.code.toLowerCase();

  // Layout-aware matching for `+`, `-`, and `0` so Turkish Q, US, European,
  // and Numpad layouts all trigger zoom shortcuts predictably.
  if (targetCode === "plus") {
    if (event.key === "+") {
      return true;
    }
    if (event.key === "=" || eventCode === "numpadadd") {
      return event.shiftKey === shortcut.shift;
    }
    return event.key === undefined && eventCode === "plus" && event.shiftKey === shortcut.shift;
  }

  if (targetCode === "minus") {
    if (event.shiftKey !== shortcut.shift) {
      return false;
    }
    if (event.key !== undefined) {
      return event.key === "-" || eventCode === "numpadsubtract";
    }
    return eventCode === "minus" || eventCode === "numpadsubtract";
  }

  if (targetCode === "digit0") {
    return (
      event.shiftKey === shortcut.shift &&
      (eventCode === "digit0" || eventCode === "numpad0")
    );
  }

  return eventCode === targetCode && event.shiftKey === shortcut.shift;
}

export function isEditableTarget(target: unknown): boolean {
  if (typeof target !== "object" || target === null) {
    return false;
  }
  const element = target as { tagName?: unknown; isContentEditable?: unknown };
  if (element.isContentEditable === true) {
    return true;
  }
  const tag = typeof element.tagName === "string" ? element.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export class CommandRegistry {
  private readonly commands = new Map<string, CommandDescriptor>();
  private userBindings: KeybindingsMap = {};
  private readonly isMac: boolean;

  constructor(isMac: boolean = isMacOS()) {
    this.isMac = isMac;
  }

  register(command: CommandDescriptor): () => void {
    if (this.commands.has(command.id)) {
      throw new Error(`Command "${command.id}" is already registered`);
    }
    this.commands.set(command.id, command);
    return () => {
      if (this.commands.get(command.id) === command) {
        this.commands.delete(command.id);
      }
    };
  }

  get(id: string): CommandDescriptor | undefined {
    return this.commands.get(id);
  }

  list(): CommandDescriptor[] {
    return [...this.commands.values()].sort(
      (a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
    );
  }

  setUserKeybindings(bindings: KeybindingsMap): void {
    this.userBindings = { ...bindings };
  }

  /** Effective shortcut string: user override (if valid) or the command default. */
  getShortcut(id: string): string | null {
    const command = this.commands.get(id);
    if (!command) {
      return null;
    }
    const override = this.userBindings[id];
    if (override !== undefined) {
      if (override.trim().toLowerCase() === UNBOUND_SHORTCUT) {
        return null;
      }
      if (parseShortcut(override, this.isMac)) {
        return override;
      }
    }
    return command.defaultShortcut ?? null;
  }

  getResolvedShortcut(id: string): ResolvedShortcut | null {
    const shortcut = this.getShortcut(id);
    return shortcut ? parseShortcut(shortcut, this.isMac) : null;
  }

  findConflicts(): ShortcutConflict[] {
    const byShortcut = new Map<string, { label: string; ids: string[] }>();
    for (const id of this.commands.keys()) {
      const resolved = this.getResolvedShortcut(id);
      if (!resolved) continue;
      const formatted = formatShortcut(resolved);
      const key = formatted.toLowerCase();
      const entry = byShortcut.get(key);
      if (entry) {
        entry.ids.push(id);
      } else {
        byShortcut.set(key, { label: formatted, ids: [id] });
      }
    }
    return [...byShortcut.values()]
      .filter(({ ids }) => ids.length > 1)
      .map(({ label, ids }) => ({ shortcut: label, commandIds: [...ids].sort() }))
      .sort((a, b) => a.shortcut.localeCompare(b.shortcut));
  }

  execute(id: string): boolean {
    const command = this.commands.get(id);
    if (!command || (command.when && !command.when())) {
      return false;
    }
    this.run(command);
    return true;
  }

  /**
   * Route a keydown to the first matching command (registration order).
   * Inside editable fields only shortcuts with Ctrl/Meta/Alt fire, so plain typing is never hijacked.
   */
  handleKeyDown(event: KeyEventLike): boolean {
    if (event.isComposing) {
      return false;
    }
    const editable = isEditableTarget(event.target);

    for (const command of this.commands.values()) {
      const shortcut = this.getResolvedShortcut(command.id);
      if (!shortcut || !matchesEvent(shortcut, event)) continue;
      if (editable && !(shortcut.ctrl || shortcut.meta || shortcut.alt)) continue;
      if (command.when && !command.when()) continue;

      event.preventDefault();
      this.run(command);
      return true;
    }
    return false;
  }

  private run(command: CommandDescriptor): void {
    try {
      const result = command.execute();
      if (result instanceof Promise) {
        result.catch((err: unknown) => {
          console.error(`[commands] "${command.id}" failed`, err);
        });
      }
    } catch (err) {
      console.error(`[commands] "${command.id}" failed`, err);
    }
  }
}
