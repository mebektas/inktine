import { redo, undo } from "@codemirror/commands";
import {
  EditorState,
  StateEffect,
  Transaction,
  type Extension,
  type StateCommand,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { EditorMode } from "../editor/livePreview";
import { externalSyncAnnotation } from "../editor/markdownExtensions";
import { isSameOrDescendantPath, remapRenamedPath } from "../lib/relativePath";
import type { ScriptionEventBus } from "./eventBus";

function remapPathMap<T>(map: Map<string, T>, fromPath: string, toPath: string): void {
  const moved: [string, T][] = [];
  for (const [path, value] of map.entries()) {
    if (isSameOrDescendantPath(path, fromPath)) {
      moved.push([path, value]);
    }
  }
  for (const [oldPath] of moved) {
    map.delete(oldPath);
  }
  for (const [oldPath, value] of moved) {
    map.set(remapRenamedPath(oldPath, fromPath, toPath), value);
  }
}

function deletePathMap<T>(map: Map<string, T>, relativePath: string): void {
  for (const path of Array.from(map.keys())) {
    if (isSameOrDescendantPath(path, relativePath)) {
      map.delete(path);
    }
  }
}

const DEFAULT_MAX_CLOSED_STATES = 30;

export interface EditorSessionStoreOptions {
  maxClosedStates?: number;
}

/**
 * Keeps per-document CodeMirror `EditorState` and view mode alive across tab
 * switches, and tracks mounted `EditorView` instances so `UnifiedUndoManager`
 * can replay native CodeMirror undo/redo steps chronologically even for
 * off-screen or previously closed notes.
 *
 * Unmounted (`closed`) states are bounded by an LRU limit so long-running
 * sessions do not accumulate unbounded history in RAM.
 */
export interface PendingEditorReveal {
  offset?: number;
  lineNumber?: number;
  column?: number;
  headingText?: string;
}

export class EditorSessionStore {
  private readonly statesByPath = new Map<string, EditorState>();
  private readonly modesByPath = new Map<string, EditorMode>();
  private readonly viewsByPath = new Map<string, Set<EditorView>>();
  private readonly pendingRevealsByPath = new Map<string, PendingEditorReveal>();
  private readonly replayingPaths = new Set<string>();
  private readonly unsubscribers: (() => void)[] = [];
  private readonly maxClosedStates: number;

  constructor(
    private readonly eventBus: ScriptionEventBus,
    options: EditorSessionStoreOptions = {},
  ) {
    this.maxClosedStates = Math.max(
      1,
      options.maxClosedStates ?? DEFAULT_MAX_CLOSED_STATES,
    );
    this.connect();
  }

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
  }

  disconnect(): void {
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers.length = 0;
  }

  getState(relativePath: string): EditorState | undefined {
    return this.statesByPath.get(relativePath);
  }

  getMode(relativePath: string): EditorMode {
    return this.modesByPath.get(relativePath) ?? "live";
  }

  setMode(relativePath: string, mode: EditorMode): void {
    this.modesByPath.set(relativePath, mode);
  }

  /**
   * Returns an existing cached `EditorState` (synced to `content` without
   * polluting history if disk content changed while unmounted) or creates a new one.
   */
  getOrCreateState(
    relativePath: string,
    content: string,
    extensions: Extension[],
  ): EditorState {
    const existing = this.statesByPath.get(relativePath);
    if (existing) {
      const reconfigured = existing.update({
        effects: StateEffect.reconfigure.of(extensions),
        changes:
          existing.doc.toString() === content
            ? undefined
            : { from: 0, to: existing.doc.length, insert: content },
        annotations: [
          Transaction.addToHistory.of(false),
          externalSyncAnnotation.of(true),
        ],
      }).state;
      this.touchState(relativePath, reconfigured);
      return reconfigured;
    }

    const created = EditorState.create({
      doc: content,
      extensions,
    });
    this.touchState(relativePath, created);
    return created;
  }

  saveState(relativePath: string, state: EditorState): void {
    this.touchState(relativePath, state);
  }

  /**
   * Persists a view's state unless it is a passive split-pane mirror receiving
   * an external sync while another view for the same path owns the active history.
   */
  saveViewState(
    relativePath: string,
    view: EditorView,
    state: EditorState,
    isExternalSync: boolean,
  ): void {
    if (isExternalSync && !this.replayingPaths.has(relativePath)) {
      const views = this.viewsByPath.get(relativePath);
      if (views && views.size > 1 && !view.hasFocus) {
        return;
      }
    }
    this.touchState(relativePath, state);
  }

  private touchState(relativePath: string, state: EditorState): void {
    if (this.statesByPath.has(relativePath)) {
      this.statesByPath.delete(relativePath);
    }
    this.statesByPath.set(relativePath, state);
    this.evictClosedOverflow();
  }

  private evictClosedOverflow(): void {
    let closedCount = 0;
    for (const path of this.statesByPath.keys()) {
      if (!this.viewsByPath.has(path)) {
        closedCount += 1;
      }
    }
    if (closedCount <= this.maxClosedStates) {
      return;
    }
    for (const path of Array.from(this.statesByPath.keys())) {
      if (closedCount <= this.maxClosedStates) {
        break;
      }
      if (!this.viewsByPath.has(path)) {
        this.statesByPath.delete(path);
        closedCount -= 1;
      }
    }
  }

  registerView(relativePath: string, view: EditorView): () => void {
    let set = this.viewsByPath.get(relativePath);
    if (!set) {
      set = new Set();
      this.viewsByPath.set(relativePath, set);
    }
    set.add(view);
    const pending = this.pendingRevealsByPath.get(relativePath);
    if (pending) {
      this.pendingRevealsByPath.delete(relativePath);
      queueMicrotask(() => {
        this.applyRevealToView(view, pending);
      });
    }
    return () => {
      const current = this.viewsByPath.get(relativePath);
      if (!current) {
        return;
      }
      current.delete(view);
      if (current.size === 0) {
        this.viewsByPath.delete(relativePath);
        this.evictClosedOverflow();
      }
    };
  }

  isReplaying(relativePath: string): boolean {
    return this.replayingPaths.has(relativePath);
  }

  getFocusedView(): EditorView | null {
    for (const views of this.viewsByPath.values()) {
      for (const view of views) {
        if (view.hasFocus) {
          return view;
        }
      }
    }
    return null;
  }

  getActiveView(preferredPath?: string | null): EditorView | null {
    const focused = this.getFocusedView();
    if (focused) {
      return focused;
    }
    if (preferredPath) {
      const preferredViews = this.viewsByPath.get(preferredPath);
      if (preferredViews) {
        for (const view of preferredViews) {
          return view;
        }
      }
    }
    return null;
  }

  private getPrimaryView(relativePath: string): EditorView | null {
    const views = this.viewsByPath.get(relativePath);
    if (!views || views.size === 0) {
      return null;
    }
    let fallback: EditorView | null = null;
    for (const candidate of views) {
      if (candidate.hasFocus) {
        return candidate;
      }
      if (!fallback) {
        fallback = candidate;
      }
    }
    return fallback;
  }

  private resolveRevealOffset(
    view: EditorView,
    reveal: PendingEditorReveal,
  ): number {
    const doc = view.state.doc;
    if (reveal.headingText) {
      const needle = reveal.headingText.trim().toLowerCase();
      for (let lineNo = 1; lineNo <= doc.lines; lineNo += 1) {
        const line = doc.line(lineNo);
        const match = /^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*$/.exec(line.text);
        if (match && match[1].trim().toLowerCase() === needle) {
          return line.from;
        }
      }
    }
    if (reveal.lineNumber !== undefined) {
      const clampedLine = Math.max(1, Math.min(reveal.lineNumber, doc.lines));
      const line = doc.line(clampedLine);
      const col = Math.max(0, Math.min(reveal.column ?? 0, line.length));
      return line.from + col;
    }
    return Math.max(0, Math.min(reveal.offset ?? 0, doc.length));
  }

  private applyRevealToView(
    view: EditorView,
    reveal: PendingEditorReveal,
  ): void {
    const targetOffset = this.resolveRevealOffset(view, reveal);
    view.dispatch({
      selection: { anchor: targetOffset },
      effects: EditorView.scrollIntoView(targetOffset, {
        y: "center",
        yMargin: 28,
      }),
    });
    view.focus();
  }

  /**
   * Reveals a target offset, line number, or heading immediately if the note is
   * mounted, or queues it to run as soon as the note's editor mounts.
   */
  scheduleReveal(relativePath: string, reveal: PendingEditorReveal): void {
    const view = this.getPrimaryView(relativePath);
    if (view) {
      this.pendingRevealsByPath.delete(relativePath);
      this.applyRevealToView(view, reveal);
      return;
    }
    this.pendingRevealsByPath.set(relativePath, reveal);
  }

  /**
   * Scrolls the mounted editor for `relativePath` to `offset` and moves the
   * caret there (used by the Inspector Outline heading jump).
   */
  revealOffset(relativePath: string, offset: number): boolean {
    const view = this.getPrimaryView(relativePath);
    if (!view) {
      return false;
    }
    const clamped = Math.max(0, Math.min(offset, view.state.doc.length));
    view.dispatch({
      selection: { anchor: clamped },
      effects: EditorView.scrollIntoView(clamped, { y: "start", yMargin: 24 }),
    });
    view.focus();
    return true;
  }

  /**
   * Applies a programmatic content replacement through the mounted CodeMirror
   * view so native undo history and `UnifiedUndoManager` stay synchronized.
   * Returns `false` if no editable view is mounted (caller may fall back).
   */
  applyEdit(relativePath: string, nextContent: string): boolean {
    const view = this.getPrimaryView(relativePath);
    if (!view || view.state.readOnly) {
      return false;
    }
    if (view.state.doc.toString() === nextContent) {
      return true;
    }
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: nextContent },
      userEvent: "input.inspector",
    });
    return true;
  }

  private runHistoryCommand(
    relativePath: string,
    command: StateCommand,
    onContentSync: (relativePath: string, nextContent: string) => void,
  ): boolean {
    const primaryView = this.getPrimaryView(relativePath);
    if (primaryView) {
      let applied = false;
      this.replayingPaths.add(relativePath);
      try {
        const ran = command({
          state: primaryView.state,
          dispatch: (tr) => {
            applied = true;
            primaryView.dispatch(tr);
          },
        });
        if (ran && applied) {
          const nextState = primaryView.state;
          this.statesByPath.set(relativePath, nextState);
          onContentSync(relativePath, nextState.doc.toString());
          return true;
        }
        return false;
      } finally {
        this.replayingPaths.delete(relativePath);
      }
    }

    const cached = this.statesByPath.get(relativePath);
    if (!cached) {
      return false;
    }

    let nextState: EditorState | null = null;
    const ran = command({
      state: cached,
      dispatch: (tr) => {
        nextState = tr.state;
      },
    });
    if (ran && nextState !== null) {
      const resolvedState: EditorState = nextState;
      this.statesByPath.set(relativePath, resolvedState);
      onContentSync(relativePath, resolvedState.doc.toString());
      return true;
    }
    return false;
  }

  undoDocument(
    relativePath: string,
    onContentSync: (relativePath: string, nextContent: string) => void,
  ): boolean {
    return this.runHistoryCommand(relativePath, undo, onContentSync);
  }

  redoDocument(
    relativePath: string,
    onContentSync: (relativePath: string, nextContent: string) => void,
  ): boolean {
    return this.runHistoryCommand(relativePath, redo, onContentSync);
  }

  private handleMoved(fromPath: string, toPath: string): void {
    remapPathMap(this.statesByPath, fromPath, toPath);
    remapPathMap(this.modesByPath, fromPath, toPath);
  }

  private handleDeleted(relativePath: string): void {
    deletePathMap(this.statesByPath, relativePath);
    deletePathMap(this.modesByPath, relativePath);
  }

  clearAll(): void {
    this.statesByPath.clear();
    this.modesByPath.clear();
    this.pendingRevealsByPath.clear();
  }
}
