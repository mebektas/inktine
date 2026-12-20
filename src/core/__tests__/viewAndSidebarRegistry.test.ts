import { describe, expect, it } from "vitest";
import {
  registerBuiltinSidebarViews,
  registerBuiltinViews,
  type MainViewHost,
  type SidebarViewHost,
} from "../builtinViews";
import { SidebarRegistry } from "../sidebarRegistry";
import { ViewRegistry } from "../viewRegistry";

describe("ViewRegistry & SidebarRegistry", () => {
  it("registers, resolves, lists, and unregisters views", () => {
    const registry = new ViewRegistry<MainViewHost>();
    registerBuiltinViews(registry);

    const welcome = registry.getView("welcome");
    const markdown = registry.getView("markdown");
    const image = registry.getView("image");
    const pdf = registry.getView("pdf");
    const settings = registry.getView("settings");

    expect(welcome?.title("welcome")).toBe("Welcome");
    expect(markdown?.title("folder/note.md")).toBe("note.md");
    expect(image?.title("attachments/diagram.png")).toBe("diagram.png");
    expect(pdf?.title("docs/spec.pdf")).toBe("spec.pdf");
    expect(settings?.title("settings")).toBe("Settings");
    expect(registry.isFileBacked("markdown")).toBe(true);
    expect(registry.isFileBacked("image")).toBe(true);
    expect(registry.isFileBacked("pdf")).toBe(true);
    expect(registry.isFileBacked("local-graph")).toBe(true);
    expect(registry.isFileBacked("welcome")).toBe(false);
    expect(registry.isFileBacked("graph")).toBe(false);
    expect(registry.isFileBacked("settings")).toBe(false);
    expect(registry.listViews().map((v) => v.type)).toEqual([
      "welcome",
      "markdown",
      "image",
      "pdf",
      "graph",
      "local-graph",
      "settings",
    ]);

    const unregister = registry.registerView({
      type: "canvas",
      title: (id) => `Canvas: ${id}`,
      allowMultiple: true,
      render: () => null,
    });
    expect(registry.allowsMultiple("canvas")).toBe(true);
    expect(() =>
      registry.registerView({
        type: "canvas",
        title: () => "Dup",
        render: () => null,
      }),
    ).toThrow(/already registered/);

    unregister();
    expect(registry.getView("canvas")).toBeUndefined();
  });

  it("resolves sidebar views per slot in deterministic order", () => {
    const registry = new SidebarRegistry<SidebarViewHost>();
    registerBuiltinSidebarViews(registry);

    registry.registerSidebarView({
      id: "outline",
      title: "Outline",
      slot: "right",
      order: -1,
      render: () => null,
    });

    expect(registry.getSidebarViewsForSlot("left").map((v) => v.id)).toEqual([
      "explorer",
      "bookmarks",
    ]);
    expect(registry.getSidebarViewsForSlot("right").map((v) => v.id)).toEqual([
      "outline",
      "inspector",
    ]);
    expect(registry.getSidebarView("explorer")?.title).toBe("Explorer");
    expect(registry.getSidebarView("bookmarks")?.title).toBe("Bookmarks");
  });
});
