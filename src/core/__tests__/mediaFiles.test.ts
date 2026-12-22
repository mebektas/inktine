import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildImagePreviewDecorations,
  createImageBackspaceCommand,
  createImageDeleteCommand,
  findLocalImagesInDoc,
  findLocalPdfsInDoc,
} from "../../editor/imageWidget";
import { EventBus, type ScriptionEvents } from "../eventBus";
import {
  buildClipboardAttachmentName,
  computeRelativeAttachmentHref,
  formatAttachmentMarkdown,
  formatByteSize,
  isImageFile,
  isPdfFile,
  isSupportedAttachmentFile,
  mimeTypeFromRelativePath,
  resolveFileViewType,
  VaultMediaCache,
} from "../mediaFiles";

function createMarkdownState(doc: string, anchor = 0): EditorState {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [markdown({ base: markdownLanguage })],
  });
}

describe("mediaFiles helpers", () => {
  it("routes file extensions to markdown, image, and pdf view types", () => {
    expect(resolveFileViewType("notes/todo.md")).toBe("markdown");
    expect(resolveFileViewType("README")).toBe("markdown");
    expect(resolveFileViewType("attachments/photo.PNG")).toBe("image");
    expect(resolveFileViewType("attachments/logo.svg")).toBe("image");
    expect(resolveFileViewType("attachments/anim.webp")).toBe("image");
    expect(resolveFileViewType("docs/report.PDF")).toBe("pdf");

    expect(isImageFile("a/b/c.avif")).toBe(true);
    expect(isImageFile("a/b/c.pdf")).toBe(false);
    expect(isPdfFile("a/b/c.pdf")).toBe(true);
    expect(isSupportedAttachmentFile("chart.png")).toBe(true);
    expect(isSupportedAttachmentFile("manual.pdf")).toBe(true);
    expect(isSupportedAttachmentFile("script.js")).toBe(false);
  });

  it("maps extensions to safe MIME types", () => {
    expect(mimeTypeFromRelativePath("a.png")).toBe("image/png");
    expect(mimeTypeFromRelativePath("a.jpg")).toBe("image/jpeg");
    expect(mimeTypeFromRelativePath("a.svg")).toBe("image/svg+xml");
    expect(mimeTypeFromRelativePath("a.pdf")).toBe("application/pdf");
    expect(mimeTypeFromRelativePath("a.unknown")).toBe("application/octet-stream");
  });

  it("generates timestamped names for generic clipboard pastes and preserves named files", () => {
    const fixedDate = new Date(2026, 4, 9, 14, 5, 7);
    expect(
      buildClipboardAttachmentName({ name: "image.png", type: "image/png" }, fixedDate),
    ).toBe("pasted-image-20260509-140507.png");
    expect(
      buildClipboardAttachmentName({ name: "", type: "application/pdf" }, fixedDate),
    ).toBe("pasted-document-20260509-140507.pdf");
    expect(
      buildClipboardAttachmentName({ name: "architecture.webp", type: "image/webp" }, fixedDate),
    ).toBe("architecture.webp");
    expect(
      buildClipboardAttachmentName({ name: "payload.exe", type: "application/octet-stream" }, fixedDate),
    ).toBeNull();
  });

  it("computes relative POSIX hrefs and formats Markdown embeds/links", () => {
    expect(computeRelativeAttachmentHref("index.md", "attachments/diagram.png")).toBe(
      "attachments/diagram.png",
    );
    expect(
      computeRelativeAttachmentHref("projects/app/spec.md", "attachments/my shot (1).png"),
    ).toBe("../../attachments/my%20shot%20%281%29.png");

    expect(formatAttachmentMarkdown("notes/daily.md", "attachments/chart.png")).toBe(
      "![](../attachments/chart.png)",
    );
    expect(
      formatAttachmentMarkdown("notes/daily.md", "attachments/chart.png", "Architecture"),
    ).toBe("![Architecture](../attachments/chart.png)");
    expect(formatAttachmentMarkdown("notes/daily.md", "attachments/guide.pdf")).toBe(
      "[guide.pdf](../attachments/guide.pdf)",
    );
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(2048)).toBe("2.0 KB");
    expect(formatByteSize(3 * 1024 * 1024)).toBe("3.00 MB");
  });
});

