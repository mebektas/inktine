import type { PaneTab, SplitDirection } from "../core/layoutTree";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";

export interface TabContextMenuState {
  paneId: string;
  tab: PaneTab;
  x: number;
  y: number;
  hasOtherClosableTabs: boolean;
  hasRightClosableTabs: boolean;
  hasAnyClosableTabs: boolean;
}

interface TabContextMenuProps {
  menu: TabContextMenuState | null;
  onCloseMenu: () => void;
  onTogglePin: (paneId: string, tabId: string) => void;
  onSplitWithTab: (paneId: string, tab: PaneTab, direction: SplitDirection) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onCloseOtherTabs: (paneId: string, tabId: string) => void;
  onCloseTabsToRight: (paneId: string, tabId: string) => void;
  onCloseAllTabs: (paneId: string) => void;
}

export function TabContextMenu({
  menu,
  onCloseMenu,
  onTogglePin,
  onSplitWithTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onCloseAllTabs,
}: TabContextMenuProps) {
  if (!menu) {
    return null;
  }

  const { paneId, tab } = menu;
  const isPinned = Boolean(tab.pinned);

  const items: ContextMenuEntry[] = [
    {
      kind: "item",
      id: "pin",
      label: isPinned ? "Unpin Tab" : "Pin Tab",
      onSelect: () => onTogglePin(paneId, tab.id),
    },
    { kind: "separator", id: "sep-split" },
    {
      kind: "item",
      id: "split-right",
      label: "Split Right",
      onSelect: () => onSplitWithTab(paneId, tab, "horizontal"),
    },
    {
      kind: "item",
      id: "split-down",
      label: "Split Down",
      onSelect: () => onSplitWithTab(paneId, tab, "vertical"),
    },
    { kind: "separator", id: "sep-close" },
    {
      kind: "item",
      id: "close",
      label: "Close",
      disabled: isPinned,
      onSelect: () => onCloseTab(paneId, tab.id),
    },
    {
      kind: "item",
      id: "close-others",
      label: "Close Others",
      disabled: !menu.hasOtherClosableTabs,
      onSelect: () => onCloseOtherTabs(paneId, tab.id),
    },
    {
      kind: "item",
      id: "close-right",
      label: "Close Tabs to the Right",
      disabled: !menu.hasRightClosableTabs,
      onSelect: () => onCloseTabsToRight(paneId, tab.id),
    },
    {
      kind: "item",
      id: "close-all",
      label: "Close All",
      danger: true,
      disabled: !menu.hasAnyClosableTabs,
      onSelect: () => onCloseAllTabs(paneId),
    },
  ];

  return (
    <ContextMenu
      menu={{
        x: menu.x,
        y: menu.y,
        label: `Tab actions for ${tab.title}`,
        items,
      }}
      onClose={onCloseMenu}
    />
  );
}
