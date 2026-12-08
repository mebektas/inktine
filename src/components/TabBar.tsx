import { useEffect, useRef, useState, type ComponentType } from "react";
import { dragGuard } from "../core/dragGuard";
import type { PaneTab, SplitDirection } from "../core/layoutTree";
import { isMacOS } from "../lib/platform";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CloseIcon,
  FileIcon,
  PinIcon,
  SplitHorizontalIcon,
  SplitVerticalIcon,
} from "./Icons";

export interface TabDisplayMeta {
  title: string;
  tooltip: string;
  hasError: boolean;
  icon?: ComponentType<{ className?: string }>;
}

export interface DraggedTabPayload {
  paneId: string;
  tabId: string;
}

const TAB_DRAG_MIME = "application/x-vaultn-tab";
const TAB_DRAG_OWNER = "tab-drag";
let activeDraggedTab: DraggedTabPayload | null = null;

export function getActiveDraggedTab(): DraggedTabPayload | null {
  return activeDraggedTab;
}

export function isVaultnTabDrag(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) {
    return false;
  }
  return Array.from(dataTransfer.types).includes(TAB_DRAG_MIME);
}

export function clearActiveDraggedTab(): void {
  activeDraggedTab = null;
  dragGuard.release(TAB_DRAG_OWNER);
}

interface TabBarProps {
  paneId: string;
  tabs: readonly PaneTab[];
  activeTabId: string | null;
  isPaneFocused: boolean;
  isMultiPane: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  resolveMeta: (tab: PaneTab) => TabDisplayMeta;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onTogglePinTab: (tabId: string) => void;
  onMoveTab: (
    fromPaneId: string,
    tabId: string,
    toPaneId: string,
    targetIndex?: number,
  ) => void;
  onNavigateHistory: (delta: -1 | 1) => void;
  onSplitPane: (direction: SplitDirection) => void;
  onOpenTabContextMenu: (tab: PaneTab, x: number, y: number) => void;
}

type DropHint = {
  tabId: string;
  edge: "before" | "after";
} | null;

function readDragPayload(dataTransfer: DataTransfer): DraggedTabPayload | null {
  if (activeDraggedTab) {
    return activeDraggedTab;
  }
  const raw = dataTransfer.getData(TAB_DRAG_MIME);
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "paneId" in parsed &&
      "tabId" in parsed &&
      typeof parsed.paneId === "string" &&
      typeof parsed.tabId === "string"
    ) {
      return { paneId: parsed.paneId, tabId: parsed.tabId };
    }
  } catch {
    return null;
  }
  return null;
}