describe("VaultMediaCache", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let createdUrls: string[] = [];
  let revokedUrls: string[] = [];

  beforeEach(() => {
    createdUrls = [];
    revokedUrls = [];
    let seq = 0;
    URL.createObjectURL = vi.fn(() => {
      seq += 1;
      const url = `blob:scription-test-${seq}`;
      createdUrls.push(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("deduplicates concurrent loads, enforces LRU eviction, and invalidates on EventBus events", async () => {
    const readBinaryFile = vi.fn(async (relPath: string) => {
      return new TextEncoder().encode(`bytes:${relPath}`).buffer;
    });

    const cache = new VaultMediaCache({ readBinaryFile }, 4);
    const bus = new EventBus<ScriptionEvents>();
    const disconnect = cache.connect(bus);

    // Concurrent calls for the same path share one IPC read
    const [a1, a2] = await Promise.all([
      cache.getBlobEntry("attachments/a.png"),
      cache.getBlobEntry("attachments/a.png"),
    ]);
    expect(a1.blobUrl).toBe(a2.blobUrl);
    expect(readBinaryFile).toHaveBeenCalledTimes(1);

    // Fill cache to capacity (4) and overflow by 1 -> oldest (`a.png`) evicted & revoked
    await cache.getBlobEntry("attachments/b.png");
    await cache.getBlobEntry("attachments/c.png");
    await cache.getBlobEntry("attachments/d.png");
    await cache.getBlobEntry("attachments/e.png");
    expect(cache.size()).toBe(4);
    expect(revokedUrls).toContain(a1.blobUrl);

    // `file:deleted` invalidates matching entries and revokes their URLs
    const bUrl = cache.peek("attachments/b.png")?.blobUrl;
    expect(bUrl).toBeDefined();
    bus.emit("file:deleted", { relativePath: "attachments/b.png" });
    expect(cache.peek("attachments/b.png")).toBeUndefined();
    expect(revokedUrls).toContain(bUrl);

    // `file:moved` invalidates moved entries as well
    const cUrl = cache.peek("attachments/c.png")?.blobUrl;
    expect(cUrl).toBeDefined();
    bus.emit("file:moved", {
      fromPath: "attachments/c.png",
      toPath: "attachments/c-renamed.png",
    });
    expect(cache.peek("attachments/c.png")).toBeUndefined();
    expect(revokedUrls).toContain(cUrl);

    // `vault:closed` clears and revokes everything remaining
    bus.emit("vault:closed", {});
    expect(cache.size()).toBe(0);
    expect(revokedUrls.length).toBe(createdUrls.length);

    disconnect();
  });
});

describe("inline image preview decorations", () => {
  it("parses only local vault images outside code blocks and frontmatter", () => {
    const doc = [
      "---",
      "cover: ![ignored](attachments/fm.png)",
      "---",
      "",
      "![Architecture](../attachments/arch.png)",
      "Inline ![Logo](../attachments/logo.svg) text",
      "![Remote](https://example.com/pic.png)",
      "![Doc](../attachments/spec.pdf)",
      "```md",
      "![Code](../attachments/code.png)",
      "```",
    ].join("\n");

    const state = createMarkdownState(doc, 0);
    const found = findLocalImagesInDoc(state, "notes/design.md");
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({
      standalone: true,
      alt: "Architecture",
      relativePath: "attachments/arch.png",
    });
    expect(found[1]).toMatchObject({
      standalone: false,
      alt: "Logo",
      relativePath: "attachments/logo.svg",
    });
  });

  it("replaces standalone image lines in Live mode when cursor is away and switches to below-line preview on cursor", () => {
    const doc = "Intro\n![Shot](attachments/shot.png)\nOutro";
    const opts = {
      noteRelativePath: "index.md",
      loadImage: async () => "blob:test",
    };

    // Cursor on line 1 (away from line 2): standalone replace decoration
    const awayState = createMarkdownState(doc, 0);
    const awayDecos = buildImagePreviewDecorations(awayState, "live", opts);
    const awayRanges: Array<{ from: number; to: number }> = [];
    awayDecos.between(0, doc.length, (from, to) => {
      awayRanges.push({ from, to });
    });
    const line2 = awayState.doc.line(2);
    expect(awayRanges).toEqual([{ from: line2.from, to: line2.to }]);

    // Cursor inside line 2: widget placed at line2.to (below the raw Markdown line)
    const activeState = createMarkdownState(doc, line2.from + 4);
    const activeDecos = buildImagePreviewDecorations(activeState, "live", opts);
    const activeRanges: Array<{ from: number; to: number }> = [];
    activeDecos.between(0, doc.length, (from, to) => {
      activeRanges.push({ from, to });
    });
    expect(activeRanges).toEqual([{ from: line2.to, to: line2.to }]);

    // Source mode emits zero image widgets
    const sourceDecos = buildImagePreviewDecorations(awayState, "source", opts);
    expect(sourceDecos.size).toBe(0);
  });

  it("deletes standalone image lines with a single Backspace or Delete without breaking inline edits", () => {
    const backspace = createImageBackspaceCommand("notes/daily.md");
    const del = createImageDeleteCommand("notes/daily.md");

    // 1) Cursor at end of standalone image line -> single Backspace clears the whole line
    const doc1 = "Intro\n![](../attachments/shot.png)\nOutro";
    const s1 = createMarkdownState(doc1, "Intro\n![](../attachments/shot.png)".length);
    let next1 = s1;
    expect(backspace({ state: s1, dispatch: (tr) => { next1 = tr.state; } })).toBe(true);
    expect(next1.doc.toString()).toBe("Intro\n\nOutro");

    // 2) Cursor at start of line right after standalone image -> single Backspace removes image + newline
    const line3Start = s1.doc.line(3).from;
    const s2 = createMarkdownState(doc1, line3Start);
    let next2 = s2;
    expect(backspace({ state: s2, dispatch: (tr) => { next2 = tr.state; } })).toBe(true);
    expect(next2.doc.toString()).toBe("Intro\nOutro");

    // 3) Cursor inside the image Markdown -> returns false so user can edit normally
    const midPos = s1.doc.line(2).from + 4;
    const s3 = createMarkdownState(doc1, midPos);
    expect(backspace({ state: s3, dispatch: () => {} })).toBe(false);

    // 4) Cursor at start of standalone image line -> single Delete removes image line
    const s4 = createMarkdownState(doc1, s1.doc.line(2).from);
    let next4 = s4;
    expect(del({ state: s4, dispatch: (tr) => { next4 = tr.state; } })).toBe(true);
    expect(next4.doc.toString()).toBe("Intro\nOutro");

    // 5) Standalone local PDF link is detected and deleted with a single Backspace
    const pdfDoc = "Notes\n[spec.pdf](../attachments/spec.pdf)\nEnd";
    const pdfState = createMarkdownState(
      pdfDoc,
      "Notes\n[spec.pdf](../attachments/spec.pdf)".length,
    );
    expect(findLocalPdfsInDoc(pdfState, "notes/daily.md")).toHaveLength(1);
    let nextPdf = pdfState;
    expect(
      backspace({ state: pdfState, dispatch: (tr) => { nextPdf = tr.state; } }),
    ).toBe(true);
    expect(nextPdf.doc.toString()).toBe("Notes\n\nEnd");
  });
});
