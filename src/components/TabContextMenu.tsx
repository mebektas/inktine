import { useEffect, useLayoutEffect, useRef } from "react";
import type { PaneTab, SplitDirection } from "../core/layoutTree";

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

const VIEWPORT_MARGIN = 8;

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
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN);
    const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN);
    const clampedX = Math.min(Math.max(VIEWPORT_MARGIN, menu.x), maxX);
    const clampedY = Math.min(Math.max(VIEWPORT_MARGIN, menu.y), maxY);

    el.style.setProperty("--menu-x", `${Math.round(clampedX)}px`);
    el.style.setProperty("--menu-y", `${Math.round(clampedY)}px`);
  }, [menu]);

  useEffect(() => {
    if (!menu) {
      return;
    }
    const onMouseDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseMenu();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseMenu();
      }
    };
    const onBlur = () => onCloseMenu();

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu, onCloseMenu]);

  if (!menu) {
    return null;
  }

  const { paneId, tab } = menu;
  const isPinned = Boolean(tab.pinned);

  const runAction = (fn: () => void) => {
    onCloseMenu();
    fn();
  };

  return (
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      aria-label={`Tab actions for ${tab.title}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="context-menu-item"
        role="menuitem"
        onClick={() => runAction(() => onTogglePin(paneId, tab.id))}
      >
        {isPinned ? "Unpin Tab" : "Pin Tab"}
      </button>

      <div className="context-menu-separator" role="separator" />

      <button
        type="button"
        className="context-menu-item"
        role="menuitem"
        onClick={() => runAction(() => onSplitWithTab(paneId, tab, "horizontal"))}
      >
        Split Right
      </button>
      <button
        type="button"
        className="context-menu-item"
        role="menuitem"
        onClick={() => runAction(() => onSplitWithTab(paneId, tab, "vertical"))}
      >
        Split Down
      </button>

      <div className="context-menu-separator" role="separator" />

      <button
        type="button"
        className="context-menu-item"
        role="menuitem"
        disabled={isPinned}
        onClick={() => runAction(() => onCloseTab(paneId, tab.id))}
      >
        Close
      </button>
      <button
        type="button"
        className="context-menu-item"
        role="menuitem"
        disabled={!menu.hasOtherClosableTabs}
        onClick={() => runAction(() => onCloseOtherTabs(paneId, tab.id))}
      >
        Close Others
      </button>
      <button
        type="button"
        className="context-menu-item"
        role="menuitem"
        disabled={!menu.hasRightClosableTabs}
        onClick={() => runAction(() => onCloseTabsToRight(paneId, tab.id))}
      >
        Close Tabs to the Right
      </button>
      <button
        type="button"
        className="context-menu-item context-menu-item-danger"
        role="menuitem"
        disabled={!menu.hasAnyClosableTabs}
        onClick={() => runAction(() => onCloseAllTabs(paneId))}
      >
        Close All
      </button>
    </div>
  );
}
