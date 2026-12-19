import { syntaxTree } from "@codemirror/language";
import {
  Prec,
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type StateCommand,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  WidgetType,
} from "@codemirror/view";
import { isImageFile, isPdfFile } from "../core/mediaFiles";
import { baseNameFromRelativePath } from "../lib/relativePath";
import { findFrontmatterBlock } from "./frontmatterWidget";
import { classifyLinkTarget } from "./linkNavigation";
import type { EditorMode } from "./livePreview";

export interface ImageContextMenuRequest {
  relativePath: string;
  x: number;
  y: number;
  lineFrom: number;
  lineTo: number;
}

export interface InlineImagePreviewOptions {
  noteRelativePath: string;
  loadImage: (relativePath: string) => Promise<string>;
  peekImage?: (relativePath: string) => string | undefined;
  onOpenImage?: (relativePath: string) => void;
  onContextMenuImage?: (info: ImageContextMenuRequest) => void;
}

export interface ParsedLocalImage {
  from: number;
  to: number;
  lineNumber: number;
  lineFrom: number;
  lineTo: number;
  standalone: boolean;
  alt: string;
  relativePath: string;
}

export interface ParsedLocalPdf {
  from: number;
  to: number;
  lineNumber: number;
  lineFrom: number;
  lineTo: number;
  standalone: boolean;
  label: string;
  relativePath: string;
}

const IMAGE_PATTERN = /!\[([^\]]*)\]\(([^)\r\n]+)\)/g;
const STANDALONE_PDF_LINK_RE = /^\[([^\]]+)\]\(([^)\r\n]+)\)$/;

function extractLinkHref(rawInner: string): string | null {
  const trimmed = rawInner.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("<")) {
    const closeAngle = trimmed.indexOf(">");
    if (closeAngle > 1) {
      return trimmed.slice(1, closeAngle).trim() || null;
    }
    return null;
  }
  const spaceIdx = trimmed.search(/\s/);
  return spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
}

function collectCodeBlockRanges(state: EditorState): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (
        node.name === "FencedCode" ||
        node.name === "CodeBlock" ||
        node.name === "InlineCode"
      ) {
        ranges.push({ from: node.from, to: node.to });
        return false;
      }
      return undefined;
    },
  });
  return ranges;
}

function isRangeInside(
  from: number,
  to: number,
  ranges: ReadonlyArray<{ from: number; to: number }>,
): boolean {
  for (const r of ranges) {
    if (from >= r.from && to <= r.to) return true;
  }
  return false;
}

function selectionTouchesLine(
  state: EditorState,
  lineFrom: number,
  lineTo: number,
): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= lineTo && range.to >= lineFrom) {
      return true;
    }
  }
  return false;
}

function isStandaloneLocalMediaLine(
  lineText: string,
  noteRelativePath: string,
): boolean {
  const trimmed = lineText.trim();
  if (trimmed.startsWith("![")) {
    IMAGE_PATTERN.lastIndex = 0;
    const match = IMAGE_PATTERN.exec(trimmed);
    if (!match || match[0] !== trimmed) return false;
    const rawHref = extractLinkHref(match[2]);
    if (!rawHref) return false;
    const classified = classifyLinkTarget(rawHref, noteRelativePath);
    return Boolean(
      classified &&
        classified.kind === "relative" &&
        isImageFile(classified.relativePath),
    );
  }
  if (trimmed.startsWith("[")) {
    const match = STANDALONE_PDF_LINK_RE.exec(trimmed);
    if (!match) return false;
    const rawHref = extractLinkHref(match[2]);
    if (!rawHref) return false;
    const classified = classifyLinkTarget(rawHref, noteRelativePath);
    return Boolean(
      classified &&
        classified.kind === "relative" &&
        isPdfFile(classified.relativePath),
    );
  }
  return false;
}

/**
 * Deletes an entire standalone local image or PDF link line in a single Backspace
 * when the cursor is right after the media line (end of that line or start of the
 * next line), while preserving normal editing if the cursor is placed inside it.
 */
