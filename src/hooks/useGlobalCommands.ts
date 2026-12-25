import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import {
  hasFocusedEditableNativeUndo,
  type CoreRuntime,
} from "../core/appRuntime";
import {
  findLeaf,
  findNextLeafId,
  resolveFocusedPaneId,
  type LayoutNode,
  type SplitDirection,
} from "../core/layoutTree";
import {
  applyInlineFormat,
  applyLinkFormat,
  insertCalloutTemplate,
  insertTableTemplate,
} from "../editor/formatting";
import { isMacOS } from "../lib/platform";
import type { KeybindingsMap } from "../types/vault";

export interface UseGlobalCommandsParams {
  core: CoreRuntime;
  layoutRootRef: MutableRefObject<LayoutNode>;
  focusedPaneIdRef: MutableRefObject<string>;
  userKeybindings: KeybindingsMap;
  setVaultBarOpen: Dispatch<SetStateAction<boolean>>;
  handleAdjustZoom: (action: "in" | "out" | "reset") => void;
  handleClosePane: (paneId: string) => void;
  handleCloseTab: (paneId: string, tabId: string) => void;
  handleEmergencyDisableSnippets: () => void;
  handleFocusPane: (paneId: string) => void;
  handleNavigateHistory: (paneId: string, delta: -1 | 1) => void;
  handleOpenSettings: () => void;
  handleOpenVault: () => void;
  handleOpenCreateVault: () => void;
  handleOpenGlobalGraph: () => void;
  handleOpenLocalGraphForActive: () => void;
  handleOpenFullTextSearch: () => void;
  handleSyncVaultNow: () => void;
  handleSplitPane: (paneId: string, direction: SplitDirection) => void;
  handleSwapSidebars: () => void;
  handleToggleRightPanel: () => void;
  handleToggleSidebar: () => void;
}

