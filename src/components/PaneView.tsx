import { useState, type ReactNode } from "react";
import {
  canGoBackInPane,
  canGoForwardInPane,
  type LayoutLeaf,
  type PaneTab,
  type SplitDirection,
} from "../core/layoutTree";
import {
  TabBar,
  clearActiveDraggedTab,
  getActiveDraggedTab,
  isVaultnTabDrag,
  type TabDisplayMeta,
} from "./TabBar";

interface PaneViewProps {
  leaf: LayoutLeaf;
  isFocused: boolean;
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
}

export function PaneView({
  leaf,
  isFocused,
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
}: PaneViewProps) {
  const [paneDropActive, setPaneDropActive] = useState(false);
  const activeTab =
    leaf.tabs.find((tab) => tab.id === leaf.activeTabId) ?? null;

  const handleBodyDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isVaultnTabDrag(event.dataTransfer)) {
      return;
    }
    const dragged = getActiveDraggedTab();
    if (!dragged || dragged.paneId === leaf.id) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setPaneDropActive(true);
  };

  const handleBodyDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setPaneDropActive(false);
    }
  };

  const handleBodyDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const dragged = getActiveDraggedTab();
    setPaneDropActive(false);
    clearActiveDraggedTab();
    if (!dragged || dragged.paneId === leaf.id) {
      return;
    }
    event.preventDefault();
    onMoveTab(dragged.paneId, dragged.tabId, leaf.id, leaf.tabs.length);
  };

  return (
    <section
      className={`pane-card${isFocused && isMultiPane ? " is-focused" : ""}${
        paneDropActive ? " is-drop-target" : ""
      }`}
      aria-label={`Editor pane ${leaf.id}`}
      onMouseDown={() => {
        if (!isFocused) {
          onFocusPane(leaf.id);
        }
      }}
      onFocusCapture={() => {
        if (!isFocused) {
          onFocusPane(leaf.id);
        }
      }}
    >
      <TabBar
        paneId={leaf.id}
        tabs={leaf.tabs}
        activeTabId={leaf.activeTabId}
        isPaneFocused={isFocused}
        isMultiPane={isMultiPane}
        canGoBack={canGoBackInPane(leaf)}
        canGoForward={canGoForwardInPane(leaf)}
        resolveMeta={resolveTabMeta}
        onSelectTab={(tabId) => onSelectTab(leaf.id, tabId)}
        onCloseTab={(tabId) => onCloseTab(leaf.id, tabId)}
        onTogglePinTab={(tabId) => onTogglePinTab(leaf.id, tabId)}
        onMoveTab={onMoveTab}
        onNavigateHistory={(delta) => onNavigateHistory(leaf.id, delta)}
        onSplitPane={(direction) => onSplitPane(leaf.id, direction)}
        onOpenTabContextMenu={(tab, x, y) =>
          onOpenTabContextMenu(leaf.id, tab, x, y)
        }
      />
      <div
        className="pane-content-slot"
        onDragOver={handleBodyDragOver}
        onDragLeave={handleBodyDragLeave}
        onDrop={handleBodyDrop}
      >
        {renderTabContent(activeTab, leaf.id)}
      </div>
    </section>
  );
}