export function createImageBackspaceCommand(
  noteRelativePath: string,
): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    if (state.selection.ranges.length !== 1 || !state.selection.main.empty) {
      return false;
    }
    const pos = state.selection.main.head;
    const doc = state.doc;
    const fm = findFrontmatterBlock(doc);
    const minLine = fm ? fm.lineCount + 1 : 1;
    const line = doc.lineAt(pos);
    const codeRanges = collectCodeBlockRanges(state);

    // Case 1: Cursor at the very end of a standalone media line.
    if (
      line.number >= minLine &&
      pos === line.to &&
      line.to > line.from &&
      !isRangeInside(line.from, line.to, codeRanges) &&
      isStandaloneLocalMediaLine(line.text, noteRelativePath)
    ) {
      dispatch(
        state.update({
          changes: { from: line.from, to: line.to, insert: "" },
          selection: { anchor: line.from },
          scrollIntoView: true,
        }),
      );
      return true;
    }

    // Case 2: Cursor at the start of the line immediately after a standalone media line.
    if (pos === line.from && line.number > minLine) {
      const prevLine = doc.line(line.number - 1);
      if (
        prevLine.to > prevLine.from &&
        !isRangeInside(prevLine.from, prevLine.to, codeRanges) &&
        isStandaloneLocalMediaLine(prevLine.text, noteRelativePath)
      ) {
        dispatch(
          state.update({
            changes: { from: prevLine.from, to: line.from, insert: "" },
            selection: { anchor: prevLine.from },
            scrollIntoView: true,
          }),
        );
        return true;
      }
    }

    return false;
  };
}

export function createImageDeleteCommand(
  noteRelativePath: string,
): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    if (state.selection.ranges.length !== 1 || !state.selection.main.empty) {
      return false;
    }
    const pos = state.selection.main.head;
    const doc = state.doc;
    const fm = findFrontmatterBlock(doc);
    const minLine = fm ? fm.lineCount + 1 : 1;
    const line = doc.lineAt(pos);
    const codeRanges = collectCodeBlockRanges(state);

    if (
      line.number >= minLine &&
      pos === line.from &&
      line.to > line.from &&
      !isRangeInside(line.from, line.to, codeRanges) &&
      isStandaloneLocalMediaLine(line.text, noteRelativePath)
    ) {
      const deleteTo = line.number < doc.lines ? line.to + 1 : line.to;
      dispatch(
        state.update({
          changes: { from: line.from, to: deleteTo, insert: "" },
          selection: { anchor: line.from },
          scrollIntoView: true,
        }),
      );
      return true;
    }

    if (pos === line.to && line.number < doc.lines) {
      const nextLine = doc.line(line.number + 1);
      if (
        nextLine.number >= minLine &&
        nextLine.to > nextLine.from &&
        !isRangeInside(nextLine.from, nextLine.to, codeRanges) &&
        isStandaloneLocalMediaLine(nextLine.text, noteRelativePath)
      ) {
        dispatch(
          state.update({
            changes: { from: line.to, to: nextLine.to, insert: "" },
            selection: { anchor: line.to },
            scrollIntoView: true,
          }),
        );
        return true;
      }
    }

    return false;
  };
}

export function findLocalImagesInDoc(
  state: EditorState,
  noteRelativePath: string,
): ParsedLocalImage[] {
  const doc = state.doc;
  const fm = findFrontmatterBlock(doc);
  const startLine = fm ? fm.lineCount + 1 : 1;
  const codeRanges = collectCodeBlockRanges(state);
  const found: ParsedLocalImage[] = [];

  for (let lineNo = startLine; lineNo <= doc.lines; lineNo += 1) {
    const line = doc.line(lineNo);
    if (!line.text.includes("![")) continue;

    IMAGE_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IMAGE_PATTERN.exec(line.text)) !== null) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      if (isRangeInside(from, to, codeRanges)) continue;

      const rawHref = extractLinkHref(match[2]);
      if (!rawHref) continue;

      const classified = classifyLinkTarget(rawHref, noteRelativePath);
      if (!classified || classified.kind !== "relative") continue;
      if (!isImageFile(classified.relativePath)) continue;

      const standalone = line.text.trim() === match[0];
      found.push({
        from,
        to,
        lineNumber: lineNo,
        lineFrom: line.from,
        lineTo: line.to,
        standalone,
        alt: match[1].trim(),
        relativePath: classified.relativePath,
      });
    }
  }

  return found;
}

