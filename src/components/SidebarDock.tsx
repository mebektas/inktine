import type { ReactNode } from "react";
import type { SidebarViewDescriptor } from "../core/sidebarRegistry";
import { useI18n, type TranslationKey } from "../i18n";
import { usePointerDrag } from "../lib/usePointerDrag";

const SIDEBAR_TITLE_KEYS: Record<string, TranslationKey> = {
  explorer: "sidebar.explorer",
  bookmarks: "sidebar.bookmarks",
  inspector: "sidebar.inspector",
};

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
  const { t } = useI18n();
  const resolveViewTitle = (view: SidebarViewDescriptor<THost>): string => {
    const key = SIDEBAR_TITLE_KEYS[view.id];
    return key ? t(key) : view.title;
  };
  const {
    draggingPayload: draggingLocal,
    suppressClickRef,
    ghostRefCallback,
    startPointerDown,
    handlePointerMove: handleTabPointerMove,
    handlePointerUp: handleTabPointerUp,
  } = usePointerDrag<
    { panelId: string; title: string },
    { targetSide: "left" | "right" | null; targetIndex: number | undefined },
    HTMLButtonElement
  >({
    kind: "sidebar-panel",
    getOwnerId: (payload, pointerId) =>
      `sidebar-panel:${payload.panelId}:${pointerId}`,
    initialTarget: { targetSide: null, targetIndex: undefined },
    onMove: (payload, clientX, clientY) => {
      const hit = document.elementFromPoint(clientX, clientY);
      const tabEl = hit?.closest<HTMLElement>("[data-sidebar-panel-tab]");
      if (tabEl) {
        const targetSideRaw = tabEl.dataset.sidebarLogicalSide;
        const targetTabId = tabEl.dataset.sidebarPanelTab ?? null;
        const targetIdxRaw = Number.parseInt(
          tabEl.dataset.sidebarPanelIndex ?? "",
          10,
        );
        if (
          (targetSideRaw === "left" || targetSideRaw === "right") &&
          targetTabId &&
          Number.isFinite(targetIdxRaw)
        ) {
          const rect = tabEl.getBoundingClientRect();
          const edge = clientX < rect.left + rect.width / 2 ? "before" : "after";
          let insertIdx = edge === "after" ? targetIdxRaw + 1 : targetIdxRaw;
          // Adjust index when moving rightward within the same dock
          if (targetSideRaw === logicalSide) {
            const fromIdx = views.findIndex((v) => v.id === payload.panelId);
            if (fromIdx !== -1 && fromIdx < insertIdx) {
              insertIdx -= 1;
            }
          }
          onPanelDragChange({
            panelId: payload.panelId,
            panelTitle: payload.title,
            targetSide: targetSideRaw,
            targetTabId,
            targetEdge: edge,
          });
          return { targetSide: targetSideRaw, targetIndex: insertIdx };
        }
      }

      const dockEl = hit?.closest<HTMLElement>("[data-sidebar-dock-side]");
      const dockSideRaw = dockEl?.dataset.sidebarDockSide;
      if (dockSideRaw === "left" || dockSideRaw === "right") {
        onPanelDragChange({
          panelId: payload.panelId,
          panelTitle: payload.title,
          targetSide: dockSideRaw,
          targetTabId: null,
          targetEdge: null,
        });
        return { targetSide: dockSideRaw, targetIndex: undefined };
      }

      onPanelDragChange({
        panelId: payload.panelId,
        panelTitle: payload.title,
        targetSide: null,
        targetTabId: null,
        targetEdge: null,
      });
      return { targetSide: null, targetIndex: undefined };
    },
    onDrop: (payload, target) => {
      if (target.targetSide !== null) {
        onMovePanel(payload.panelId, target.targetSide, target.targetIndex);
      }
    },
    onCleanup: () => {
      onPanelDragChange(null);
    },
  });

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
    startPointerDown({ panelId: view.id, title: view.title }, event);
  };

  return (
    <aside
      className={`sidebar-dock ${widthClass}${
        isDockDropTarget ? " is-drop-target" : ""
      }`}
      data-sidebar-dock-side={logicalSide}
      aria-label={logicalSide === "left" ? "Primary Sidebar" : "Secondary Sidebar"}
    >
      <div
        className={`sidebar-dock-tabs${views.length >= 3 ? " is-compact" : ""}`}
        role="tablist"
        aria-label="Sidebar panels"
      >
        {views.map((view, idx) => {
          const Icon = view.icon;
          const localizedTitle = resolveViewTitle(view);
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
              aria-label={localizedTitle}
              data-sidebar-panel-tab={view.id}
              data-sidebar-logical-side={logicalSide}
              data-sidebar-panel-index={idx}
              className={`sidebar-dock-tab${isActive ? " is-active" : ""}${
                isDraggingThis ? " is-dragging" : ""
              }${isDropBefore ? " is-drop-before" : ""}${
                isDropAfter ? " is-drop-after" : ""
              }`}
              title={localizedTitle}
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
              <span className="sidebar-dock-tab-label">{localizedTitle}</span>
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
        <div ref={ghostRefCallback} className="drag-ghost" aria-hidden="true">
          {draggingLocal.title}
        </div>
      )}
    </aside>
  );
}
