import { describe, expect, it, vi } from "vitest";
import { createInlineNameHandlers } from "../../components/FileTree";
import {
  pruneExpandedFolders,
  remapExpandedFolders,
} from "../workspaceState";

describe("workspaceState expandedFolders transitions", () => {
  it("remaps expandedFolders keys for renamed folders and descendants", () => {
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
