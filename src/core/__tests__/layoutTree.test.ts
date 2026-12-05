import { describe, expect, it } from "vitest";
import {
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  closeAllTabs,
  closeOtherTabs,
  closePane,
  closeTabInPane,
  closeTabsToRight,
  createInitialLayout,
  findLeaf,
  findSplit,
  listLeaves,
  moveTab,
  openTabInPane,
  setSplitRatio,
  splitPane,
  syncTreeWithFileEvents,
  togglePinTab,
  type LayoutNode,
  type LayoutSplit,
  type PaneTab,
} from "../layoutTree";

function mdTab(id: string, path: string, pinned = false): PaneTab {
  const title = path.split("/").pop() ?? path;
  return {
    id,
    viewType: "markdown",
    resourceId: path,
    title,
    ...(pinned ? { pinned: true } : {}),
  };
}

describe("layoutTree (pure Binary Layout Tree)", () => {
  it("supports 3+ nested horizontal and vertical splits without mutating input", () => {
    const initial = createInitialLayout([mdTab("t1", "a.md")]);
    const step1 = splitPane(initial, "pane-1", "horizontal", mdTab("t2", "b.md"));
    const step2 = splitPane(step1, "pane-2", "vertical", mdTab("t3", "c.md"));
    const step3 = splitPane(step2, "pane-3", "horizontal", mdTab("t4", "d.md"));

    // Original root stays untouched (immutable).
    expect(initial.kind).toBe("leaf");
    expect(initial.tabs).toHaveLength(1);

    const leaves = listLeaves(step3);
    expect(leaves.map((l) => l.id)).toEqual(["pane-1", "pane-2", "pane-3", "pane-4"]);
    expect(leaves.map((l) => l.activeTabId)).toEqual(["t1", "t2", "t3", "t4"]);

    const rootSplit = step3 as LayoutSplit;
    expect(rootSplit.direction).toBe("horizontal");
    expect(rootSplit.second.kind).toBe("split");
    expect((rootSplit.second as LayoutSplit).direction).toBe("vertical");
  });

  it("promotes sibling upward when closing a leaf and preserves an empty last leaf", () => {
    let root = createInitialLayout([mdTab("t1", "a.md")]);
    let tree = splitPane(root, "pane-1", "horizontal", mdTab("t2", "b.md"));
    tree = splitPane(tree, "pane-2", "vertical", mdTab("t3", "c.md"));

    // Close pane-2 -> pane-3 is promoted to root.second.
    const afterClose2 = closePane(tree, "pane-2");
    expect(listLeaves(afterClose2).map((l) => l.id)).toEqual(["pane-1", "pane-3"]);
    expect(afterClose2.kind).toBe("split");
    expect((afterClose2 as LayoutSplit).second.kind).toBe("leaf");

    // Close pane-1 -> pane-3 becomes the root leaf.
    const afterClose1 = closePane(afterClose2, "pane-1");
    expect(afterClose1.kind).toBe("leaf");
    expect(afterClose1.id).toBe("pane-3");

    // Closing the last remaining leaf clears it instead of removing the root.
    const afterCloseLast = closePane(afterClose1, "pane-3");
    expect(afterCloseLast.kind).toBe("leaf");
    expect(afterCloseLast.id).toBe("pane-3");
    if (afterCloseLast.kind === "leaf") {
      expect(afterCloseLast.tabs).toEqual([]);
      expect(afterCloseLast.activeTabId).toBeNull();
    }
  });

  it("clamps split ratios strictly to [0.15, 0.85]", () => {
    const initial = createInitialLayout([mdTab("t1", "a.md")]);
    const tree = splitPane(initial, "pane-1", "horizontal", mdTab("t2", "b.md"));

    const tooSmall = setSplitRatio(tree, "split-1", 0.02);
    expect(findSplit(tooSmall, "split-1")?.ratio).toBe(MIN_SPLIT_RATIO);

    const tooLarge = setSplitRatio(tree, "split-1", 0.99);
    expect(findSplit(tooLarge, "split-1")?.ratio).toBe(MAX_SPLIT_RATIO);

    const valid = setSplitRatio(tree, "split-1", 0.62);
    expect(findSplit(valid, "split-1")?.ratio).toBe(0.62);

    const nonFinite = setSplitRatio(valid, "split-1", Number.NaN);
    expect(findSplit(nonFinite, "split-1")?.ratio).toBe(0.5);
  });

  it("enforces singleton settings tab across the entire tree and allows same note in different panes", () => {
    const initial = createInitialLayout([mdTab("t1", "a.md")]);
    let tree = splitPane(initial, "pane-1", "horizontal", mdTab("t2", "b.md"));

    // Same file opened in another pane is allowed (split editing).
    tree = openTabInPane(tree, "pane-2", mdTab("t3", "a.md"));
    expect(findLeaf(tree, "pane-2")?.tabs.map((t) => t.resourceId)).toEqual([
      "b.md",
      "a.md",
    ]);

    // Singleton `settings` opened in pane-1 cannot be duplicated in pane-2.
    const settingsTab: PaneTab = {
      id: "settings",
      viewType: "settings",
      resourceId: "settings",
      title: "Settings",
    };
    tree = openTabInPane(tree, "pane-1", settingsTab);
    tree = openTabInPane(tree, "pane-2", { ...settingsTab, id: "settings-2" });

    expect(findLeaf(tree, "pane-1")?.tabs.some((t) => t.viewType === "settings")).toBe(
      true,
    );
    expect(findLeaf(tree, "pane-2")?.tabs.some((t) => t.viewType === "settings")).toBe(
      false,
    );
    expect(findLeaf(tree, "pane-1")?.activeTabId).toBe("settings");
  });

  it("reorders tabs, moves tabs across panes, keeps pinned tabs grouped left, and collapses empty panes", () => {
    let tree = createInitialLayout([
      mdTab("p1", "pin.md", true),
      mdTab("t1", "one.md"),
      mdTab("t2", "two.md"),
    ]);

    // Attempting to drag an unpinned tab to index 0 still keeps pinned tab leftmost.
    tree = moveTab(tree, "pane-1", "t2", "pane-1", 0) as typeof tree;
    expect(tree.tabs.map((t) => t.id)).toEqual(["p1", "t2", "t1"]);

    // Split and move the only tab out of pane-2 into pane-1 -> pane-2 collapses.
    let split = splitPane(tree, "pane-1", "horizontal", mdTab("t3", "three.md"));
    split = moveTab(split, "pane-2", "t3", "pane-1", 1);
    expect(split.kind).toBe("leaf");
    expect(findLeaf(split, "pane-1")?.tabs.map((t) => t.id)).toEqual([
      "p1",
      "t3",
      "t2",
      "t1",
    ]);
    expect(findLeaf(split, "pane-1")?.activeTabId).toBe("t3");

    // Closing the last tab in a split pane automatically collapses that leaf.
    let split2 = splitPane(split, "pane-1", "vertical", mdTab("t4", "four.md"));
    split2 = closeTabInPane(split2, "pane-2", "t4");
    expect(split2.kind).toBe("leaf");
    expect(split2.id).toBe("pane-1");
  });

  it("protects pinned tabs across togglePinTab, closeOtherTabs, closeTabsToRight, and closeAllTabs", () => {
    let tree = createInitialLayout([
      mdTab("t1", "1.md"),
      mdTab("t2", "2.md"),
      mdTab("t3", "3.md"),
      mdTab("t4", "4.md"),
    ]);

    // Pin t3 -> moves to the left as pinned.
    tree = togglePinTab(tree, "pane-1", "t3") as typeof tree;
    expect(tree.tabs.map((t) => t.id)).toEqual(["t3", "t1", "t2", "t4"]);
    expect(tree.tabs[0].pinned).toBe(true);

    // Close tabs to right of t1 -> closes t2 and t4, keeps pinned t3 and t1.
    const afterRight = closeTabsToRight(tree, "pane-1", "t1");
    expect(findLeaf(afterRight, "pane-1")?.tabs.map((t) => t.id)).toEqual([
      "t3",
      "t1",
    ]);

    // Close other tabs keeping t2 -> keeps pinned t3 and t2.
    const afterOther = closeOtherTabs(tree, "pane-1", "t2");
    expect(findLeaf(afterOther, "pane-1")?.tabs.map((t) => t.id)).toEqual([
      "t3",
      "t2",
    ]);

    // Close all tabs -> pinned t3 survives.
    const afterAll = closeAllTabs(tree, "pane-1");
    expect(findLeaf(afterAll, "pane-1")?.tabs.map((t) => t.id)).toEqual(["t3"]);
  });

  it("synchronizes file:moved and file:deleted across all panes and collapses emptied panes", () => {
    const initial = createInitialLayout([
      mdTab("t1", "docs/guide.md"),
      mdTab("t2", "keep.md"),
    ]);
    let tree = splitPane(
      initial,
      "pane-1",
      "horizontal",
      mdTab("t3", "docs/sub/intro.md"),
    );

    tree = syncTreeWithFileEvents(tree, {
      type: "file:moved",
      fromPath: "docs",
      toPath: "manual",
    });

    expect(findLeaf(tree, "pane-1")?.tabs[0]).toMatchObject({
      resourceId: "manual/guide.md",
      title: "guide.md",
    });
    expect(findLeaf(tree, "pane-2")?.tabs[0]).toMatchObject({
      resourceId: "manual/sub/intro.md",
      title: "intro.md",
    });

    // Deleting `manual` removes t1 (pane-1 keeps keep.md) and empties pane-2 -> collapses pane-2.
    tree = syncTreeWithFileEvents(tree, {
      type: "file:deleted",
      relativePath: "manual",
    });
    expect(tree.kind).toBe("leaf");
    expect(findLeaf(tree, "pane-1")?.tabs.map((t) => t.resourceId)).toEqual([
      "keep.md",
    ]);
  });

  it("deduplicates same-resource tabs on cross-pane move and ignores unknown keepTabId in closeOtherTabs", () => {
    let tree: LayoutNode = createInitialLayout([
      mdTab("t1", "shared.md"),
      mdTab("t2", "other.md"),
    ]);
    tree = splitPane(tree, "pane-1", "horizontal", mdTab("t3", "shared.md"));

    // Moving shared.md from pane-2 into pane-1 activates existing t1 and collapses empty pane-2
    const merged = moveTab(tree, "pane-2", "t3", "pane-1");
    expect(merged.kind).toBe("leaf");
    expect(findLeaf(merged, "pane-1")?.tabs.map((t) => t.id)).toEqual([
      "t1",
      "t2",
    ]);
    expect(findLeaf(merged, "pane-1")?.activeTabId).toBe("t1");

    // Passing a non-existent tab id to closeOtherTabs must be a safe no-op
    const unchanged = closeOtherTabs(merged, "pane-1", "does-not-exist");
    expect(unchanged).toBe(merged);
  });
});
