import { describe, expect, it } from "vitest";
import {
  MIN_PANE_RATIO,
  canGoBackInPane,
  canGoForwardInPane,
  closeAllTabs,
  closeOtherTabs,
  closePane,
  closeTabInPane,
  closeTabsToRight,
  collectTreeFilePaths,
  createInitialLayout,
  findLeaf,
  findMaxTabSequence,
  findNextLeafId,
  findSplit,
  isResourceReferencedInTree,
  moveTab,
  navigatePaneHistory,
  openTabInPane,
  resizeSplitDivider,
  resolveFocusedPaneId,
  restoreLayout,
  selectTabInPane,
  serializeLayout,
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

function sum(values: readonly number[]): number {
  return values.reduce((acc, value) => acc + value, 0);
}

describe("layoutTree (N-ary Layout Tree)", () => {
  it("flattens repeated same-direction splits into a single N-ary split with equal sizes", () => {
    const initial = createInitialLayout([mdTab("t1", "a.md")]);
    const twoCols = splitPane(initial, "pane-1", "horizontal", mdTab("t2", "b.md"));
    const threeCols = splitPane(twoCols, "pane-2", "horizontal", mdTab("t3", "c.md"));

    // Input stays immutable.
    expect(initial.kind).toBe("leaf");
    expect(initial.tabs).toHaveLength(1);

    expect(threeCols.kind).toBe("split");
    const rootSplit = threeCols as LayoutSplit;
    expect(rootSplit.direction).toBe("horizontal");
    expect(rootSplit.children).toHaveLength(3);
    expect(rootSplit.children.every((child) => child.kind === "leaf")).toBe(true);
    expect(rootSplit.children.map((child) => child.id)).toEqual([
      "pane-1",
      "pane-2",
      "pane-3",
    ]);

    for (const size of rootSplit.sizes) {
      expect(size).toBeCloseTo(1 / 3, 6);
    }
    expect(sum(rootSplit.sizes)).toBeCloseTo(1, 6);
  });

  it("splits perpendicular direction only inside the target column without affecting siblings", () => {
    let tree: LayoutNode = createInitialLayout([mdTab("t1", "a.md")]);
    tree = splitPane(tree, "pane-1", "horizontal", mdTab("t2", "b.md"));
    tree = splitPane(tree, "pane-2", "horizontal", mdTab("t3", "c.md"));

    // Split rightmost column (pane-3) vertically.
    const withVerticalCol = splitPane(
      tree,
      "pane-3",
      "vertical",
      mdTab("t4", "d.md"),
    );

    expect(withVerticalCol.kind).toBe("split");
    const rootSplit = withVerticalCol as LayoutSplit;
    expect(rootSplit.direction).toBe("horizontal");
    expect(rootSplit.children).toHaveLength(3);
    // First two columns remain full-height leaves with unchanged 1/3 sizes.
    expect(rootSplit.children[0].kind).toBe("leaf");
    expect(rootSplit.children[1].kind).toBe("leaf");
    expect(rootSplit.sizes[0]).toBeCloseTo(1 / 3, 6);
    expect(rootSplit.sizes[1]).toBeCloseTo(1 / 3, 6);
    expect(rootSplit.sizes[2]).toBeCloseTo(1 / 3, 6);

    // Only the 3rd column is split top/bottom [0.5, 0.5].
    const thirdCol = rootSplit.children[2];
    expect(thirdCol.kind).toBe("split");
    if (thirdCol.kind === "split") {
      expect(thirdCol.direction).toBe("vertical");
      expect(thirdCol.children.map((c) => c.id)).toEqual(["pane-3", "pane-4"]);
      expect(thirdCol.sizes).toEqual([0.5, 0.5]);
    }
  });

  it("resizes only the two adjacent children around dividerIndex and enforces minimum safe ratio", () => {
    let tree: LayoutNode = createInitialLayout([mdTab("t1", "a.md")]);
    tree = splitPane(tree, "pane-1", "horizontal", mdTab("t2", "b.md"));
    tree = splitPane(tree, "pane-2", "horizontal", mdTab("t3", "c.md"));

    const splitId = (tree as LayoutSplit).id;
    const col3Before = (tree as LayoutSplit).sizes[2];

    // Drag divider 0 (between column 1 and column 2) by +0.10.
    const resized = resizeSplitDivider(tree, splitId, 0, 0.1);
    const splitAfter = findSplit(resized, splitId)!;
    expect(splitAfter.sizes[0]).toBeCloseTo(1 / 3 + 0.1, 6);
    expect(splitAfter.sizes[1]).toBeCloseTo(1 / 3 - 0.1, 6);
    expect(splitAfter.sizes[2]).toBe(col3Before);
    expect(sum(splitAfter.sizes)).toBeCloseTo(1, 6);

    // Extreme negative delta clamps column 1 to minRatio without crushing it to 0.
    const crushedLeft = resizeSplitDivider(resized, splitId, 0, -0.9);
    const leftSplit = findSplit(crushedLeft, splitId)!;
    const pairSum = splitAfter.sizes[0] + splitAfter.sizes[1];
    const expectedMin = Math.min(MIN_PANE_RATIO, pairSum * 0.25);
    expect(leftSplit.sizes[0]).toBeCloseTo(expectedMin, 6);
    expect(leftSplit.sizes[1]).toBeCloseTo(pairSum - expectedMin, 6);
    expect(leftSplit.sizes[2]).toBe(col3Before);
    expect(sum(leftSplit.sizes)).toBeCloseTo(1, 6);
  });

  it("re-normalizes on closePane, promotes sole remaining child, and flattens matching promoted splits", () => {
    let tree: LayoutNode = createInitialLayout([mdTab("t1", "a.md")]);
    tree = splitPane(tree, "pane-1", "horizontal", mdTab("t2", "b.md"));
    tree = splitPane(tree, "pane-2", "horizontal", mdTab("t3", "c.md"));
    tree = splitPane(tree, "pane-3", "vertical", mdTab("t4", "d.md"));

    // Closing bottom pane-4 promotes pane-3 back to a single leaf in the 3rd column.
    const afterCloseBottom = closePane(tree, "pane-4") as LayoutSplit;
    expect(afterCloseBottom.kind).toBe("split");
    expect(afterCloseBottom.children).toHaveLength(3);
    expect(afterCloseBottom.children[2].kind).toBe("leaf");
    expect(afterCloseBottom.children[2].id).toBe("pane-3");

    // Closing 1 of 3 columns leaves 2 columns whose sizes normalize to sum to 1.
    const afterCloseMiddle = closePane(afterCloseBottom, "pane-2") as LayoutSplit;
    expect(afterCloseMiddle.kind).toBe("split");
    expect(afterCloseMiddle.children.map((c) => c.id)).toEqual(["pane-1", "pane-3"]);
    expect(afterCloseMiddle.sizes[0]).toBeCloseTo(0.5, 6);
    expect(afterCloseMiddle.sizes[1]).toBeCloseTo(0.5, 6);
    expect(sum(afterCloseMiddle.sizes)).toBeCloseTo(1, 6);

    // Same-direction flattening when a promoted child matches its new parent's direction:
    // H(pane-1, V(pane-2, H(pane-3, pane-4))) -> close pane-2 -> H(pane-1, pane-3, pane-4)
    let nested: LayoutNode = createInitialLayout([mdTab("n1", "1.md")]);
    nested = splitPane(nested, "pane-1", "horizontal", mdTab("n2", "2.md"));
    nested = splitPane(nested, "pane-2", "vertical", mdTab("n3", "3.md"));
    nested = splitPane(nested, "pane-3", "horizontal", mdTab("n4", "4.md"));

    const flattened = closePane(nested, "pane-2") as LayoutSplit;
    expect(flattened.kind).toBe("split");
    expect(flattened.direction).toBe("horizontal");
    expect(flattened.children.map((c) => c.id)).toEqual([
      "pane-1",
      "pane-3",
      "pane-4",
    ]);
    // pane-1 kept 0.5, while promoted H(pane-3, pane-4) split the remaining 0.5 into [0.25, 0.25].
    expect(flattened.sizes[0]).toBeCloseTo(0.5, 6);
    expect(flattened.sizes[1]).toBeCloseTo(0.25, 6);
    expect(flattened.sizes[2]).toBeCloseTo(0.25, 6);
    expect(sum(flattened.sizes)).toBeCloseTo(1, 6);

    // Closing down to the final leaf clears its tabs while preserving the root leaf.
    const onlyOne = closePane(afterCloseMiddle, "pane-1");
    expect(onlyOne.kind).toBe("leaf");
    expect(onlyOne.id).toBe("pane-3");
    const cleared = closePane(onlyOne, "pane-3");
    expect(cleared.kind).toBe("leaf");
    if (cleared.kind === "leaf") {
      expect(cleared.tabs).toEqual([]);
      expect(cleared.activeTabId).toBeNull();
    }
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

  it("synchronizes file:moved and file:deleted across N-ary panes and collapses emptied panes", () => {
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
    tree = splitPane(tree, "pane-2", "horizontal", mdTab("t4", "docs/notes.md"));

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
    expect(findLeaf(tree, "pane-3")?.tabs[0]).toMatchObject({
      resourceId: "manual/notes.md",
      title: "notes.md",
    });

    // Deleting `manual` empties pane-2 and pane-3 -> collapses back to pane-1 keeping keep.md.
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

    const merged = moveTab(tree, "pane-2", "t3", "pane-1");
    expect(merged.kind).toBe("leaf");
    expect(findLeaf(merged, "pane-1")?.tabs.map((t) => t.id)).toEqual([
      "t1",
      "t2",
    ]);
    expect(findLeaf(merged, "pane-1")?.activeTabId).toBe("t1");

    const unchanged = closeOtherTabs(merged, "pane-1", "does-not-exist");
    expect(unchanged).toBe(merged);
  });

  it("resolves focused pane fallback, cycles next pane, and tracks multi-pane resource references", () => {
    let tree: LayoutNode = createInitialLayout([mdTab("t1", "shared.md")]);
    tree = splitPane(tree, "pane-1", "horizontal", mdTab("t2", "shared.md"));
    tree = splitPane(tree, "pane-2", "vertical", mdTab("t3", "unique.md"));

    expect(findNextLeafId(tree, "pane-1")).toBe("pane-2");
    expect(findNextLeafId(tree, "pane-2")).toBe("pane-3");
    expect(findNextLeafId(tree, "pane-3")).toBe("pane-1");

    const afterClosePane2 = closePane(tree, "pane-2");
    expect(resolveFocusedPaneId(afterClosePane2, "pane-2")).toBe("pane-1");
    expect(resolveFocusedPaneId(afterClosePane2, "pane-3")).toBe("pane-3");
    expect(isResourceReferencedInTree(afterClosePane2, "shared.md")).toBe(true);
    expect(isResourceReferencedInTree(afterClosePane2, "unique.md")).toBe(true);

    const afterClosePane3 = closePane(afterClosePane2, "pane-3");
    expect(isResourceReferencedInTree(afterClosePane3, "unique.md")).toBe(false);
    expect(isResourceReferencedInTree(afterClosePane3, "shared.md")).toBe(true);
  });

  it("replaces an unpinned welcome placeholder tab when opening a real tab in that pane", () => {
    const welcomeTab: PaneTab = {
      id: "welcome:1",
      viewType: "welcome",
      resourceId: "welcome",
      title: "New Tab",
    };
    const initial = createInitialLayout([welcomeTab]);
    const opened = openTabInPane(initial, "pane-1", mdTab("t1", "hello.md"));
    const leaf = findLeaf(opened, "pane-1");
    expect(leaf?.tabs.map((t) => t.id)).toEqual(["t1"]);
    expect(leaf?.activeTabId).toBe("t1");
    expect(leaf?.history).toEqual(["t1"]);
    expect(leaf?.historyIndex).toBe(0);
  });

  it("navigates pane history back and forward cleanly", () => {
    let tree: LayoutNode = createInitialLayout([mdTab("t1", "a.md")]);
    tree = openTabInPane(tree, "pane-1", mdTab("t2", "b.md"));
    tree = openTabInPane(tree, "pane-1", mdTab("t3", "c.md"));

    expect(canGoBackInPane(findLeaf(tree, "pane-1")!)).toBe(true);
    expect(canGoForwardInPane(findLeaf(tree, "pane-1")!)).toBe(false);

    tree = navigatePaneHistory(tree, "pane-1", -1);
    expect(findLeaf(tree, "pane-1")?.activeTabId).toBe("t2");
    expect(canGoForwardInPane(findLeaf(tree, "pane-1")!)).toBe(true);

    tree = navigatePaneHistory(tree, "pane-1", -1);
    expect(findLeaf(tree, "pane-1")?.activeTabId).toBe("t1");
    expect(canGoBackInPane(findLeaf(tree, "pane-1")!)).toBe(false);

    tree = navigatePaneHistory(tree, "pane-1", 1);
    expect(findLeaf(tree, "pane-1")?.activeTabId).toBe("t2");

    // Selecting a new tab truncates forward history.
    tree = selectTabInPane(tree, "pane-1", "t1");
    expect(canGoForwardInPane(findLeaf(tree, "pane-1")!)).toBe(false);
  });

  it("serializes and restores N-ary layout while pruning missing files and collapsing emptied panes", () => {
    let tree: LayoutNode = createInitialLayout([
      mdTab("t1", "keep.md", true),
      mdTab("t2", "deleted.md"),
    ]);
    tree = splitPane(tree, "pane-1", "horizontal", mdTab("t3", "gone.md"));
    tree = splitPane(tree, "pane-2", "horizontal", mdTab("t4", "notes/live.md"));

    const persisted = serializeLayout(tree, "pane-3");
    const existing = collectTreeFilePaths([
      { name: "keep.md", relativePath: "keep.md", kind: "file" },
      {
        name: "notes",
        relativePath: "notes",
        kind: "folder",
        children: [
          { name: "live.md", relativePath: "notes/live.md", kind: "file" },
        ],
      },
    ]);

    const restored = restoreLayout(persisted, existing);
    expect(restored.focusedPaneId).toBe("pane-3");
    expect(restored.root.kind).toBe("split");
    if (restored.root.kind === "split") {
      expect(restored.root.children.map((c) => c.id)).toEqual(["pane-1", "pane-3"]);
      expect(restored.root.sizes[0]).toBeCloseTo(0.5, 6);
      expect(restored.root.sizes[1]).toBeCloseTo(0.5, 6);
    }
    expect(findLeaf(restored.root, "pane-1")?.tabs.map((t) => t.resourceId)).toEqual([
      "keep.md",
    ]);
    expect(findLeaf(restored.root, "pane-1")?.tabs[0].pinned).toBe(true);
    expect(findLeaf(restored.root, "pane-3")?.tabs.map((t) => t.resourceId)).toEqual([
      "notes/live.md",
    ]);
  });

  it("replaces active unpinned tab in replace mode while preserving pinned and singleton tabs", () => {
    // From empty Welcome screen -> opens first tab normally (both replace and new-tab modes).
    const empty = createInitialLayout();
    const first = openTabInPane(empty, "pane-1", mdTab("t1", "a.md"), {
      mode: "replace",
    });
    expect(findLeaf(first, "pane-1")?.tabs.map((t) => t.resourceId)).toEqual([
      "a.md",
    ]);

    // Left-clicking another note replaces the active unpinned tab in place.
    const replaced = openTabInPane(first, "pane-1", mdTab("t2", "b.md"), {
      mode: "replace",
    });
    expect(findLeaf(replaced, "pane-1")?.tabs.map((t) => t.resourceId)).toEqual([
      "b.md",
    ]);
    expect(findLeaf(replaced, "pane-1")?.activeTabId).toBe("t2");

    // Middle-click (new-tab mode) adds a second tab alongside the active one.
    const withNewTab = openTabInPane(replaced, "pane-1", mdTab("t3", "c.md"), {
      mode: "new-tab",
    });
    expect(findLeaf(withNewTab, "pane-1")?.tabs.map((t) => t.resourceId)).toEqual([
      "b.md",
      "c.md",
    ]);

    // Pinning the active tab protects it from being overwritten in replace mode.
    const pinned = togglePinTab(withNewTab, "pane-1", "t3");
    const afterPinnedClick = openTabInPane(pinned, "pane-1", mdTab("t4", "d.md"), {
      mode: "replace",
    });
    expect(
      findLeaf(afterPinnedClick, "pane-1")?.tabs.map((t) => t.resourceId),
    ).toEqual(["c.md", "b.md", "d.md"]);

    // Singleton Settings tab is also never overwritten in replace mode.
    const withSettings = openTabInPane(afterPinnedClick, "pane-1", {
      id: "settings",
      viewType: "settings",
      resourceId: "settings",
      title: "Settings",
    });
    const afterSettingsClick = openTabInPane(
      withSettings,
      "pane-1",
      mdTab("t5", "e.md"),
      { mode: "replace" },
    );
    expect(
      findLeaf(afterSettingsClick, "pane-1")?.tabs.some(
        (t) => t.viewType === "settings",
      ),
    ).toBe(true);
    expect(findLeaf(afterSettingsClick, "pane-1")?.activeTabId).toBe("t5");
  });

  it("extracts max restored tab sequence and deduplicates colliding node IDs on restore", () => {
    const restored = restoreLayout(
      {
        version: 1,
        focusedPaneId: "pane-1",
        root: {
          kind: "split",
          id: "split-1",
          direction: "horizontal",
          sizes: [0.5, 0.5],
          children: [
            {
              kind: "leaf",
              id: "pane-1",
              tabs: [mdTab("md:a.md:12", "a.md")],
              activeTabId: "md:a.md:12",
            },
            {
              kind: "leaf",
              id: "pane-1",
              tabs: [mdTab("md:b.md:4", "b.md")],
              activeTabId: "md:b.md:4",
            },
          ],
        },
      },
      new Set(["a.md", "b.md"]),
    );

    expect(findMaxTabSequence(restored.root)).toBe(12);
    expect(restored.root.kind).toBe("split");
    if (restored.root.kind === "split") {
      expect(restored.root.children[0].id).not.toBe(restored.root.children[1].id);
    }
  });

  it("caps pane navigation history at 100 entries over long sessions", () => {
    let root: LayoutNode = createInitialLayout([
      mdTab("t1", "a.md"),
      mdTab("t2", "b.md"),
    ]);
    for (let i = 0; i < 150; i += 1) {
      root = selectTabInPane(root, "pane-1", i % 2 === 0 ? "t2" : "t1");
    }
    const leaf = findLeaf(root, "pane-1");
    expect(leaf?.history.length).toBe(100);
    expect(leaf?.historyIndex).toBe(99);
  });
});