export function TabBar({
  paneId,
  tabs,
  activeTabId,
  isPaneFocused,
  isMultiPane,
  canGoBack,
  canGoForward,
  resolveMeta,
  onSelectTab,
  onCloseTab,
  onTogglePinTab,
  onMoveTab,
  onNavigateHistory,
  onSplitPane,
  onOpenTabContextMenu,
}: TabBarProps) {
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLDivElement | null>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint>(null);
  const [barDropActive, setBarDropActive] = useState(false);

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        return;
      }
      if (el.scrollWidth <= el.clientWidth) {
        return;
      }
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
        event.preventDefault();
        el.scrollLeft += event.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [isMultiPane, tabs.length]);

  useEffect(() => {
    const activeEl = activeTabRef.current;
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
  }, [activeTabId, tabs.length]);

  useEffect(() => {
    const onWindowClearDrag = () => {
      clearActiveDraggedTab();
      setDraggingTabId(null);
      setDropHint(null);
      setBarDropActive(false);
    };
    window.addEventListener("blur", onWindowClearDrag);
    return () => {
      window.removeEventListener("blur", onWindowClearDrag);
      if (activeDraggedTab?.paneId === paneId) {
        clearActiveDraggedTab();
      }
    };
  }, [paneId]);

  if (!isMultiPane && tabs.length === 0) {
    return null;
  }

  const mod = isMacOS() ? "Cmd" : "Ctrl";

  const handleBarDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isVaultnTabDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropHint(null);
    setBarDropActive(true);
  };

  const handleBarDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setBarDropActive(false);
      setDropHint(null);
    }
  };

  const handleBarDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const payload = readDragPayload(event.dataTransfer);
    setBarDropActive(false);
    setDropHint(null);
    setDraggingTabId(null);
    clearActiveDraggedTab();
    if (!payload) {
      return;
    }
    event.preventDefault();
    onMoveTab(payload.paneId, payload.tabId, paneId, tabs.length);
  };

  return (
    <div className={`tabbar${isPaneFocused ? " is-pane-focused" : ""}`}>
      <div className="tabbar-nav" role="group" aria-label="Pane navigation">
        <button
          type="button"
          className="icon-btn"
          disabled={!canGoBack}
          title={`Navigate Back (${mod}+Alt+Left)`}
          aria-label="Navigate Back"
          onClick={(e) => {
            e.stopPropagation();
            onNavigateHistory(-1);
          }}
        >
          <ArrowLeftIcon />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!canGoForward}
          title={`Navigate Forward (${mod}+Alt+Right)`}
          aria-label="Navigate Forward"
          onClick={(e) => {
            e.stopPropagation();
            onNavigateHistory(1);
          }}
        >
          <ArrowRightIcon />
        </button>
      </div>

      <div
        ref={tabsRef}
        className={`tabbar-tabs${barDropActive ? " is-drop-target" : ""}`}
        role="tablist"
        aria-label="Open Tabs"
        onDragOver={handleBarDragOver}
        onDragLeave={handleBarDragLeave}
        onDrop={handleBarDrop}
      >
        {tabs.length === 0 ? (
          <span className="tabbar-empty-label">Empty Pane</span>
        ) : (
          tabs.map((tab, tabIdx) => {
            const isActive = tab.id === activeTabId;
            const meta = resolveMeta(tab);
            const Icon = meta.icon ?? FileIcon;
            const isDropBefore =
              dropHint?.tabId === tab.id && dropHint.edge === "before";
            const isDropAfter =
              dropHint?.tabId === tab.id && dropHint.edge === "after";

            return (
              <div
                key={tab.id}
                ref={isActive ? activeTabRef : undefined}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                draggable
                className={`tab-item${isActive ? " is-active" : ""}${
                  tab.pinned ? " is-pinned" : ""
                }${draggingTabId === tab.id ? " is-dragging" : ""}${
                  isDropBefore ? " is-drop-before" : ""
                }${isDropAfter ? " is-drop-after" : ""}`}
                onClick={() => onSelectTab(tab.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenTabContextMenu(tab, e.clientX, e.clientY);
                }}
                onMouseDown={(e) => {
                  if (e.button === 1 && !tab.pinned) {
                    e.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                onDragStart={(e) => {
                  if (!dragGuard.tryAcquire("tab", TAB_DRAG_OWNER)) {
                    e.preventDefault();
                    return;
                  }
                  window.getSelection()?.removeAllRanges();
                  const payload: DraggedTabPayload = { paneId, tabId: tab.id };
                  activeDraggedTab = payload;
                  setDraggingTabId(tab.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData(TAB_DRAG_MIME, JSON.stringify(payload));
                }}
                onDragEnd={() => {
                  clearActiveDraggedTab();
                  setDraggingTabId(null);
                  setDropHint(null);
                  setBarDropActive(false);
                }}
                onDragOver={(e) => {
                  if (!isVaultnTabDrag(e.dataTransfer)) {
                    return;
                  }
                  const payload = activeDraggedTab;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  if (payload && payload.paneId === paneId && payload.tabId === tab.id) {
                    setDropHint(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const edge =
                    e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                  setBarDropActive(false);
                  setDropHint({ tabId: tab.id, edge });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const payload = readDragPayload(e.dataTransfer);
                  const currentEdge =
                    dropHint?.tabId === tab.id ? dropHint.edge : "before";
                  setDropHint(null);
                  setBarDropActive(false);
                  setDraggingTabId(null);
                  clearActiveDraggedTab();
                  if (!payload) {
                    return;
                  }
                  if (payload.paneId === paneId && payload.tabId === tab.id) {
                    return;
                  }
                  const fromIdx =
                    payload.paneId === paneId
                      ? tabs.findIndex((item) => item.id === payload.tabId)
                      : -1;
                  let insertAt = currentEdge === "after" ? tabIdx + 1 : tabIdx;
                  if (fromIdx !== -1 && fromIdx < insertAt) {
                    insertAt -= 1;
                  }
                  onMoveTab(payload.paneId, payload.tabId, paneId, insertAt);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectTab(tab.id);
                  }
                }}
                title={meta.tooltip}
              >
                <Icon />
                <span className="tab-title">{meta.title}</span>
                {meta.hasError && (
                  <span
                    className="tab-error-dot"
                    title="Save error"
                    aria-label="Save error"
                  />
                )}
                {tab.pinned ? (
                  <button
                    type="button"
                    className="tab-pin-btn"
                    title="Unpin Tab"
                    aria-label={`Unpin ${meta.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePinTab(tab.id);
                    }}
                  >
                    <PinIcon />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="tab-close-btn"
                    aria-label={`Close ${meta.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="tabbar-actions">
        <button
          type="button"
          className="icon-btn"
          title={`Split Right (${mod}+Alt+D)`}
          aria-label="Split Pane Right"
          onClick={(e) => {
            e.stopPropagation();
            onSplitPane("horizontal");
          }}
        >
          <SplitHorizontalIcon />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={`Split Down (${mod}+Shift+Alt+D)`}
          aria-label="Split Pane Down"
          onClick={(e) => {
            e.stopPropagation();
            onSplitPane("vertical");
          }}
        >
          <SplitVerticalIcon />
        </button>
      </div>
    </div>
  );
}
