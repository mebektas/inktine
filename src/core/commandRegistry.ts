import { isMacOS } from "../lib/platform";
import type { KeybindingsMap } from "../types/vault";

export interface CommandDescriptor {
  id: string;
  title: string;
  category: string;
  /** Canonical shortcut string, e.g. `Mod+KeyS`, `Mod+Comma`, `Alt+Enter`. */
  defaultShortcut?: string;
  /** Optional secondary default shortcut (e.g. `Mod+KeyY` for Redo). */
  secondaryShortcuts?: string[];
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

export type CapturedShortcutResult =
  | { kind: "cancel" }
  | { kind: "modifiers"; tokens: string[] }
  | { kind: "invalid"; message: string }
  | { kind: "captured"; canonical: string; resolved: ResolvedShortcut };

/** User keybinding value that removes a command's shortcut. */
export const UNBOUND_SHORTCUT = "none";

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph"]);

const PUNCTUATION_CODE_TO_CHAR: Record<string, string> = {
  comma: ",",
  period: ".",
  slash: "/",
  backslash: "\\",
  bracketleft: "[",
  bracketright: "]",
  semicolon: ";",
  quote: "'",
  backquote: "`",
  equal: "=",
};

const PUNCTUATION_CODE_TO_SHIFTED: Record<string, string> = {
  comma: "<",
  period: ">",
  slash: "?",
  backslash: "|",
  bracketleft: "{",
  bracketright: "}",
  semicolon: ":",
  quote: "\"",
  backquote: "~",
  equal: "+",
};

const CHAR_TO_CANONICAL_CODE: Record<string, string> = {
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "\\": "Backslash",
  "[": "BracketLeft",
  "]": "BracketRight",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backquote",
  "+": "Plus",
  "-": "Minus",
  "=": "Equal",
};

const DISPLAY_CODE_LABELS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Plus: "+",
  Minus: "-",
  Equal: "=",
  Space: "Space",
  Enter: "Enter",
  Escape: "Esc",
  Backspace: "Backspace",
  Delete: "Del",
  Tab: "Tab",
  ArrowLeft: "\u2190",
  ArrowRight: "\u2192",
  ArrowUp: "\u2191",
  ArrowDown: "\u2193",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Home: "Home",
  End: "End",
};

function isFunctionKeyCode(code: string): boolean {
  return /^F([1-9]|1[0-2])$/i.test(code);
}

