import type { ComponentType } from "react";
import type { ViewRef } from "../core/viewRegistry";
import { CloseIcon, FileIcon } from "./Icons";

export interface WorkspaceTab {
  id: string;
  view: ViewRef;
}

export interface TabDisplayMeta {
  title: string;
  tooltip: string;
  hasError: boolean;
  icon?: ComponentType<{ className?: string }>;
}

interface TabBarProps {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  resolveMeta: (tab: WorkspaceTab) => TabDisplayMeta;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export function TabBar({
  tabs,
  activeTabId,
  resolveMeta,
  onSelectTab,
  onCloseTab,
}: TabBarProps) {
  if (tabs.length === 0) {
    return null;
  }

  return (
    <div className="tabbar" role="tablist" aria-label="Open Tabs">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const meta = resolveMeta(tab);
        const Icon = meta.icon ?? FileIcon;

        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            tabIndex={0}
            className={`tab-item${isActive ? " is-active" : ""}`}
            onClick={() => onSelectTab(tab.id)}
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
              <span className="tab-error-dot" title="Save error" aria-label="Save error" />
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
      })}
    </div>
  );
}