export function useGlobalCommands({
  core,
  layoutRootRef,
  focusedPaneIdRef,
  userKeybindings,
  setVaultBarOpen,
  handleAdjustZoom,
  handleClosePane,
  handleCloseTab,
  handleEmergencyDisableSnippets,
  handleFocusPane,
  handleNavigateHistory,
  handleOpenSettings,
  handleOpenVault,
  handleOpenCreateVault,
  handleOpenGlobalGraph,
  handleOpenLocalGraphForActive,
  handleOpenFullTextSearch,
  handleSyncVaultNow,
  handleSplitPane,
  handleSwapSidebars,
  handleToggleRightPanel,
  handleToggleSidebar,
}: UseGlobalCommandsParams) {
  const [commandsVersion, setCommandsVersion] = useState(0);

  useEffect(() => {
    const resolveEditableEditorView = () => {
      if (hasFocusedEditableNativeUndo()) {
        return null;
      }
      const targetId = resolveFocusedPaneId(
        layoutRootRef.current,
        focusedPaneIdRef.current,
      );
      const leaf = findLeaf(layoutRootRef.current, targetId);
      const active = leaf?.tabs.find((tab) => tab.id === leaf.activeTabId);
      const activePath =
        active && core.viewRegistry.isFileBacked(active.viewType)
          ? active.resourceId
          : null;
      const view = core.editorSessionStore.getActiveView(activePath);
      if (!view || view.state.readOnly) {
        return null;
      }
      return view;
    };

    const unsubs = [
      core.commandRegistry.register({
        id: "vaultbar.open",
        title: "Open Inkbar",
        category: "Navigation",
        defaultShortcut: "Alt+Enter",
        execute: () => setVaultBarOpen((prev) => !prev),
      }),
      core.commandRegistry.register({
        id: "edit.undo",
        title: "Undo",
        category: "Edit",
        defaultShortcut: "Mod+KeyZ",
        when: () =>
          !hasFocusedEditableNativeUndo() && core.undoManager.canUndo(),
        execute: () => core.undoManager.undo().then(() => undefined),
      }),
      core.commandRegistry.register({
        id: "edit.redo",
        title: "Redo",
        category: "Edit",
        defaultShortcut: "Mod+Shift+KeyZ",
        secondaryShortcuts: ["Mod+KeyY"],
        when: () =>
          !hasFocusedEditableNativeUndo() && core.undoManager.canRedo(),
        execute: () => core.undoManager.redo().then(() => undefined),
      }),
      core.commandRegistry.register({
        id: "editor.bold",
        title: "Toggle Bold",
        category: "Editor",
        defaultShortcut: "Mod+KeyB",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "bold");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.italic",
        title: "Toggle Italic",
        category: "Editor",
        defaultShortcut: "Mod+KeyI",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "italic");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.highlight",
        title: "Toggle Highlight",
        category: "Editor",
        defaultShortcut: "Mod+Shift+KeyH",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "highlight");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.inlineCode",
        title: "Toggle Inline Code",
        category: "Editor",
        defaultShortcut: "Mod+KeyE",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "code");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.link",
        title: "Insert Link",
        category: "Editor",
        defaultShortcut: "Mod+KeyK",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyLinkFormat(view);
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.insertTable",
        title: "Insert Table",
        category: "Editor",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            insertTableTemplate(view);
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.insertCallout",
        title: "Insert Callout",
        category: "Editor",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            insertCalloutTemplate(view);
          }
        },
      }),
      core.commandRegistry.register({
        id: "file.save",
        title: "Save Active Note",
        category: "File",
        defaultShortcut: "Mod+KeyS",
        execute: () => {
          const targetId = resolveFocusedPaneId(
            layoutRootRef.current,
            focusedPaneIdRef.current,
          );
          const leaf = findLeaf(layoutRootRef.current, targetId);
          const active = leaf?.tabs.find((tab) => tab.id === leaf.activeTabId);
          if (active && core.viewRegistry.isFileBacked(active.viewType)) {
            void core.documentStore.saveNow(active.resourceId);
          }
        },
      }),
      core.commandRegistry.register({
        id: "pane.splitHorizontal",
        title: "Split Pane Right",
        category: "View",
        defaultShortcut: "Mod+Alt+KeyD",
        execute: () => handleSplitPane(focusedPaneIdRef.current, "horizontal"),
      }),
      core.commandRegistry.register({
        id: "pane.splitVertical",
        title: "Split Pane Down",
        category: "View",
        defaultShortcut: "Mod+Shift+Alt+KeyD",
        execute: () => handleSplitPane(focusedPaneIdRef.current, "vertical"),
      }),
      core.commandRegistry.register({
        id: "pane.closeActiveTab",
        title: "Close Active Tab",
        category: "View",
        defaultShortcut: "Mod+KeyW",
        execute: () => {
          const targetId = resolveFocusedPaneId(
            layoutRootRef.current,
            focusedPaneIdRef.current,
          );
          const leaf = findLeaf(layoutRootRef.current, targetId);
          if (!leaf) {
            return;
          }
          if (leaf.activeTabId) {
            const active = leaf.tabs.find((tab) => tab.id === leaf.activeTabId);
            if (active && !active.pinned) {
              handleCloseTab(leaf.id, leaf.activeTabId);
            }
          } else if (layoutRootRef.current.kind === "split") {
            handleClosePane(leaf.id);
          }
        },
      }),
      core.commandRegistry.register({
        id: "pane.focusNext",
        title: "Focus Next Pane",
        category: "View",
        defaultShortcut: "Mod+Alt+KeyN",
        execute: () => {
          const nextId = findNextLeafId(
            layoutRootRef.current,
            focusedPaneIdRef.current,
          );
          handleFocusPane(nextId);
        },
      }),
      core.commandRegistry.register({
        id: "pane.navigateBack",
        title: "Navigate Back in Pane",
        category: "View",
        defaultShortcut: "Mod+Alt+ArrowLeft",
        execute: () => handleNavigateHistory(focusedPaneIdRef.current, -1),
      }),
      core.commandRegistry.register({
        id: "pane.navigateForward",
        title: "Navigate Forward in Pane",
        category: "View",
        defaultShortcut: "Mod+Alt+ArrowRight",
        execute: () => handleNavigateHistory(focusedPaneIdRef.current, 1),
      }),
      core.commandRegistry.register({
        id: "view.toggleSidebar",
        title: "Toggle Sidebar",
        category: "View",
        defaultShortcut: "Mod+Shift+KeyB",
        execute: handleToggleSidebar,
      }),
      core.commandRegistry.register({
        id: "view.toggleRightPanel",
        title: "Toggle Right Panel",
        category: "View",
        defaultShortcut: "Mod+Backslash",
        execute: handleToggleRightPanel,
      }),
      core.commandRegistry.register({
        id: "view.swapSidebars",
        title: "Swap Sidebars",
        category: "View",
        defaultShortcut: "Mod+Shift+Backslash",
        execute: handleSwapSidebars,
      }),
      core.commandRegistry.register({
        id: "view.zoomIn",
        title: "Zoom In",
        category: "View",
        defaultShortcut: "Mod+Plus",
        execute: () => handleAdjustZoom("in"),
      }),
      core.commandRegistry.register({
        id: "view.zoomOut",
        title: "Zoom Out",
        category: "View",
        defaultShortcut: "Mod+Minus",
        execute: () => handleAdjustZoom("out"),
      }),
      core.commandRegistry.register({
        id: "view.zoomReset",
        title: "Reset Zoom",
        category: "View",
        defaultShortcut: "Mod+Digit0",
        execute: () => handleAdjustZoom("reset"),
      }),
      core.commandRegistry.register({
        id: "search.inVault",
        title: "Search Note Contents",
        category: "Navigation",
        defaultShortcut: "Mod+Shift+KeyF",
        execute: handleOpenFullTextSearch,
      }),
      core.commandRegistry.register({
        id: "view.openGlobalGraph",
        title: "Open Graph View",
        category: "View",
        defaultShortcut: "Mod+Shift+KeyG",
        execute: handleOpenGlobalGraph,
      }),
      core.commandRegistry.register({
        id: "view.openLocalGraph",
        title: "Open Local Graph",
        category: "View",
        execute: handleOpenLocalGraphForActive,
      }),
      core.commandRegistry.register({
        id: "vault.create",
        title: "Create New Vault",
        category: "Vault",
        execute: handleOpenCreateVault,
      }),
      core.commandRegistry.register({
        id: "vault.open",
        title: "Open Vault Folder",
        category: "Vault",
        execute: handleOpenVault,
      }),
      core.commandRegistry.register({
        id: "inksync.syncNow",
        title: "Inksync: Sync Vault Now",
        category: "Vault",
        defaultShortcut: "Mod+Shift+KeyS",
        execute: handleSyncVaultNow,
      }),
      core.commandRegistry.register({
        id: "app.openSettings",
        title: "Open Settings",
        category: "App",
        defaultShortcut: "Mod+Comma",
        execute: handleOpenSettings,
      }),
      core.commandRegistry.register({
        id: "snippets.emergencyDisable",
        title: "Emergency Disable CSS Snippets",
        category: "Appearance",
        defaultShortcut: "Mod+Shift+Alt+KeyC",
        execute: handleEmergencyDisableSnippets,
      }),
    ];
    setCommandsVersion((v) => v + 1);

    const onKeyDown = (event: KeyboardEvent) => {
      core.commandRegistry.handleKeyDown(event);
    };
    const mac = isMacOS();
    const onWheel = (event: WheelEvent) => {
      const modPressed = mac ? event.metaKey : event.ctrlKey;
      if (!modPressed || event.altKey || event.deltaY === 0) {
        return;
      }
      event.preventDefault();
      handleAdjustZoom(event.deltaY < 0 ? "in" : "out");
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [
    core,
    focusedPaneIdRef,
    handleAdjustZoom,
    handleClosePane,
    handleCloseTab,
    handleEmergencyDisableSnippets,
    handleFocusPane,
    handleNavigateHistory,
    handleOpenFullTextSearch,
    handleOpenGlobalGraph,
    handleOpenLocalGraphForActive,
    handleOpenCreateVault,
    handleOpenSettings,
    handleOpenVault,
    handleSyncVaultNow,
    handleSplitPane,
    handleSwapSidebars,
    handleToggleRightPanel,
    handleToggleSidebar,
    layoutRootRef,
    setVaultBarOpen,
  ]);

  const registeredCommands = useMemo(() => {
    void commandsVersion;
    return core.commandRegistry.list();
  }, [commandsVersion, core.commandRegistry]);

  const shortcutConflicts = useMemo(() => {
    void commandsVersion;
    void userKeybindings;
    return core.commandRegistry.findConflicts();
  }, [commandsVersion, core.commandRegistry, userKeybindings]);

  return {
    registeredCommands,
    shortcutConflicts,
  };
}
