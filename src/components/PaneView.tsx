import { useState, type ReactNode } from "react";
import {
  canGoBackInPane,
  canGoForwardInPane,
  type LayoutLeaf,
  type PaneTab,
  type SplitDirection,
} from "../core/layoutTree";
import { isMacOS } from "../lib/platform";
import {
  baseNameFromRelativePath,
  parentRelativePath,
} from "../lib/relativePath";
import { ArrowLeftIcon, ArrowRightIcon } from "./Icons";
import {
  TabBar,
  clearActiveDraggedTab,
  getActiveDraggedTab,
  isScriptionTabDrag,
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
  const canGoBack = canGoBackInPane(leaf);
  const canGoForward = canGoForwardInPane(leaf);
  const mod = isMacOS() ? "Cmd" : "Ctrl";
  const showSheetNav =
    activeTab !== null &&
    (activeTab.viewType === "markdown" ||
      activeTab.viewType === "image" ||
      activeTab.viewType === "pdf");
  const crumbParent =
    showSheetNav && activeTab ? parentRelativePath(activeTab.resourceId) : "";
  const crumbName =
    showSheetNav && activeTab
      ? baseNameFromRelativePath(activeTab.resourceId)
      : "";

  const handleBodyDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isScriptionTabDrag(event.dataTransfer)) {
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
        resolveMeta={resolveTabMeta}
        onSelectTab={(tabId) => onSelectTab(leaf.id, tabId)}
        onCloseTab={(tabId) => onCloseTab(leaf.id, tabId)}
        onTogglePinTab={(tabId) => onTogglePinTab(leaf.id, tabId)}
        onMoveTab={onMoveTab}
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
        {showSheetNav && (
          <div className="pane-sheet-header">
            <div className="pane-sheet-nav" role="group" aria-label="Pane navigation">
              <button
                type="button"
                className="icon-btn"
                disabled={!canGoBack}
                title={`Navigate Back (${mod}+Alt+Left)`}
                aria-label="Navigate Back"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigateHistory(leaf.id, -1);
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
                  onNavigateHistory(leaf.id, 1);
                }}
              >
                <ArrowRightIcon />
              </button>
            </div>
            <div className="pane-sheet-crumb" title={activeTab?.resourceId}>
              {crumbParent && (
                <>
                  <span className="pane-sheet-crumb-parent">{crumbParent}</span>
                  <span className="pane-sheet-crumb-sep">/</span>
                </>
              )}
              <span className="pane-sheet-crumb-name">{crumbName}</span>
            </div>
          </div>
        )}
        {renderTabContent(activeTab, leaf.id)}
      </div>
    </section>
  );
}
