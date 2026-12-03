import { describe, expect, it, vi } from "vitest";
import { createInlineNameHandlers } from "../../components/FileTree";
import type { WorkspaceTab } from "../../components/TabBar";
import {
  closeTabInWorkspace,
  pruneDeletedTabs,
  pruneExpandedFolders,
  remapExpandedFolders,
  remapMovedTabs,
  type TabWorkspaceState,
} from "../workspaceState";

function makeMarkdownTab(id: string, path: string): WorkspaceTab {
  return { id, view: { viewType: "markdown", resourceId: path } };
}

describe("workspaceState pure transitions", () => {
  const isFileBacked = (viewType: string) => viewType === "markdown";

  it("closes tabs and updates activeTabId purely without nested state updates", () => {
    const initial: TabWorkspaceState = {
      tabs: [
        makeMarkdownTab("t1", "a.md"),
        makeMarkdownTab("t2", "b.md"),
        makeMarkdownTab("t3", "c.md"),
      ],
      activeTabId: "t2",
    };

    const afterMiddle = closeTabInWorkspace(initial, "t2");
    expect(afterMiddle.tabs.map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(afterMiddle.activeTabId).toBe("t3");

    const afterLast = closeTabInWorkspace(afterMiddle, "t3");
    expect(afterLast.tabs.map((t) => t.id)).toEqual(["t1"]);
    expect(afterLast.activeTabId).toBe("t1");

    const afterAll = closeTabInWorkspace(afterLast, "t1");
    expect(afterAll.tabs).toEqual([]);
    expect(afterAll.activeTabId).toBeNull();
  });

  it("prunes deleted file/folder tabs and selects a valid fallback activeTabId", () => {
    const initial: TabWorkspaceState = {
      tabs: [
        makeMarkdownTab("t1", "docs/a.md"),
        makeMarkdownTab("t2", "docs/nested/b.md"),
        makeMarkdownTab("t3", "other.md"),
      ],
      activeTabId: "t2",
    };

    const next = pruneDeletedTabs(initial, "docs", isFileBacked);
    expect(next.tabs.map((t) => t.id)).toEqual(["t3"]);
    expect(next.activeTabId).toBe("t3");
  });

  it("remaps moved tabs and expandedFolders keys for files and folders", () => {
    const tabState: TabWorkspaceState = {
      tabs: [
        makeMarkdownTab("t1", "docs/a.md"),
        makeMarkdownTab("t2", "docs-other/b.md"),
      ],
      activeTabId: "t1",
    };

    const remappedTabs = remapMovedTabs(tabState, "docs", "archive", isFileBacked);
    expect(remappedTabs.tabs.map((t) => t.view.resourceId)).toEqual([
      "archive/a.md",
      "docs-other/b.md",
    ]);

    const expanded = {
      docs: true,
      "docs/sub": true,
      "docs-other": true,
    };
    expect(remapExpandedFolders(expanded, "docs", "archive")).toEqual({
      archive: true,
      "archive/sub": true,
      "docs-other": true,
    });
  });

  it("cleans deleted folder and descendant keys from expandedFolders", () => {
    const expanded = {
      docs: true,
      "docs/sub": true,
      "docs-other": true,
    };
    expect(pruneExpandedFolders(expanded, "docs")).toEqual({
      "docs-other": true,
    });

    // Returns the same object reference when nothing matches.
    expect(pruneExpandedFolders(expanded, "missing")).toBe(expanded);
  });
});

describe("InlineNameForm settledRef guard", () => {
  it("never submits on blur after Escape cancellation", () => {
    const settledRef = { current: false };
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const handlers = createInlineNameHandlers(settledRef, onSubmit, onCancel);

    handlers.cancel();
    handlers.blur("renamed.md", "original.md");

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("never double-submits on blur after Enter submission", () => {
    const settledRef = { current: false };
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const handlers = createInlineNameHandlers(settledRef, onSubmit, onCancel);

    handlers.submit("  renamed.md  ");
    handlers.blur("  renamed.md  ", "original.md");

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("renamed.md");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("submits once on blur when modified and cancels when unchanged", () => {
    const settled1 = { current: false };
    const onSubmit1 = vi.fn();
    const onCancel1 = vi.fn();
    const h1 = createInlineNameHandlers(settled1, onSubmit1, onCancel1);
    h1.blur("new-name.md", "old-name.md");
    h1.blur("new-name.md", "old-name.md");
    expect(onSubmit1).toHaveBeenCalledTimes(1);
    expect(onSubmit1).toHaveBeenCalledWith("new-name.md");
    expect(onCancel1).not.toHaveBeenCalled();

    const settled2 = { current: false };
    const onSubmit2 = vi.fn();
    const onCancel2 = vi.fn();
    const h2 = createInlineNameHandlers(settled2, onSubmit2, onCancel2);
    h2.blur("same.md", "same.md");
    expect(onCancel2).toHaveBeenCalledTimes(1);
    expect(onSubmit2).not.toHaveBeenCalled();
  });
});
