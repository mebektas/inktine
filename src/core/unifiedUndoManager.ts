import {
  baseNameFromRelativePath,
  isSameOrDescendantPath,
  remapRenamedPath,
} from "../lib/relativePath";

export type UndoScope = "app" | "vault";

export interface UndoStepInput {
  id?: string;
  label: string;
  scope: UndoScope;
  /** Rapid consecutive steps with the same key within the coalesce window merge into one step. */
  coalesceKey?: string;
  /** Optional vault file path to surface if undoing/redoing an off-screen document edit. */
  revealResourcePath?: string;
  undo: (resolvedResourcePath?: string) => void | Promise<void>;
  redo: (resolvedResourcePath?: string) => void | Promise<void>;
}

export interface UndoStep extends UndoStepInput {
  id: string;
  timestamp: number;
}

export interface UndoNotification {
  id: number;
  kind: "undo" | "redo" | "info" | "error";
  message: string;
}

export interface UndoSnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  busy: boolean;
  lastNotification: UndoNotification | null;
}

export interface UnifiedUndoManagerOptions {
  maxSteps?: number;
  coalesceWindowMs?: number;
  now?: () => number;
  onRevealResource?: (relativePath: string) => void | Promise<void>;
}

const DEFAULT_MAX_STEPS = 100;
const DEFAULT_COALESCE_WINDOW_MS = 650;

/**
 * Chronological in-place undo/redo stack for reversible app and vault actions.
 *
 * Exposes `pushExternalStep` as a clean integration hook for the upcoming v0.3.0
 * CodeMirror 6 editor (`@codemirror/commands` history pointers) without adding
 * a temporary text-diff engine on top of `<textarea>`.
 */
export class UnifiedUndoManager {
  private undoStack: UndoStep[] = [];
  private redoStack: UndoStep[] = [];
  private busy = false;
  private stepSeq = 1;
  private notificationSeq = 1;
  private lastNotification: UndoNotification | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshot: UndoSnapshot;

  private readonly maxSteps: number;
  private readonly coalesceWindowMs: number;
  private readonly now: () => number;
  private onRevealResource?: (relativePath: string) => void | Promise<void>;

  constructor(options: UnifiedUndoManagerOptions = {}) {
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    this.coalesceWindowMs = options.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
    this.onRevealResource = options.onRevealResource;
    this.snapshot = this.computeSnapshot();
  }

  setRevealHandler(
    handler: ((relativePath: string) => void | Promise<void>) | undefined,
  ): void {
    this.onRevealResource = handler;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): UndoSnapshot => this.snapshot;

  canUndo(): boolean {
    return this.undoStack.length > 0 && !this.busy;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0 && !this.busy;
  }

  peekUndoLabel(): string | null {
    return this.undoStack.length > 0
      ? this.undoStack[this.undoStack.length - 1].label
      : null;
  }

  peekRedoLabel(): string | null {
    return this.redoStack.length > 0
      ? this.redoStack[this.redoStack.length - 1].label
      : null;
  }

  pushStep(input: UndoStepInput): void {
    const timestamp = this.now();
    const top = this.undoStack[this.undoStack.length - 1];

    if (
      input.coalesceKey &&
      top &&
      top.coalesceKey === input.coalesceKey &&
      top.scope === input.scope &&
      timestamp - top.timestamp <= this.coalesceWindowMs
    ) {
      // Keep original `undo` to restore the state before the rapid sequence started,
      // and update `redo`, `label`, and timestamp to the latest value.
      top.label = input.label;
      top.redo = input.redo;
      top.timestamp = timestamp;
      this.redoStack = [];
      this.publish();
      return;
    }

    const step: UndoStep = {
      ...input,
      id: input.id ?? `undo-${this.stepSeq++}`,
      timestamp,
    };

    this.undoStack.push(step);
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.publish();
  }

  /**
   * Public hook for external editor engines (such as CodeMirror 6 in v0.3.0) to
   * append lightweight chronological history pointers onto the unified stack.
   */
  pushExternalStep(step: UndoStepInput): void {
    this.pushStep(step);
  }

  private async runStep(kind: "undo" | "redo"): Promise<boolean> {
    const source = kind === "undo" ? this.undoStack : this.redoStack;
    const target = kind === "undo" ? this.redoStack : this.undoStack;
    if (this.busy || source.length === 0) {
      return false;
    }
    const step = source[source.length - 1];
    this.busy = true;
    this.publish();

    try {
      if (step.revealResourcePath && this.onRevealResource) {
        await this.onRevealResource(step.revealResourcePath);
      }
      await (kind === "undo"
        ? step.undo(step.revealResourcePath)
        : step.redo(step.revealResourcePath));
      source.pop();
      target.push(step);
      this.lastNotification = {
        id: this.notificationSeq++,
        kind,
        message: `${kind === "undo" ? "Undone" : "Redone"}: ${step.label}`,
      };
      return true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.lastNotification = {
        id: this.notificationSeq++,
        kind: "error",
        message: `Could not ${kind} "${step.label}": ${reason}`,
      };
      return false;
    } finally {
      this.busy = false;
      this.publish();
    }
  }

  async undo(): Promise<boolean> {
    return this.runStep("undo");
  }

  async redo(): Promise<boolean> {
    return this.runStep("redo");
  }

  remapResourcePaths(fromPath: string, toPath: string): void {
    let changed = false;
    const remapStack = (stack: UndoStep[]) => {
      for (const step of stack) {
        if (
          step.revealResourcePath &&
          isSameOrDescendantPath(step.revealResourcePath, fromPath)
        ) {
          const nextPath = remapRenamedPath(
            step.revealResourcePath,
            fromPath,
            toPath,
          );
          if (nextPath !== step.revealResourcePath) {
            step.revealResourcePath = nextPath;
            if (step.label.startsWith("Edit ")) {
              step.label = `Edit ${baseNameFromRelativePath(nextPath)}`;
            }
            changed = true;
          }
        }
      }
    };
    remapStack(this.undoStack);
    remapStack(this.redoStack);
    if (changed) {
      this.publish();
    }
  }

  clearScope(scope: UndoScope): void {
    const prevUndo = this.undoStack.length;
    const prevRedo = this.redoStack.length;
    this.undoStack = this.undoStack.filter((step) => step.scope !== scope);
    this.redoStack = this.redoStack.filter((step) => step.scope !== scope);
    if (this.undoStack.length !== prevUndo || this.redoStack.length !== prevRedo) {
      this.publish();
    }
  }

  notify(message: string, kind: "info" | "error" = "info"): void {
    this.lastNotification = {
      id: this.notificationSeq++,
      kind,
      message,
    };
    this.publish();
  }

  clearNotification(): void {
    if (this.lastNotification !== null) {
      this.lastNotification = null;
      this.publish();
    }
  }

  private computeSnapshot(): UndoSnapshot {
    return {
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      undoLabel: this.peekUndoLabel(),
      redoLabel: this.peekRedoLabel(),
      busy: this.busy,
      lastNotification: this.lastNotification,
    };
  }

  private publish(): void {
    this.snapshot = this.computeSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}
