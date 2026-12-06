import { isSameOrDescendantPath, parentRelativePath } from "../lib/relativePath";
import type { NodeKind } from "../types/vault";

export type DragKind =
  | "pane-resize"
  | "sidebar-resize"
  | "tab"
  | "explorer-entry"
  | "sidebar-panel"
  | "bookmark";

export interface ActiveDragLock {
  kind: DragKind;
  ownerId: string;
}

export const DRAG_THRESHOLD_PX = 5;
export const AUTO_EXPAND_HOVER_MS = 500;

export const DEFAULT_LEFT_SIDEBAR_PANELS: readonly string[] = [
  "explorer",
  "bookmarks",
];
export const DEFAULT_RIGHT_SIDEBAR_PANELS: readonly string[] = ["inspector"];

/**
 * Coordinates all active drag interactions (`pane-resize`, `sidebar-resize`,
 * `tab`, `explorer-entry`, `sidebar-panel`) so two drags can never collide.
 */
export class DragGuard {
  private active: ActiveDragLock | null = null;

  tryAcquire(kind: DragKind, ownerId: string): boolean {
    if (this.active !== null && this.active.ownerId !== ownerId) {
      return false;
    }
    this.active = { kind, ownerId };
    return true;
  }

  release(ownerId: string): void {
    if (this.active?.ownerId === ownerId) {
      this.active = null;
    }
  }

  forceRelease(): void {
    this.active = null;
  }

  getActive(): ActiveDragLock | null {
    return this.active;
  }

  isActive(kind?: DragKind): boolean {
    if (this.active === null) {
      return false;
    }
    return kind === undefined ? true : this.active.kind === kind;
  }
}

export const dragGuard = new DragGuard();

export function hasExceededDragThreshold(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= DRAG_THRESHOLD_PX;
}

/**
 * Validates whether dragging `sourcePath` (`file` or `folder`) onto `targetDirPath`
 * (where `""` represents the vault root) is legal.
 * Rejects dropping into the current parent folder, into itself, or into any descendant.
 */
export function canDropExplorerEntry(
  sourcePath: string,
  sourceKind: NodeKind,
  targetDirPath: string,
): boolean {
  const cleanSource = sourcePath.trim();
  const cleanTarget = targetDirPath.trim();
  if (!cleanSource) {
    return false;
  }

  const currentParent = parentRelativePath(cleanSource) ?? "";
  if (cleanTarget === currentParent) {
    return false;
  }

  if (
    sourceKind === "folder" &&
    cleanTarget !== "" &&
    isSameOrDescendantPath(cleanTarget, cleanSource)
  ) {
    return false;
  }

  return true;
}

/**
 * Reorders a sidebar panel within its dock or moves it across Left <-> Right docks.
 * Preserves uniqueness and never drops panels.
 */
export function moveSidebarPanel(
  leftPanels: readonly string[],
  rightPanels: readonly string[],
  panelId: string,
  targetSide: "left" | "right",
  targetIndex?: number,
): { left: string[]; right: string[] } {
  const inLeft = leftPanels.includes(panelId);
  const inRight = rightPanels.includes(panelId);
  if (!inLeft && !inRight) {
    return { left: [...leftPanels], right: [...rightPanels] };
  }

  const nextLeft = leftPanels.filter((id) => id !== panelId);
  const nextRight = rightPanels.filter((id) => id !== panelId);
  const dest = targetSide === "left" ? nextLeft : nextRight;

  const insertAt =
    targetIndex === undefined
      ? dest.length
      : Math.min(dest.length, Math.max(0, Math.round(targetIndex)));
  dest.splice(insertAt, 0, panelId);

  return { left: nextLeft, right: nextRight };
}
