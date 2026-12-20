import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { findFrontmatterBlock } from "./frontmatterWidget";

export interface InlineTagMatch {
  tag: string;
  raw: string;
  from: number;
  to: number;
}

const MAX_TAG_CHARS = 64;
const ATX_HEADING_RE = /^[ \t]{0,3}#{1,6}(?:[ \t]|$)/;
const LETTER_RE = /\p{L}/u;
const TAG_CHAR_RE = /^[\p{L}\p{N}_/-]$/u;

export function normalizeInlineTag(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#+/, "");
  if (
    !trimmed ||
    trimmed.length > MAX_TAG_CHARS ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    trimmed.includes("//")
  ) {
    return null;
  }
  if (!LETTER_RE.test(trimmed)) {
    return null;
  }
  for (const ch of trimmed) {
    if (!TAG_CHAR_RE.test(ch)) {
      return null;
    }
  }
  return trimmed.toLowerCase();
}

/**
 * Finds valid inline `#tag` tokens on a single Markdown line while skipping
 * ATX headings, inline code spans, URL fragments, and pure numbers (`#123`).
 */
export function findInlineTagsInLine(
  lineText: string,
  lineFrom: number,
): InlineTagMatch[] {
  if (!lineText.includes("#") || ATX_HEADING_RE.test(lineText)) {
    return [];
  }

  const matches: InlineTagMatch[] = [];
  const len = lineText.length;
  let i = 0;

  while (i < len) {
    // Skip inline code spans cleanly.
    if (lineText[i] === "`") {
      let ticks = 0;
      while (i + ticks < len && lineText[i + ticks] === "`") {
        ticks += 1;
      }
      i += ticks;
      let closed = false;
      while (i < len) {
        if (lineText[i] === "`") {
          let closeTicks = 0;
          while (i + closeTicks < len && lineText[i + closeTicks] === "`") {
            closeTicks += 1;
          }
          i += closeTicks;
          if (closeTicks === ticks) {
            closed = true;
            break;
          }
        } else {
          i += 1;
        }
      }
      if (!closed) {
        break;
      }
      continue;
    }

    if (lineText[i] === "#") {
      const precededByBoundary = i === 0 || /\s/.test(lineText[i - 1]);
      if (precededByBoundary) {
        const start = i + 1;
        let end = start;
        while (end < len && TAG_CHAR_RE.test(lineText[end])) {
          end += 1;
        }
        if (end > start) {
          const candidate = lineText.slice(start, end);
          const normalized = normalizeInlineTag(candidate);
          if (normalized) {
            matches.push({
              tag: normalized,
              raw: lineText.slice(i, end),
              from: lineFrom + i,
              to: lineFrom + end,
            });
          }
          i = end;
          continue;
        }
      }
    }

    i += 1;
  }

  return matches;
}

function isInsideSkippedSyntaxNode(state: EditorState, pos: number): boolean {
  const tree = syntaxTree(state);
  let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(
    pos,
    -1,
  );
  while (node) {
    if (
      node.name === "FencedCode" ||
      node.name === "InlineCode" ||
      node.name === "URL" ||
      node.name === "Autolink"
    ) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

function buildInlineTagDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const frontmatter = findFrontmatterBlock(state.doc);
  const frontmatterEnd = frontmatter ? frontmatter.endOffset : -1;
  const builder: Range<Decoration>[] = [];

  for (const { from, to } of view.visibleRanges) {
    const startLine = state.doc.lineAt(from).number;
    const endLine = state.doc.lineAt(to).number;

    for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
      const line = state.doc.line(lineNo);
      if (line.from <= frontmatterEnd) {
        continue;
      }
      if (!line.text.includes("#")) {
        continue;
      }
      if (isInsideSkippedSyntaxNode(state, line.from)) {
        continue;
      }

      const found = findInlineTagsInLine(line.text, line.from);
      for (const item of found) {
        if (isInsideSkippedSyntaxNode(state, item.from)) {
          continue;
        }
        builder.push(
          Decoration.mark({
            class: "cm-lp-link cm-lp-tag",
            attributes: {
              "data-tag-name": item.tag,
              title: `Browse notes tagged #${item.tag}`,
            },
          }).range(item.from, item.to),
        );
      }
    }
  }

  return Decoration.set(builder, true);
}

export function createInlineTagDecorationsExtension(): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildInlineTagDecorations(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildInlineTagDecorations(update.view);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );
}
