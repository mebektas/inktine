import { useEffect, useState } from "react";
import { modKeyLabel } from "../lib/platform";
import { baseNameFromRelativePath } from "../lib/relativePath";
import {
  closeWindow,
  isWindowMaximized,
  minimizeWindow,
  subscribeWindowMaximized,
  toggleMaximizeWindow,
} from "../lib/windowControls";
import type { VaultInfo } from "../types/vault";
import {
  CloseIcon,
  SidebarLeftIcon,
  SidebarRightIcon,
  SwapPanelsIcon,
  VaultIcon,
  WindowMaximizeIcon,
  WindowMinimizeIcon,
  WindowRestoreIcon,
} from "./Icons";

interface TitleBarProps {
  vault: VaultInfo | null;
  activeFilePath: string | null;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  swapSidebars: boolean;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSwapSidebars: () => void;
  onBeforeClose: () => Promise<void>;
}

export function TitleBar({
  vault,
  activeFilePath,
  sidebarOpen,
  rightPanelOpen,
  swapSidebars,
  onToggleSidebar,
  onToggleRightPanel,
  onSwapSidebars,
  onBeforeClose,
}: TitleBarProps) {
  const [maximized, setMaximized] = useState(false);
  const mod = modKeyLabel();

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;

    void isWindowMaximized().then((value) => {
      if (active) {
        setMaximized(value);
      }
    });

    void subscribeWindowMaximized((value) => {
      if (active) {
        setMaximized(value);
      }
    }).then((fn) => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const titleLabel = vault
    ? activeFilePath
      ? `${vault.name} / ${baseNameFromRelativePath(activeFilePath)}`
      : vault.name
    : "vaultn";

  const handleClose = () => {
    void (async () => {
      try {
        await onBeforeClose();
      } finally {
        await closeWindow().catch(() => {});
      }
    })();
  };

  const handleToggleMaximize = () => {
    void toggleMaximizeWindow()
      .then(() => isWindowMaximized())
      .then(setMaximized)
      .catch(() => {});
  };

  return (
    <header className="titlebar" role="banner">
      <div className="titlebar-section titlebar-left">
        <span className="titlebar-brand" data-tauri-drag-region>
          <VaultIcon className="titlebar-brand-icon" />
          <span className="titlebar-brand-name" data-tauri-drag-region>
            vaultn
          </span>
        </span>

        <div className="titlebar-layout-controls" role="group" aria-label="Layout controls">
          <button
            type="button"
            className={`titlebar-tool-btn${sidebarOpen ? " is-active" : ""}`}
            aria-pressed={sidebarOpen}
            aria-label="Toggle Explorer Sidebar"
            title={`Toggle Explorer (${mod}+B)`}
            onClick={onToggleSidebar}
          >
            <SidebarLeftIcon />
          </button>

          <button
            type="button"
            className={`titlebar-tool-btn${swapSidebars ? " is-active" : ""}`}
            aria-pressed={swapSidebars}
            aria-label="Swap Sidebars"
            title={`Swap Sidebars (${mod}+Shift+\\)`}
            onClick={onSwapSidebars}
          >
            <SwapPanelsIcon />
          </button>

          <button
            type="button"
            className={`titlebar-tool-btn${rightPanelOpen ? " is-active" : ""}`}
            aria-pressed={rightPanelOpen}
            aria-label="Toggle Inspector Panel"
            title={`Toggle Inspector (${mod}+\\)`}
            onClick={onToggleRightPanel}
          >
            <SidebarRightIcon />
          </button>
        </div>
      </div>

      <div
        className="titlebar-drag-center"
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        title={titleLabel}
      >
        <span className="titlebar-context-title" data-tauri-drag-region>
          {titleLabel}
        </span>
      </div>

      <div className="titlebar-section titlebar-window-controls" aria-label="Window controls">
        <button
          type="button"
          className="window-ctrl-btn"
          aria-label="Minimize window"
          title="Minimize"
          onClick={() => {
            void minimizeWindow().catch(() => {});
          }}
        >
          <WindowMinimizeIcon />
        </button>

        <button
          type="button"
          className="window-ctrl-btn"
          aria-label={maximized ? "Restore window" : "Maximize window"}
          title={maximized ? "Restore" : "Maximize"}
          onClick={handleToggleMaximize}
        >
          {maximized ? <WindowRestoreIcon /> : <WindowMaximizeIcon />}
        </button>

        <button
          type="button"
          className="window-ctrl-btn window-ctrl-close"
          aria-label="Close window"
          title="Close"
          onClick={handleClose}
        >
          <CloseIcon />
        </button>
      </div>
    </header>
  );
}