export function findLocalPdfsInDoc(
  state: EditorState,
  noteRelativePath: string,
): ParsedLocalPdf[] {
  const doc = state.doc;
  const fm = findFrontmatterBlock(doc);
  const startLine = fm ? fm.lineCount + 1 : 1;
  const codeRanges = collectCodeBlockRanges(state);
  const found: ParsedLocalPdf[] = [];

  for (let lineNo = startLine; lineNo <= doc.lines; lineNo += 1) {
    const line = doc.line(lineNo);
    const trimmed = line.text.trim();
    if (!trimmed.startsWith("[")) continue;

    const match = STANDALONE_PDF_LINK_RE.exec(trimmed);
    if (!match) continue;
    if (isRangeInside(line.from, line.to, codeRanges)) continue;

    const rawHref = extractLinkHref(match[2]);
    if (!rawHref) continue;

    const classified = classifyLinkTarget(rawHref, noteRelativePath);
    if (!classified || classified.kind !== "relative") continue;
    if (!isPdfFile(classified.relativePath)) continue;

    found.push({
      from: line.from,
      to: line.to,
      lineNumber: lineNo,
      lineFrom: line.from,
      lineTo: line.to,
      standalone: true,
      label: match[1].trim(),
      relativePath: classified.relativePath,
    });
  }

  return found;
}

function createPdfSvgIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  const docPath = document.createElementNS(ns, "path");
  docPath.setAttribute("d", "M3.8 2.4H9.4L12.4 5.4V13.6H3.8V2.4Z");
  docPath.setAttribute("stroke", "currentColor");
  docPath.setAttribute("stroke-width", "1.3");
  docPath.setAttribute("stroke-linejoin", "round");
  svg.appendChild(docPath);

  const foldPath = document.createElementNS(ns, "path");
  foldPath.setAttribute("d", "M9.4 2.4V5.4H12.4");
  foldPath.setAttribute("stroke", "currentColor");
  foldPath.setAttribute("stroke-width", "1.3");
  foldPath.setAttribute("stroke-linejoin", "round");
  svg.appendChild(foldPath);

  return svg;
}

class PdfAttachmentWidget extends WidgetType {
  constructor(
    private readonly relativePath: string,
    private readonly label: string,
    private readonly sourceLineFrom: number,
    private readonly interactive: boolean,
    private readonly options: InlineImagePreviewOptions,
  ) {
    super();
  }

