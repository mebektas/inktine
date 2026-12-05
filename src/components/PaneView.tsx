import type { ReactNode } from "react";
import type { LayoutLeaf, PaneTab, SplitDirection } from "../core/layoutTree";
import { TabBar, type TabDisplayMeta } from "./TabBar";

interface PaneViewProps {
  leaf: LayoutLeaf;
  isFocused: boolean;
  isMultiPane: boolean;
  resolveTabMeta: (tab: PaneTab) => TabDisplayMeta;
  renderTabContent: (tab: PaneTab | null, paneId: string) => ReactNode;
  onFocusPane: (paneId: string) => void;
  onSelectTab: (paneId: string, tabId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onSplitPane: (paneId: string, direction: SplitDirection) => void;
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
  onSplitPane,
}: PaneViewProps) {
  const activeTab =
    leaf.tabs.find((tab) => tab.id === leaf.activeTabId) ?? null;

  return (
    <section
      className={`pane-card${isFocused && isMultiPane ? " is-focused" : ""}`}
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
        tabs={leaf.tabs}
        activeTabId={leaf.activeTabId}
        isPaneFocused={isFocused}
        isMultiPane={isMultiPane}
        resolveMeta={resolveTabMeta}
        onSelectTab={(tabId) => onSelectTab(leaf.id, tabId)}
        onCloseTab={(tabId) => onCloseTab(leaf.id, tabId)}
        onSplitPane={(direction) => onSplitPane(leaf.id, direction)}
      />
      {renderTabContent(activeTab, leaf.id)}
    </section>
  );
}
