import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { dragGuard } from "../core/dragGuard";
import {
  MIN_PANE_RATIO,
  computeResizedPair,
  normalizeSizes,
  type LayoutNode,
  type LayoutSplit,
  type PaneTab,
  type SplitDirection,
} from "../core/layoutTree";
import { PaneView } from "./PaneView";
import type { TabDisplayMeta } from "./TabBar";

const KEYBOARD_SPLIT_STEP = 0.05;
const FALLBACK_DIVIDER_PX = 4;

export interface SplitLayoutProps {
  node: LayoutNode;
  focusedPaneId: string;
  isMultiPane: boolean;
  resolveTabMeta: (tab: PaneTab) => TabDisplayMeta;
  renderTabContent: (tab: PaneTab | null, paneId: string) => ReactNode;
  onFocusPane: (paneId: string) => void;
  onSelectTab: (paneId: string, tabId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onTogglePinTab: (paneId: string, tabId: string) => void;
  onMoveTab: (
    fromPaneId: string,
    tabId: string,
    toPaneId: string,
    targetIndex?: number,
  ) => void;
  onNavigateHistory: (paneId: string, delta: -1 | 1) => void;
  onSplitPane: (paneId: string, direction: SplitDirection) => void;
  onOpenTabContextMenu: (paneId: string, tab: PaneTab, x: number, y: number) => void;
  onResizeSplitDivider: (
    splitId: string,
    dividerIndex: number,
    delta: number,
  ) => void;
}

interface SplitBranchProps extends Omit<SplitLayoutProps, "node"> {
  split: LayoutSplit;
}

function applyPaneWeightVar(el: HTMLDivElement | null, weight: number): void {
  if (!el) {
    return;
  }
  el.style.setProperty("--pane-weight", weight.toFixed(6));
}

function SplitBranch({
  split,
  focusedPaneId,
  isMultiPane,
  resolveTabMeta,
  renderTabContent,
  onFocusPane,
  onSelectTab,
  onCloseTab,
  onTogglePinTab,
  onMoveTab,
  onNavigateHistory,
  onSplitPane,
  onOpenTabContextMenu,
  onResizeSplitDivider,
}: SplitBranchProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const branchRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const dragStateRef = useRef<{
    ownerId: string;
    pointerId: number;
    captureEl: HTMLDivElement;
    dividerIndex: number;
    startPos: number;
    startFirst: number;
    startSecond: number;
    latestFirst: number;
    latestSecond: number;
    availableSize: number;
  } | null>(null);

  const isHorizontal = split.direction === "horizontal";
  const bodyResizeClass = isHorizontal ? "is-resizing-col" : "is-resizing-row";
  const normalizedSizes = normalizeSizes(split.sizes);

  const cancelDrag = () => {
    const drag = dragStateRef.current;
    if (!drag) {
      return;
    }
    if (drag.captureEl.hasPointerCapture(drag.pointerId)) {
      drag.captureEl.releasePointerCapture(drag.pointerId);
    }
    applyPaneWeightVar(branchRefs.current[drag.dividerIndex] ?? null, drag.startFirst);
    applyPaneWeightVar(
      branchRefs.current[drag.dividerIndex + 1] ?? null,
      drag.startSecond,
    );
    dragGuard.release(drag.ownerId);
    dragStateRef.current = null;
    setDraggingIndex(null);
    document.body.classList.remove("is-resizing-col", "is-resizing-row");
  };

  const cancelDragRef = useRef(cancelDrag);
  cancelDragRef.current = cancelDrag;

  useLayoutEffect(() => {
    branchRefs.current.length = split.children.length;
    if (dragStateRef.current) {
      return;
    }
    const sizes = normalizeSizes(split.sizes);
    for (let i = 0; i < split.children.length; i += 1) {
      applyPaneWeightVar(branchRefs.current[i] ?? null, sizes[i]);
    }
  }, [split.sizes, split.children]);

  useEffect(() => {
    const onBlur = () => cancelDragRef.current();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dragStateRef.current) {
        event.preventDefault();
        cancelDragRef.current();
      }
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
      if (dragStateRef.current) {
        dragGuard.release(dragStateRef.current.ownerId);
        dragStateRef.current = null;
      }
      document.body.classList.remove("is-resizing-col", "is-resizing-row");
    };
  }, []);

  const handlePointerDown = (
    dividerIndex: number,
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) {
      return;
    }
    const containerEl = containerRef.current;
    if (!containerEl) {
      return;
    }

    const ownerId = `pane-resize:${split.id}:${dividerIndex}:${event.pointerId}`;
    if (!dragGuard.tryAcquire("pane-resize", ownerId)) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    const containerRect = containerEl.getBoundingClientRect();
    const dividerRect = event.currentTarget.getBoundingClientRect();
    const dividerThickness =
      (isHorizontal ? dividerRect.width : dividerRect.height) ||
      FALLBACK_DIVIDER_PX;
    const totalSize = isHorizontal ? containerRect.width : containerRect.height;
    const availableSize = Math.max(
      1,
      totalSize - (split.children.length - 1) * dividerThickness,
    );

    const startFirst = normalizedSizes[dividerIndex];
    const startSecond = normalizedSizes[dividerIndex + 1];

    dragStateRef.current = {
      ownerId,
      pointerId: event.pointerId,
      captureEl: event.currentTarget,
      dividerIndex,
      startPos: isHorizontal ? event.clientX : event.clientY,
      startFirst,
      startSecond,
      latestFirst: startFirst,
      latestSecond: startSecond,
      availableSize,
    };
    setDraggingIndex(dividerIndex);
    document.body.classList.add(bodyResizeClass);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const currentPos = isHorizontal ? event.clientX : event.clientY;
    const delta = (currentPos - drag.startPos) / drag.availableSize;
    const [nextFirst, nextSecond] = computeResizedPair(
      drag.startFirst,
      drag.startSecond,
      delta,
    );
    drag.latestFirst = nextFirst;
    drag.latestSecond = nextSecond;

    applyPaneWeightVar(branchRefs.current[drag.dividerIndex] ?? null, nextFirst);
    applyPaneWeightVar(
      branchRefs.current[drag.dividerIndex + 1] ?? null,
      nextSecond,
    );
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragGuard.release(drag.ownerId);
    dragStateRef.current = null;
    setDraggingIndex(null);
    document.body.classList.remove("is-resizing-col", "is-resizing-row");

    const committedDelta = drag.latestFirst - drag.startFirst;
    if (Math.abs(committedDelta) > 0.0001) {
      onResizeSplitDivider(split.id, drag.dividerIndex, committedDelta);
    }
  };

  const handleDoubleClick = (dividerIndex: number) => {
    const first = normalizedSizes[dividerIndex];
    const second = normalizedSizes[dividerIndex + 1];
    const target = (first + second) / 2;
    const delta = target - first;
    if (Math.abs(delta) > 0.0001) {
      applyPaneWeightVar(branchRefs.current[dividerIndex] ?? null, target);
      applyPaneWeightVar(branchRefs.current[dividerIndex + 1] ?? null, target);
      onResizeSplitDivider(split.id, dividerIndex, delta);
    }
  };

  const handleKeyDown = (
    dividerIndex: number,
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    const decreaseKey = isHorizontal ? "ArrowLeft" : "ArrowUp";
    const increaseKey = isHorizontal ? "ArrowRight" : "ArrowDown";

    if (event.key === decreaseKey || event.key === increaseKey) {
      event.preventDefault();
      const delta =
        event.key === increaseKey ? KEYBOARD_SPLIT_STEP : -KEYBOARD_SPLIT_STEP;
      const [nextFirst, nextSecond] = computeResizedPair(
        normalizedSizes[dividerIndex],
        normalizedSizes[dividerIndex + 1],
        delta,
      );
      const actualDelta = nextFirst - normalizedSizes[dividerIndex];
      if (Math.abs(actualDelta) > 0.0001) {
        applyPaneWeightVar(branchRefs.current[dividerIndex] ?? null, nextFirst);
        applyPaneWeightVar(
          branchRefs.current[dividerIndex + 1] ?? null,
          nextSecond,
        );
        onResizeSplitDivider(split.id, dividerIndex, actualDelta);
      }
    } else if (event.key === "Home") {
      event.preventDefault();
      handleDoubleClick(dividerIndex);
    }
  };

  const childProps = {
    focusedPaneId,
    isMultiPane,
    resolveTabMeta,
    renderTabContent,
    onFocusPane,
    onSelectTab,
    onCloseTab,
    onTogglePinTab,
    onMoveTab,
    onNavigateHistory,
    onSplitPane,
    onOpenTabContextMenu,
    onResizeSplitDivider,
  };

  return (
    <div
      ref={containerRef}
      className={`split-container is-${split.direction}`}
    >
      {split.children.map((child, idx) => {
        const pairSum =
          idx < split.children.length - 1
            ? normalizedSizes[idx] + normalizedSizes[idx + 1]
            : 0;
        const minRatio = Math.min(MIN_PANE_RATIO, pairSum * 0.25);

        return (
          <Fragment key={child.id}>
            <div
              ref={(el) => {
                branchRefs.current[idx] = el;
                if (el && !dragStateRef.current) {
                  applyPaneWeightVar(el, normalizedSizes[idx]);
                }
              }}
              className="split-branch"
            >
              <SplitLayout node={child} {...childProps} />
            </div>

            {idx < split.children.length - 1 && (
              <div
                className={`split-divider is-${split.direction}${
                  draggingIndex === idx ? " is-dragging" : ""
                }`}
                role="separator"
                aria-orientation={isHorizontal ? "vertical" : "horizontal"}
                aria-label={
                  isHorizontal
                    ? `Resize horizontal split ${idx + 1}`
                    : `Resize vertical split ${idx + 1}`
                }
                aria-valuemin={Math.round(minRatio * 100)}
                aria-valuemax={Math.round((pairSum - minRatio) * 100)}
                aria-valuenow={Math.round(normalizedSizes[idx] * 100)}
                tabIndex={0}
                title="Drag to resize adjacent panes (double-click to equalize)"
                onPointerDown={(e) => handlePointerDown(idx, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={finishDrag}
                onPointerCancel={cancelDrag}
                onDoubleClick={() => handleDoubleClick(idx)}
                onKeyDown={(e) => handleKeyDown(idx, e)}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

export function SplitLayout(props: SplitLayoutProps) {
  const { node } = props;
  if (node.kind === "leaf") {
    return (
      <PaneView
        leaf={node}
        isFocused={node.id === props.focusedPaneId}
        isMultiPane={props.isMultiPane}
        resolveTabMeta={props.resolveTabMeta}
        renderTabContent={props.renderTabContent}
        onFocusPane={props.onFocusPane}
        onSelectTab={props.onSelectTab}
        onCloseTab={props.onCloseTab}
        onTogglePinTab={props.onTogglePinTab}
        onMoveTab={props.onMoveTab}
        onNavigateHistory={props.onNavigateHistory}
        onSplitPane={props.onSplitPane}
        onOpenTabContextMenu={props.onOpenTabContextMenu}
      />
    );
  }

  return (
    <SplitBranch
      split={node}
      focusedPaneId={props.focusedPaneId}
      isMultiPane={props.isMultiPane}
      resolveTabMeta={props.resolveTabMeta}
      renderTabContent={props.renderTabContent}
      onFocusPane={props.onFocusPane}
      onSelectTab={props.onSelectTab}
      onCloseTab={props.onCloseTab}
      onTogglePinTab={props.onTogglePinTab}
      onMoveTab={props.onMoveTab}
      onNavigateHistory={props.onNavigateHistory}
      onSplitPane={props.onSplitPane}
      onOpenTabContextMenu={props.onOpenTabContextMenu}
      onResizeSplitDivider={props.onResizeSplitDivider}
    />
  );
}