  eq(other: PdfAttachmentWidget): boolean {
    return (
      other.relativePath === this.relativePath &&
      other.label === this.label &&
      other.interactive === this.interactive
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-pdf-wrap";

    const card = document.createElement("button");
    card.type = "button";
    card.className = "cm-lp-pdf-card";
    card.title = this.interactive
      ? `Click to open ${this.relativePath} in a new tab, Ctrl+Click to edit Markdown`
      : `Click to open ${this.relativePath} in a new tab`;

    const icon = document.createElement("span");
    icon.className = "cm-lp-pdf-icon";
    icon.appendChild(createPdfSvgIcon());
    card.appendChild(icon);

    const name = document.createElement("span");
    name.className = "cm-lp-pdf-name";
    name.textContent = this.label || baseNameFromRelativePath(this.relativePath);
    card.appendChild(name);

    const badge = document.createElement("span");
    badge.className = "cm-lp-pdf-badge";
    badge.textContent = "PDF";
    card.appendChild(badge);

    const getLiveLineRange = (): { lineFrom: number; lineTo: number } => {
      const rawPos = view.posAtDOM(wrap);
      const safePos = Math.max(
        0,
        Math.min(
          Number.isFinite(rawPos) ? rawPos : this.sourceLineFrom,
          view.state.doc.length,
        ),
      );
      const line = view.state.doc.lineAt(safePos);
      return { lineFrom: line.from, lineTo: line.to };
    };

    card.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.interactive && (e.ctrlKey || e.metaKey)) {
        const { lineFrom } = getLiveLineRange();
        view.dispatch({
          selection: { anchor: lineFrom },
          scrollIntoView: true,
        });
        view.focus();
        return;
      }
      this.options.onOpenImage?.(this.relativePath);
    });

    if (this.options.onContextMenuImage) {
      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const { lineFrom, lineTo } = getLiveLineRange();
        this.options.onContextMenuImage?.({
          relativePath: this.relativePath,
          x: e.clientX,
          y: e.clientY,
          lineFrom,
          lineTo,
        });
      });
    }

    wrap.appendChild(card);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class InlineImageWidget extends WidgetType {
  constructor(
    private readonly relativePath: string,
    private readonly alt: string,
    private readonly sourceLineFrom: number,
    private readonly interactive: boolean,
    private readonly options: InlineImagePreviewOptions,
  ) {
    super();
  }

  eq(other: InlineImageWidget): boolean {
    return (
      other.relativePath === this.relativePath &&
      other.alt === this.alt &&
      other.interactive === this.interactive
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const figure = document.createElement("figure");
    figure.className = this.interactive
      ? "cm-lp-image-card is-editable"
      : "cm-lp-image-card";

    const fallbackName = baseNameFromRelativePath(this.relativePath);
    const dotIdx = fallbackName.lastIndexOf(".");
    const fallbackStem = dotIdx > 0 ? fallbackName.slice(0, dotIdx) : fallbackName;
    const captionText =
      this.alt &&
      this.alt !== fallbackName &&
      this.alt !== fallbackStem &&
      !this.alt.startsWith("pasted-image-")
        ? this.alt
        : "";

    const getLiveLineRange = (): { lineFrom: number; lineTo: number } => {
      const rawPos = view.posAtDOM(figure);
      const safePos = Math.max(
        0,
        Math.min(
          Number.isFinite(rawPos) ? rawPos : this.sourceLineFrom,
          view.state.doc.length,
        ),
      );
      const line = view.state.doc.lineAt(safePos);
      return { lineFrom: line.from, lineTo: line.to };
    };

    const renderLoadedImage = (blobUrl: string) => {
      figure.replaceChildren();

      const imgWrap = document.createElement("div");
      imgWrap.className = "cm-lp-image-wrap";

      const img = document.createElement("img");
      img.className = "cm-lp-image-el";
      img.src = blobUrl;
      img.alt = this.alt || fallbackName;
      img.draggable = false;
      img.addEventListener("load", () => {
        view.requestMeasure();
      });
      img.addEventListener("error", () => {
        renderError("Image could not be displayed.");
      });
      imgWrap.appendChild(img);

      if (this.options.onOpenImage) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "cm-lp-image-open-btn";
        openBtn.textContent = "Open";
        openBtn.title = `Open ${this.relativePath} in a new tab`;
        openBtn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        openBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.options.onOpenImage?.(this.relativePath);
        });
        imgWrap.appendChild(openBtn);
      }

      figure.appendChild(imgWrap);

      if (captionText) {
        const caption = document.createElement("figcaption");
        caption.className = "cm-lp-image-caption";
        caption.textContent = captionText;
        figure.appendChild(caption);
      }
    };

    const renderError = (reason: string) => {
      figure.replaceChildren();
      const missing = document.createElement("div");
      missing.className = "cm-lp-image-missing";
      missing.textContent = `${this.relativePath} (${reason})`;
      figure.appendChild(missing);
    };

    if (this.options.onContextMenuImage) {
      figure.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const { lineFrom, lineTo } = getLiveLineRange();
        this.options.onContextMenuImage?.({
          relativePath: this.relativePath,
          x: e.clientX,
          y: e.clientY,
          lineFrom,
          lineTo,
        });
      });
    }

    if (this.interactive) {
      figure.title = "Click to edit Markdown, Ctrl+Click to open in a new tab";
      figure.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest(".cm-lp-image-open-btn")) return;

        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          this.options.onOpenImage?.(this.relativePath);
          return;
        }
        const { lineFrom } = getLiveLineRange();
        view.dispatch({
          selection: { anchor: lineFrom },
          scrollIntoView: true,
        });
        view.focus();
      });
    } else if (this.options.onOpenImage) {
      figure.addEventListener("click", (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest(".cm-lp-image-open-btn")) return;
        this.options.onOpenImage?.(this.relativePath);
      });
    }

    const cachedUrl = this.options.peekImage?.(this.relativePath);
    if (cachedUrl) {
      renderLoadedImage(cachedUrl);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "cm-lp-image-loading";
      placeholder.textContent = `Loading ${fallbackName}...`;
      figure.appendChild(placeholder);

      void this.options
        .loadImage(this.relativePath)
        .then((blobUrl) => {
          if (!figure.isConnected) return;
          renderLoadedImage(blobUrl);
        })
        .catch(() => {
          if (!figure.isConnected) return;
          renderError("image not found");
        });
    }

    return figure;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function buildImagePreviewDecorations(
  state: EditorState,
  mode: EditorMode,
  options: InlineImagePreviewOptions,
): DecorationSet {
  if (mode === "source") {
    return Decoration.none;
  }

  const images = findLocalImagesInDoc(state, options.noteRelativePath);
  const pdfs = findLocalPdfsInDoc(state, options.noteRelativePath);
  if (images.length === 0 && pdfs.length === 0) {
    return Decoration.none;
  }

  const decos: Range<Decoration>[] = [];
  const alwaysReplace = mode === "reading";

  for (const img of images) {
    const widget = new InlineImageWidget(
      img.relativePath,
      img.alt,
      img.lineFrom,
      mode === "live",
      options,
    );

    if (
      img.standalone &&
      (alwaysReplace || !selectionTouchesLine(state, img.lineFrom, img.lineTo))
    ) {
      decos.push(
        Decoration.replace({
          block: true,
          widget,
        }).range(img.lineFrom, img.lineTo),
      );
    } else {
      decos.push(
        Decoration.widget({
          block: true,
          side: 1,
          widget,
        }).range(img.lineTo),
      );
    }
  }

  for (const pdf of pdfs) {
    if (alwaysReplace || !selectionTouchesLine(state, pdf.lineFrom, pdf.lineTo)) {
      const widget = new PdfAttachmentWidget(
        pdf.relativePath,
        pdf.label,
        pdf.lineFrom,
        mode === "live",
        options,
      );
      decos.push(
        Decoration.replace({
          block: true,
          widget,
        }).range(pdf.lineFrom, pdf.lineTo),
      );
    }
  }

  return Decoration.set(decos, true);
}

export function createImagePreviewExtension(
  mode: EditorMode,
  options: InlineImagePreviewOptions,
): Extension {
  if (mode === "source") {
    return [];
  }

  const decoField = StateField.define<DecorationSet>({
    create(state) {
      return buildImagePreviewDecorations(state, mode, options);
    },
    update(value, tr) {
      const treeChanged = syntaxTree(tr.state) !== syntaxTree(tr.startState);
      if (
        tr.docChanged ||
        treeChanged ||
        (mode === "live" && tr.selection !== null)
      ) {
        return buildImagePreviewDecorations(tr.state, mode, options);
      }
      return value;
    },
    provide(field) {
      return EditorView.decorations.from(field);
    },
  });

  if (mode === "live") {
    return [
      decoField,
      Prec.high(
        keymap.of([
          {
            key: "Backspace",
            run: createImageBackspaceCommand(options.noteRelativePath),
          },
          {
            key: "Delete",
            run: createImageDeleteCommand(options.noteRelativePath),
          },
        ]),
      ),
    ];
  }

  return decoField;
}
