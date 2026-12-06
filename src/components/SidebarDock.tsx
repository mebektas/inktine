import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  dragGuard,
  hasExceededDragThreshold,
} from "../core/dragGuard";
import type { SidebarViewDescriptor } from "../core/sidebarRegistry";

export interface PanelDragState {
  panelId: string;
  panelTitle: string;
  targetSide: "left" | "right" | null;
  targetTabId: string | null;
  targetEdge: "before" | "after" | null;
}

interface SidebarDockProps<THost> {
  logicalSide: "left" | "right";
  widthClass: "sidebar-dock-left" | "sidebar-dock-right";
  views: SidebarViewDescriptor<THost>[];
  activeViewId: string | null;
  host: THost;
  activePanelDrag: PanelDragState | null;
  onSelectView: (viewId: string) => void;
  onPanelDragChange: (state: PanelDragState | null) => void;
  onMovePanel: (
    panelId: string,
    targetSide: "left" | "right",
    targetIndex?: number,
  ) => void;
  footer?: ReactNode;
}

export function SidebarDock<THost>({
  logicalSide,
  widthClass,
  views,
  activeViewId,
  host,
  activePanelDrag,
  onSelectView,
  onPanelDragChange,
  onMovePanel,
  footer,
}: SidebarDockProps<THost>) {
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostPosRef = useRef<{ x: number; y: number }>({ x: -9999, y: -9999 });
  const [draggingLocal, setDraggingLocal] = useState<{
    panelId: string;
    title: string;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const onPanelDragChangeRef = useRef(onPanelDragChange);
  onPanelDragChangeRef.current = onPanelDragChange;
  const dragSessionRef = useRef<{
    ownerId: string;
    pointerId: number;
    captureEl: HTMLButtonElement;
    panelId: string;
    panelTitle: string;
    startX: number;
    startY: number;
    active: boolean;
    targetSide: "left" | "right" | null;
    targetIndex: number | undefined;
    targetTabId: string | null;
    targetEdge: "before" | "after" | null;
  } | null>(null);

  const cleanupDrag = () => {
    const session = dragSessionRef.current;
    if (!session) {
      return;
    }
    if (session.captureEl.hasPointerCapture(session.pointerId)) {
      session.captureEl.releasePointerCapture(session.pointerId);
    }
    dragGuard.release(session.ownerId);
    dragSessionRef.current = null;
    setDraggingLocal(null);
    onPanelDragChangeRef.current(null);
    document.body.classList.remove("is-dragging-item");
  };

  const cleanupDragRef = useRef(cleanupDrag);
  cleanupDragRef.current = cleanupDrag;

  useEffect(() => {
    const onCancelGlobal = () => {
      if (dragSessionRef.current?.active) {
        cleanupDragRef.current();
      } else {
        dragSessionRef.current = null;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dragSessionRef.current) {
        event.preventDefault();
        cleanupDragRef.current();
      }
    };
    const onWindowPointerEnd = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (session && session.pointerId === event.pointerId) {
        cleanupDragRef.current();
      }
    };
    window.addEventListener("blur", onCancelGlobal);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    return () => {
      window.removeEventListener("blur", onCancelGlobal);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      if (dragSessionRef.current) {
        dragGuard.release(dragSessionRef.current.ownerId);
        dragSessionRef.current = null;
        document.body.classList.remove("is-dragging-item");
      }
    };
  }, []);

  const resolvedActive =
    views.find((view) => view.id === activeViewId) ?? views[0] ?? null;

  const isDockDropTarget =
    activePanelDrag !== null &&
    activePanelDrag.targetSide === logicalSide &&
    activePanelDrag.targetTabId === null;

  const handleTabPointerDown = (
    view: SidebarViewDescriptor<THost>,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button !== 0 || dragGuard.isActive()) {
      return;
    }
    dragSessionRef.current = {
      ownerId: `sidebar-panel:${view.id}:${event.pointerId}`,
      pointerId: event.pointerId,
      captureEl: event.currentTarget,
      panelId: view.id,
      panelTitle: view.title,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      targetSide: null,
      targetIndex: undefined,
      targetTabId: null,
      targetEdge: null,
    };
  };

  const handleTabPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    if (!session.active) {
      if (
        !hasExceededDragThreshold(
          session.startX,
          session.startY,
          event.clientX,
          event.clientY,
        )
      ) {
        return;
      }
      if (!dragGuard.tryAcquire("sidebar-panel", session.ownerId)) {
        dragSessionRef.current = null;
        return;
      }
      session.active = true;
      suppressClickRef.current = true;
      window.getSelection()?.removeAllRanges();
      session.captureEl.setPointerCapture(event.pointerId);
      document.body.classList.add("is-dragging-item");
      setDraggingLocal({ panelId: session.panelId, title: session.panelTitle });
    }

    const gx = Math.round(event.clientX + 12);
    const gy = Math.round(event.clientY + 12);
    ghostPosRef.current = { x: gx, y: gy };
    if (ghostRef.current) {
      ghostRef.current.style.setProperty("--drag-x", `${gx}px`);
      ghostRef.current.style.setProperty("--drag-y", `${gy}px`);
    }

    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const tabEl = hit?.closest<HTMLElement>("[data-sidebar-panel-tab]");
    if (tabEl) {
      const targetSideRaw = tabEl.dataset.sidebarLogicalSide;
      const targetTabId = tabEl.dataset.sidebarPanelTab ?? null;
      const targetIdxRaw = Number.parseInt(tabEl.dataset.sidebarPanelIndex ?? "", 10);
      if (
        (targetSideRaw === "left" || targetSideRaw === "right") &&
        targetTabId &&
        Number.isFinite(targetIdxRaw)
      ) {
        const rect = tabEl.getBoundingClientRect();
        const edge = event.clientX < rect.left + rect.width / 2 ? "before" : "after";
        let insertIdx = edge === "after" ? targetIdxRaw + 1 : targetIdxRaw;
        // Adjust index when moving rightward within the same dock
        if (targetSideRaw === logicalSide) {
          const fromIdx = views.findIndex((v) => v.id === session.panelId);
          if (fromIdx !== -1 && fromIdx < insertIdx) {
            insertIdx -= 1;
          }
        }
        session.targetSide = targetSideRaw;
        session.targetIndex = insertIdx;
        session.targetTabId = targetTabId;
        session.targetEdge = edge;
        onPanelDragChange({
          panelId: session.panelId,
          panelTitle: session.panelTitle,
          targetSide: targetSideRaw,
          targetTabId,
          targetEdge: edge,
        });
        return;
      }
    }

    const dockEl = hit?.closest<HTMLElement>("[data-sidebar-dock-side]");
    const dockSideRaw = dockEl?.dataset.sidebarDockSide;
    if (dockSideRaw === "left" || dockSideRaw === "right") {
      session.targetSide = dockSideRaw;
      session.targetIndex = undefined;
      session.targetTabId = null;
      session.targetEdge = null;
      onPanelDragChange({
        panelId: session.panelId,
        panelTitle: session.panelTitle,
        targetSide: dockSideRaw,
        targetTabId: null,
        targetEdge: null,
      });
      return;
    }

    session.targetSide = null;
    session.targetIndex = undefined;
    session.targetTabId = null;
    session.targetEdge = null;
    onPanelDragChange({
      panelId: session.panelId,
      panelTitle: session.panelTitle,
      targetSide: null,
      targetTabId: null,
      targetEdge: null,
    });
  };

  const handleTabPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    const wasActive = session.active;
    const panelId = session.panelId;
    const targetSide = session.targetSide;
    const targetIndex = session.targetIndex;
    cleanupDrag();

    if (wasActive && targetSide !== null) {
      onMovePanel(panelId, targetSide, targetIndex);
    }
    if (wasActive) {
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
  };

  return (
    <aside
      className={`sidebar-dock ${widthClass}${
        isDockDropTarget ? " is-drop-target" : ""
      }`}
      data-sidebar-dock-side={logicalSide}
      aria-label={logicalSide === "left" ? "Primary Sidebar" : "Secondary Sidebar"}
    >
      <div className="sidebar-dock-tabs" role="tablist" aria-label="Sidebar panels">
        {views.map((view, idx) => {
          const Icon = view.icon;
          const isActive = resolvedActive?.id === view.id;
          const isDraggingThis = activePanelDrag?.panelId === view.id;
          const isDropBefore =
            activePanelDrag !== null &&
            activePanelDrag.panelId !== view.id &&
            activePanelDrag.targetTabId === view.id &&
            activePanelDrag.targetEdge === "before";
          const isDropAfter =
            activePanelDrag !== null &&
            activePanelDrag.panelId !== view.id &&
            activePanelDrag.targetTabId === view.id &&
            activePanelDrag.targetEdge === "after";

          return (
            <button
              key={view.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-sidebar-panel-tab={view.id}
              data-sidebar-logical-side={logicalSide}
              data-sidebar-panel-index={idx}
              className={`sidebar-dock-tab${isActive ? " is-active" : ""}${
                isDraggingThis ? " is-dragging" : ""
              }${isDropBefore ? " is-drop-before" : ""}${
                isDropAfter ? " is-drop-after" : ""
              }`}
              title={`${view.title} (drag to reorder or move between sidebars)`}
              onPointerDown={(e) => handleTabPointerDown(view, e)}
              onPointerMove={handleTabPointerMove}
              onPointerUp={handleTabPointerUp}
              onPointerCancel={handleTabPointerUp}
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onSelectView(view.id);
              }}
            >
              {Icon && <Icon className="sidebar-dock-tab-icon" />}
              <span className="sidebar-dock-tab-label">{view.title}</span>
            </button>
          );
        })}
      </div>

      <div className="sidebar-dock-body">
        {resolvedActive ? (
          resolvedActive.render({ host, slot: logicalSide })
        ) : (
          <div className="sidebar-empty">
            <span>Drag a panel tab here to dock it.</span>
          </div>
        )}
      </div>

      {footer}

      {draggingLocal && (
        <div
          ref={(el) => {
            ghostRef.current = el;
            if (el) {
              el.style.setProperty("--drag-x", `${ghostPosRef.current.x}px`);
              el.style.setProperty("--drag-y", `${ghostPosRef.current.y}px`);
            }
          }}
          className="drag-ghost"
          aria-hidden="true"
        >
          {draggingLocal.title}
        </div>
      )}
    </aside>
  );
}
