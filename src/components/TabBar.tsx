import type { AppTab } from "../types/vault";
import { CloseIcon, FileIcon, VaultIcon } from "./Icons";

interface TabBarProps {
  tabs: AppTab[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export function TabBar({
  tabs,
  activeTabId,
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
        const isDirty =
          tab.kind === "markdown" &&
          (tab.saveStatus === "dirty" || tab.saveStatus === "saving");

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
            title={tab.kind === "markdown" ? tab.relativePath : tab.title}
          >
            {tab.kind === "markdown" ? <FileIcon /> : <VaultIcon />}
            <span className="tab-title">{tab.title}</span>
            {isDirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
            <button
              type="button"
              className="tab-close-btn"
              aria-label={`Close ${tab.title}`}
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
