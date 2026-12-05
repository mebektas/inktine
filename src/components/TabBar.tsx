import { useEffect, useRef, type ComponentType } from "react";
import type { PaneTab, SplitDirection } from "../core/layoutTree";
import { isMacOS } from "../lib/platform";
import {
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

interface TabBarProps {
  tabs: readonly PaneTab[];
  activeTabId: string | null;
  isPaneFocused: boolean;
  isMultiPane: boolean;
  resolveMeta: (tab: PaneTab) => TabDisplayMeta;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onSplitPane: (direction: SplitDirection) => void;
}

export function TabBar({
  tabs,
  activeTabId,
  isPaneFocused,
  isMultiPane,
  resolveMeta,
  onSelectTab,
  onCloseTab,
  onSplitPane,
}: TabBarProps) {
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLDivElement | null>(null);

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

  if (!isMultiPane && tabs.length === 0) {
    return null;
  }

  const mod = isMacOS() ? "Cmd" : "Ctrl";

  return (
    <div className={`tabbar${isPaneFocused ? " is-pane-focused" : ""}`}>
      <div
        ref={tabsRef}
        className="tabbar-tabs"
        role="tablist"
        aria-label="Open Tabs"
      >
        {tabs.length === 0 ? (
          <span className="tabbar-empty-label">Empty Pane</span>
        ) : (
          tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const meta = resolveMeta(tab);
            const Icon = meta.icon ?? FileIcon;

            return (
              <div
                key={tab.id}
                ref={isActive ? activeTabRef : undefined}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                className={`tab-item${isActive ? " is-active" : ""}${
                  tab.pinned ? " is-pinned" : ""
                }`}
                onClick={() => onSelectTab(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1 && !tab.pinned) {
                    e.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectTab(tab.id);
                  }
                }}
                title={meta.tooltip}
              >
                {tab.pinned && (
                  <span className="tab-pin-indicator" title="Pinned">
                    <PinIcon />
                  </span>
                )}
                <Icon />
                <span className="tab-title">{meta.title}</span>
                {meta.hasError && (
                  <span
                    className="tab-error-dot"
                    title="Save error"
                    aria-label="Save error"
                  />
                )}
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