function normalizeCode(token: string): string | null {
  if (token in CHAR_TO_CANONICAL_CODE) {
    return CHAR_TO_CANONICAL_CODE[token];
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
  const fnMatch = /^f([1-9]|1[0-2])$/i.exec(token);
  if (fnMatch) {
    return `F${fnMatch[1]}`;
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

  const result: ResolvedShortcut = {
    code: "",
    ctrl: false,
    meta: false,
    alt: false,
    shift: false,
  };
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

function toCanonicalShortcut(shortcut: ResolvedShortcut, isMac: boolean): string {
  const parts: string[] = [];
  if (isMac) {
    if (shortcut.meta) parts.push("Mod");
    if (shortcut.ctrl) parts.push("Ctrl");
  } else {
    if (shortcut.ctrl) parts.push("Mod");
    if (shortcut.meta) parts.push("Meta");
  }
  if (shortcut.alt) parts.push("Alt");
  if (shortcut.shift) parts.push("Shift");
  parts.push(shortcut.code);
  return parts.join("+");
}

function formatCodeDisplayLabel(code: string): string {
  if (code in DISPLAY_CODE_LABELS) {
    return DISPLAY_CODE_LABELS[code];
  }
  const keyMatch = /^Key([A-Z])$/.exec(code);
  if (keyMatch) {
    return keyMatch[1];
  }
  const digitMatch = /^Digit([0-9])$/.exec(code);
  if (digitMatch) {
    return digitMatch[1];
  }
  return code;
}

/**
 * Format a shortcut string into human-readable key badge labels, e.g.
 * `"Mod+Comma"` -> `["Ctrl", ","]` (or `["⌘", ","]` on macOS).
 */
export function formatShortcutTokens(
  shortcut: string | null | undefined,
  isMac: boolean = isMacOS(),
): string[] {
  if (!shortcut) {
    return [];
  }
  const resolved = parseShortcut(shortcut, isMac);
  if (!resolved) {
    return [];
  }
  const tokens: string[] = [];
  if (isMac) {
    if (resolved.ctrl) tokens.push("Ctrl");
    if (resolved.alt) tokens.push("Option");
    if (resolved.shift) tokens.push("Shift");
    if (resolved.meta) tokens.push("\u2318");
  } else {
    if (resolved.ctrl) tokens.push("Ctrl");
    if (resolved.meta) tokens.push("Super");
    if (resolved.alt) tokens.push("Alt");
    if (resolved.shift) tokens.push("Shift");
  }
  tokens.push(formatCodeDisplayLabel(resolved.code));
  return tokens;
}

/**
 * Validate whether a captured shortcut is safe to bind globally without breaking
 * normal text input in the editor. Unmodified single keys are rejected unless `F1`-`F12`.
 */
export function validateCapturedShortcut(shortcut: ResolvedShortcut): string | null {
  const hasPrimaryModifier = shortcut.ctrl || shortcut.meta || shortcut.alt;
  if (!hasPrimaryModifier && !isFunctionKeyCode(shortcut.code)) {
    return "Shortcuts must include Ctrl, Alt, or Meta (only F1 to F12 can be bound without modifiers).";
  }
  return null;
}

function resolveCanonicalCodeFromEvent(event: KeyEventLike): string | null {
  const key = event.key ?? "";
  if (key.length === 1) {
    if (/^[a-z]$/i.test(key)) {
      return `Key${key.toUpperCase()}`;
    }
    if (/^[0-9]$/.test(key)) {
      return `Digit${key}`;
    }
    if (key in CHAR_TO_CANONICAL_CODE) {
      return CHAR_TO_CANONICAL_CODE[key];
    }
  }
  if (event.code === "NumpadAdd") {
    return "Plus";
  }
  if (event.code === "NumpadSubtract") {
    return "Minus";
  }
  if (event.code === "NumpadEnter") {
    return "Enter";
  }
  const numpadDigit = /^Numpad([0-9])$/.exec(event.code);
  if (numpadDigit) {
    return `Digit${numpadDigit[1]}`;
  }
  return normalizeCode(event.code);
}

export function getModifierTokensFromEvent(
  event: Pick<KeyEventLike, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  isMac: boolean = isMacOS(),
): string[] {
  const tokens: string[] = [];
  if (isMac) {
    if (event.ctrlKey) tokens.push("Ctrl");
    if (event.altKey) tokens.push("Option");
    if (event.shiftKey) tokens.push("Shift");
    if (event.metaKey) tokens.push("\u2318");
  } else {
    if (event.ctrlKey) tokens.push("Ctrl");
    if (event.metaKey) tokens.push("Super");
    if (event.altKey) tokens.push("Alt");
    if (event.shiftKey) tokens.push("Shift");
  }
  return tokens;
}

/**
 * Process a keydown event during interactive hotkey recording.
 * Returns live modifier chips while modifiers are held, cancels on Escape,
 * rejects unsafe unmodified keys, or returns the locked canonical shortcut.
 */
export function captureShortcutFromKeyEvent(
  event: KeyEventLike,
  isMac: boolean = isMacOS(),
): CapturedShortcutResult {
  if (
    event.code === "Escape" ||
    (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey)
  ) {
    return { kind: "cancel" };
  }

  if (MODIFIER_CODES.has(event.code) || (event.key && MODIFIER_KEYS.has(event.key))) {
    return { kind: "modifiers", tokens: getModifierTokensFromEvent(event, isMac) };
  }

  const code = resolveCanonicalCodeFromEvent(event);
  if (!code) {
    return { kind: "invalid", message: "Unsupported key for shortcut binding." };
  }

  const resolved: ResolvedShortcut = {
    code,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
  };

  const validationError = validateCapturedShortcut(resolved);
  if (validationError) {
    return { kind: "invalid", message: validationError };
  }

  return {
    kind: "captured",
    canonical: toCanonicalShortcut(resolved, isMac),
    resolved,
  };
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

  // Global layout-aware matching for `+`, `-`, `0`, and `Enter` across layouts and numpads.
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

  if (targetCode === "enter") {
    return (
      event.shiftKey === shortcut.shift &&
      (eventCode === "enter" || eventCode === "numpadenter")
    );
  }

  // Global punctuation matching: when the OS reports an ASCII printable `event.key`,
  // match the produced character so relocated punctuation (e.g. `,` on physical `Backslash`)
  // never steals another shortcut like `Mod+Backslash`. Fall back to `event.code` only
  // when `event.key` is absent or non-ASCII (e.g. Cyrillic/Greek/Arabic layouts).
  const punctuationChar = PUNCTUATION_CODE_TO_CHAR[targetCode];
  if (punctuationChar !== undefined) {
    const hasAsciiPrintableKey =
      event.key !== undefined &&
      event.key.length === 1 &&
      event.key.charCodeAt(0) >= 0x20 &&
      event.key.charCodeAt(0) <= 0x7e;

    if (hasAsciiPrintableKey) {
      if (shortcut.shift) {
        if (!event.shiftKey) {
          return false;
        }
        const shiftedChar = PUNCTUATION_CODE_TO_SHIFTED[targetCode];
        return event.key === shiftedChar || event.key === punctuationChar;
      }
      return event.key === punctuationChar && !event.shiftKey;
    }

    return eventCode === targetCode && event.shiftKey === shortcut.shift;
  }

  // Global Latin letter matching: prefer produced ASCII letter on QWERTY/QWERTZ/AZERTY,
  // and fall back to physical `event.code` on non-Latin layouts (Cyrillic, Greek, etc.).
  const letterMatch = /^key([a-z])$/.exec(targetCode);
  if (letterMatch) {
    if (event.shiftKey !== shortcut.shift) {
      return false;
    }
    if (event.key && /^[a-z]$/i.test(event.key)) {
      return event.key.toLowerCase() === letterMatch[1];
    }
    return eventCode === targetCode;
  }

  return eventCode === targetCode && event.shiftKey === shortcut.shift;
}

function isEditableTarget(target: unknown): boolean {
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
  private suspended = false;

  constructor(isMac: boolean = isMacOS()) {
    this.isMac = isMac;
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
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

  /** Effective primary shortcut string: user override (if valid) or the command default. */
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

  private getAllResolvedShortcuts(id: string): ResolvedShortcut[] {
    const command = this.commands.get(id);
    if (!command) {
      return [];
    }
    const resolved: ResolvedShortcut[] = [];
    const primary = this.getResolvedShortcut(id);
    if (primary) {
      resolved.push(primary);
    }
    // Secondary defaults apply only when the user has not explicitly overridden/unbound the command.
    if (this.userBindings[id] === undefined && command.secondaryShortcuts) {
      for (const secondary of command.secondaryShortcuts) {
        const parsed = parseShortcut(secondary, this.isMac);
        if (parsed) {
          resolved.push(parsed);
        }
      }
    }
    return resolved;
  }

  findConflictingCommands(
    candidateShortcut: string,
    excludeCommandId: string,
  ): CommandDescriptor[] {
    const candidate = parseShortcut(candidateShortcut, this.isMac);
    if (!candidate) {
      return [];
    }
    const targetKey = formatShortcut(candidate).toLowerCase();
    const conflicts: CommandDescriptor[] = [];

    for (const command of this.commands.values()) {
      if (command.id === excludeCommandId) {
        continue;
      }
      const existing = this.getResolvedShortcut(command.id);
      if (existing && formatShortcut(existing).toLowerCase() === targetKey) {
        conflicts.push(command);
      }
    }
    return conflicts;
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
   * Frozen while `setSuspended(true)` is active (e.g. during hotkey recording).
   * Inside editable fields only shortcuts with Ctrl/Meta/Alt fire, so plain typing is never hijacked.
   */
  handleKeyDown(event: KeyEventLike): boolean {
    if (this.suspended || event.isComposing) {
      return false;
    }
    const editable = isEditableTarget(event.target);

    for (const command of this.commands.values()) {
      const shortcuts = this.getAllResolvedShortcuts(command.id);
      const matched = shortcuts.find((shortcut) => matchesEvent(shortcut, event));
      if (!matched) continue;
      if (editable && !(matched.ctrl || matched.meta || matched.alt)) continue;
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
