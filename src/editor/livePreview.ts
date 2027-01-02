import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { CodeBlockCopyWidget } from "./codeBlockWidget";
import {
  createFrontmatterPreviewExtension,
  findFrontmatterBlock,
} from "./frontmatterWidget";
import {
  createImagePreviewExtension,
  type InlineImagePreviewOptions,
} from "./imageWidget";
import { BARE_URL_RE, trimBareUrlMatch } from "./linkNavigation";
import {
  createTablePreviewExtension,
  isTableInRawMode,
} from "./tableWidget";

export type EditorMode = "live" | "source" | "reading";

type CalloutKind = "note" | "tip" | "important" | "warning" | "danger";

interface ParsedCalloutHeader {
  kind: CalloutKind;
  defaultLabel: string;
  markerEnd: number;
  hasCustomTitle: boolean;
}

const CALLOUT_HEADER_RE = /^>\s*\[!([a-zA-Z]+)\]([ \t]*)(.*)$/;
const QUOTE_PREFIX_RE = /^[ \t]*>/;
const FRONTMATTER_KEY_RE = /^([A-Za-z0-9_-]+)(?=[ \t]*:)/;

const CALLOUT_KIND_MAP: Record<string, CalloutKind> = {
  note: "note",
  info: "note",
  todo: "note",
  tip: "tip",
  hint: "tip",
  success: "tip",
  important: "important",
  abstract: "important",
  summary: "important",
  warning: "warning",
  caution: "warning",
  attention: "warning",
  danger: "danger",
  error: "danger",
  bug: "danger",
  failure: "danger",
};

export function parseCalloutHeader(lineText: string): ParsedCalloutHeader | null {
  const match = CALLOUT_HEADER_RE.exec(lineText);
  if (!match) {
    return null;
  }
  const rawType = match[1];
  const lower = rawType.toLowerCase();
  const kind = CALLOUT_KIND_MAP[lower] ?? "note";
  const defaultLabel = lower.charAt(0).toUpperCase() + lower.slice(1);
  const trailingSpace = match[2] ?? "";
  const rest = (match[3] ?? "").trim();
  const hasCustomTitle = rest.length > 0;
  // Cover `> [!TYPE]` and, if followed by a custom title, the separating space too.
  const markerTextEnd = lineText.indexOf("]") + 1;
  const markerEnd = hasCustomTitle
    ? markerTextEnd + trailingSpace.length
    : lineText.length;

  return {
    kind,
    defaultLabel,
    markerEnd,
    hasCustomTitle,
  };
}

const CALLOUT_ICON_PATHS: Record<CalloutKind, string[]> = {
  note: [
    "M8 2.2A5.8 5.8 0 1 0 8 13.8A5.8 5.8 0 1 0 8 2.2Z",
    "M8 7.2V11",
    "M8 5.1V5.3",
  ],
  tip: [
    "M5.7 10.6C4.7 9.8 4.2 8.7 4.2 7.4A3.8 3.8 0 1 1 11.8 7.4C11.8 8.7 11.3 9.8 10.3 10.6L9.9 11.8H6.1L5.7 10.6Z",
    "M6.5 13.5H9.5",
  ],
  important: [
    "M8 2.3L13.5 8L8 13.7L2.5 8L8 2.3Z",
    "M8 5.3V8.6",
    "M8 10.6V10.8",
  ],
  warning: [
    "M8 2.4L13.8 12.8H2.2L8 2.4Z",
    "M8 6.2V9.3",
    "M8 11.1V11.3",
  ],
  danger: [
    "M5.5 2.3H10.5L13.7 5.5V10.5L10.5 13.7H5.5L2.3 10.5V5.5L5.5 2.3Z",
    "M6 6L10 10M10 6L6 10",
  ],
};

function createCalloutSvgIcon(kind: CalloutKind): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "cm-lp-callout-icon");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  for (const d of CALLOUT_ICON_PATHS[kind]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
  }
  return svg;
}

class CalloutBadgeWidget extends WidgetType {
  constructor(
    private readonly kind: CalloutKind,
    private readonly label: string | null,
  ) {
    super();
  }

  eq(other: CalloutBadgeWidget): boolean {
    return other.kind === this.kind && other.label === this.label;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = `cm-lp-callout-badge cm-lp-callout-badge-${this.kind}`;
    span.appendChild(createCalloutSvgIcon(this.kind));
    if (this.label !== null) {
      const text = document.createElement("span");
      text.textContent = this.label;
      span.appendChild(text);
    }
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

const hiddenMark = Decoration.replace({});
const inlineCodeMark = Decoration.mark({ class: "cm-lp-inline-code" });
const highlightMark = Decoration.mark({ class: "cm-lp-highlight" });
const commentMark = Decoration.mark({ class: "cm-lp-comment" });
const inlineMathMark = Decoration.mark({ class: "cm-lp-math" });
const linkMark = Decoration.mark({ class: "cm-lp-link" });
const linkTitleMark = Decoration.mark({ class: "cm-lp-link-title" });
const quoteLineDeco = Decoration.line({ class: "cm-lp-quote-line" });
const tableSourceLineDeco = Decoration.line({
  class: "cm-lp-table-source-line",
});
const tableSourceHeaderDeco = Decoration.line({
  class: "cm-lp-table-source-line cm-lp-table-source-header",
});
const codeBlockLineDeco = Decoration.line({ class: "cm-lp-codeblock-line" });
const codeBlockSingleLineDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-first cm-lp-codeblock-last",
});
const codeBlockFirstLineDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-first",
});
const codeBlockLastLineDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-last",
});
const codeBlockFirstFenceCleanDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-first cm-lp-codeblock-fence-clean",
});
const codeBlockLastFenceCleanDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-last cm-lp-codeblock-fence-clean",
});
const codeBlockFenceMark = Decoration.mark({
  class: "cm-lp-codeblock-fence-text",
});
const codeBlockLangMark = Decoration.mark({
  class: "cm-lp-codeblock-lang-text",
});
const hrLineDeco = Decoration.line({ class: "cm-lp-hr-line" });
const frontmatterLineDeco = Decoration.line({
  class: "cm-lp-frontmatter-line",
});
const frontmatterFenceDeco = Decoration.line({
  class: "cm-lp-frontmatter-line cm-lp-frontmatter-fence",
});
const frontmatterKeyMark = Decoration.mark({ class: "cm-lp-frontmatter-key" });
const footnoteRefMark = Decoration.mark({ class: "cm-lp-footnote-ref" });
const footnoteRawMark = Decoration.mark({ class: "cm-lp-footnote-raw" });
const footnoteDefMark = Decoration.mark({ class: "cm-lp-footnote-def" });

function calloutLineDeco(
  kind: CalloutKind,
  isFirst: boolean,
  isLast: boolean,
): Decoration {
  const classes = ["cm-lp-callout-line", `cm-lp-callout-${kind}`];
  if (isFirst) {
    classes.push("cm-lp-callout-first", "cm-lp-callout-header");
  }
  if (isLast) {
    classes.push("cm-lp-callout-last");
  }
  return Decoration.line({ class: classes.join(" ") });
}

const TASK_MARKER_RE = /\[[ xX]\]/;

class TaskCheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly markerPos: number,
    private readonly interactive: boolean,
  ) {
    super();
  }

  eq(other: TaskCheckboxWidget): boolean {
    return (
      other.checked === this.checked &&
      other.markerPos === this.markerPos &&
      other.interactive === this.interactive
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-lp-task-checkbox";
    input.setAttribute(
      "aria-label",
      this.checked ? "Completed task" : "Open task",
    );
    if (!this.interactive) {
      input.disabled = true;
      return input;
    }
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    input.addEventListener("change", () => {
      let targetFrom = this.markerPos;
      const direct = view.state.sliceDoc(targetFrom, targetFrom + 3);
      if (!TASK_MARKER_RE.test(direct)) {
        const domPos = view.posAtDOM(input);
        const line = view.state.doc.lineAt(domPos);
        const match = TASK_MARKER_RE.exec(line.text);
        if (!match) {
          return;
        }
        targetFrom = line.from + match.index;
      }
      const current = view.state.sliceDoc(targetFrom, targetFrom + 3);
      const replacement = current === "[ ]" ? "[x]" : "[ ]";
      view.dispatch({
        changes: {
          from: targetFrom,
          to: targetFrom + 3,
          insert: replacement,
        },
        userEvent: "input.toggleTask",
      });
    });
    return input;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class HorizontalRuleWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const hr = document.createElement("span");
    hr.className = "cm-lp-hr-bar";
    return hr;
  }
}

function selectionTouchesRange(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

const HIGHLIGHT_PATTERN = /==([^=\n]+)==/g;
const COMMENT_PATTERN = /%%([^%\n]+)%%/g;
const INLINE_MATH_PATTERN = /(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g;
const FOOTNOTE_DEF_PATTERN = /^(\[\^)([^\s\]]+)(\]:)/;
const FOOTNOTE_REF_PATTERN = /\[\^([^\s\]]+)\](?!:)/g;

function buildMarkdownDecorations(
  view: EditorView,
  mode: EditorMode,
): DecorationSet {
  return buildMarkdownDecorationsFromState(view.state, view.visibleRanges, mode);
}

export function buildMarkdownDecorationsFromState(
  state: EditorState,
  visibleRanges: readonly { from: number; to: number }[],
  mode: EditorMode,
): DecorationSet {
  const doc = state.doc;
  const decos: Range<Decoration>[] = [];
  const hideSyntax = mode === "live" || mode === "reading";
  const alwaysHide = mode === "reading";
  const frontmatterBlock = findFrontmatterBlock(doc);
  const frontmatterLineCount = frontmatterBlock?.lineCount ?? 0;
  const frontmatterEndOffset = frontmatterBlock?.endOffset ?? 0;
  const codeRanges: { from: number; to: number }[] = [];
  const linkRanges: { from: number; to: number }[] = [];
  const seenFrontmatterLines = new Set<number>();
  const seenCodeLines = new Set<number>();
  const seenQuoteLines = new Set<number>();
  const seenTableLines = new Set<number>();
  const calloutHeaderLines = new Set<number>();
  const seenHighlightLines = new Set<number>();

  for (const { from, to } of visibleRanges) {
    const visibleStartLine = doc.lineAt(from).number;
    const visibleEndLine = doc.lineAt(to).number;

    if (frontmatterLineCount > 0 && visibleStartLine <= frontmatterLineCount) {
      const fmFrom = visibleStartLine;
      const fmTo = Math.min(visibleEndLine, frontmatterLineCount);
      for (let lineNo = fmFrom; lineNo <= fmTo; lineNo++) {
        if (seenFrontmatterLines.has(lineNo)) {
          continue;
        }
        seenFrontmatterLines.add(lineNo);
        const line = doc.line(lineNo);
        if (lineNo === 1 || lineNo === frontmatterLineCount) {
          decos.push(frontmatterFenceDeco.range(line.from));
        } else {
          decos.push(frontmatterLineDeco.range(line.from));
          const keyMatch = FRONTMATTER_KEY_RE.exec(line.text);
          if (keyMatch) {
            decos.push(
              frontmatterKeyMark.range(
                line.from,
                line.from + keyMatch[1].length,
              ),
            );
          }
        }
      }
    }

    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;

        // Ignore Markdown AST nodes inside the YAML frontmatter block so `---`
        // never becomes a HorizontalRule or SetextHeading2.
        if (
          frontmatterLineCount > 0 &&
          node.from <= frontmatterEndOffset &&
          name !== "Document"
        ) {
          return false;
        }

        // Track fenced code blocks for card styling and stop descending into
        // inner code tokens (syntaxHighlighting handles code colors).
        if (name === "FencedCode") {
          const isClosed = node.node.getChildren("CodeMark").length >= 2;
          const endPos = isClosed
            ? Math.max(node.from, node.to - 1)
            : Math.min(doc.length, node.to);
          codeRanges.push({ from: node.from, to: endPos });

          const startLine = doc.lineAt(node.from);
          const endLine = doc.lineAt(endPos);
          const firstLineTouched =
            !alwaysHide &&
            selectionTouchesRange(state, startLine.from, startLine.to);
          const lastLineTouched =
            !alwaysHide &&
            selectionTouchesRange(state, endLine.from, endLine.to);

          const lineFrom = Math.max(startLine.number, visibleStartLine);
          const lineTo = Math.min(endLine.number, visibleEndLine);
          const hideOpeningTicks = hideSyntax && !firstLineTouched;
          const hideClosingTicks = isClosed && hideSyntax && !lastLineTouched;

          const bodyLines: string[] = [];
          const firstBodyLine = startLine.number + 1;
          const lastBodyLine = isClosed ? endLine.number - 1 : endLine.number;
          for (let b = firstBodyLine; b <= lastBodyLine; b++) {
            bodyLines.push(doc.line(b).text);
          }
          const codeBody = bodyLines.join("\n");

          for (let lineNo = lineFrom; lineNo <= lineTo; lineNo++) {
            if (seenCodeLines.has(lineNo)) {
              continue;
            }
            seenCodeLines.add(lineNo);
            const line = doc.line(lineNo);
            const isFirst = lineNo === startLine.number;
            const isLast = lineNo === endLine.number;
            if (isFirst && isLast) {
              decos.push(codeBlockSingleLineDeco.range(line.from));
            } else if (isFirst) {
              decos.push(
                (hideOpeningTicks
                  ? codeBlockFirstFenceCleanDeco
                  : codeBlockFirstLineDeco
                ).range(line.from),
              );
              const fenceMatch = /^(\s*(?:`{3,}|~{3,}))(.*)$/.exec(line.text);
              if (fenceMatch) {
                const ticksEnd = line.from + fenceMatch[1].length;
                if (hideOpeningTicks) {
                  if (ticksEnd > line.from) {
                    decos.push(hiddenMark.range(line.from, ticksEnd));
                  }
                  if (line.to > ticksEnd) {
                    decos.push(codeBlockLangMark.range(ticksEnd, line.to));
                  }
                } else if (line.to > line.from) {
                  decos.push(codeBlockFenceMark.range(line.from, line.to));
                }
              }
              if (mode !== "source") {
                decos.push(
                  Decoration.widget({
                    widget: new CodeBlockCopyWidget(codeBody),
                    side: 1,
                  }).range(line.to),
                );
              }
            } else if (isLast) {
              decos.push(
                (hideClosingTicks
                  ? codeBlockLastFenceCleanDeco
                  : codeBlockLastLineDeco
                ).range(line.from),
              );
              if (hideClosingTicks) {
                if (line.to > line.from) {
                  decos.push(hiddenMark.range(line.from, line.to));
                }
              } else if (isClosed && line.to > line.from) {
                decos.push(codeBlockFenceMark.range(line.from, line.to));
              }
            } else {
              decos.push(codeBlockLineDeco.range(line.from));
            }
          }
          return false;
        }

        if (name === "InlineCode") {
          codeRanges.push({ from: node.from, to: node.to });
          decos.push(inlineCodeMark.range(node.from, node.to));
          return;
        }

        // Style raw Markdown tables cleanly in source mode or while explicitly editing raw Markdown in live mode
        if (name === "Table") {
          const renderedAsWidget =
            mode === "reading" ||
            (mode === "live" && !isTableInRawMode(state, node.from, node.to));
          if (renderedAsWidget) {
            return false;
          }
          const startLineNo = doc.lineAt(node.from).number;
          const endLineNo = doc.lineAt(Math.max(node.from, node.to - 1)).number;
          const lineFrom = Math.max(startLineNo, visibleStartLine);
          const lineTo = Math.min(endLineNo, visibleEndLine);
          for (let lineNo = lineFrom; lineNo <= lineTo; lineNo++) {
            if (seenTableLines.has(lineNo)) {
              continue;
            }
            seenTableLines.add(lineNo);
            decos.push(
              (lineNo === startLineNo
                ? tableSourceHeaderDeco
                : tableSourceLineDeco
              ).range(doc.line(lineNo).from),
            );
          }
          return;
        }

        if (name === "Blockquote") {
          const startLine = doc.lineAt(node.from);
          const endLine = doc.lineAt(Math.max(node.from, node.to - 1));
          let quotedEndLineNo = startLine.number;
          for (
            let lineNo = startLine.number;
            lineNo <= endLine.number;
            lineNo++
          ) {
            if (QUOTE_PREFIX_RE.test(doc.line(lineNo).text)) {
              quotedEndLineNo = lineNo;
            } else {
              break;
            }
          }
          const callout = parseCalloutHeader(startLine.text);
          const lineFrom = Math.max(startLine.number, visibleStartLine);
          const lineTo = Math.min(quotedEndLineNo, visibleEndLine);

          if (callout) {
            for (let lineNo = lineFrom; lineNo <= lineTo; lineNo++) {
              if (seenQuoteLines.has(lineNo)) {
                continue;
              }
              seenQuoteLines.add(lineNo);
              decos.push(
                calloutLineDeco(
                  callout.kind,
                  lineNo === startLine.number,
                  lineNo === quotedEndLineNo,
                ).range(doc.line(lineNo).from),
              );
            }

            if (
              hideSyntax &&
              startLine.number >= visibleStartLine &&
              startLine.number <= visibleEndLine
            ) {
              calloutHeaderLines.add(startLine.number);
              const replaceFrom = startLine.from;
              const replaceTo = startLine.from + callout.markerEnd;
              if (
                replaceTo > replaceFrom &&
                (alwaysHide ||
                  !selectionTouchesRange(state, startLine.from, startLine.to))
              ) {
                decos.push(
                  Decoration.replace({
                    widget: new CalloutBadgeWidget(
                      callout.kind,
                      callout.hasCustomTitle ? null : callout.defaultLabel,
                    ),
                  }).range(replaceFrom, replaceTo),
                );
              }
            }
            return;
          }

          for (let lineNo = lineFrom; lineNo <= lineTo; lineNo++) {
            if (seenQuoteLines.has(lineNo)) {
              continue;
            }
            seenQuoteLines.add(lineNo);
            decos.push(quoteLineDeco.range(doc.line(lineNo).from));
          }
          return;
        }

        // Inline Markdown links `[label](url "title")`: only treat genuine
        // inline links (with `[`, `]`, `(`, `)`) as links so bare `[text]`
        // never gets falsely underlined as a shortcut reference link.
        if (name === "Link") {
          const marks = node.node.getChildren("LinkMark");
          if (marks.length === 4) {
            const openBracket = marks[0];
            const closeBracket = marks[1];
            const openParen = marks[2];
            const closeParen = marks[3];
            const isInlineLink =
              openBracket.to < closeBracket.from &&
              doc.sliceString(openBracket.from, openBracket.to) === "[" &&
              doc.sliceString(closeBracket.from, closeBracket.to) === "]" &&
              doc.sliceString(openParen.from, openParen.to) === "(" &&
              doc.sliceString(closeParen.from, closeParen.to) === ")";
            if (isInlineLink) {
              linkRanges.push({ from: node.from, to: node.to });
              const rawDest = doc.sliceString(openParen.to, closeParen.from).trim();
              const cleanHref = rawDest.startsWith("<") && rawDest.includes(">")
                ? rawDest.slice(1, rawDest.indexOf(">")).trim()
                : (rawDest.split(/\s/)[0] ?? "");
              const mark = cleanHref
                ? Decoration.mark({
                    class: "cm-lp-link",
                    attributes: { "data-link-href": cleanHref },
                  })
                : linkMark;
              decos.push(mark.range(openBracket.to, closeBracket.from));
              if (
                hideSyntax &&
                (alwaysHide || !selectionTouchesRange(state, node.from, node.to))
              ) {
                decos.push(hiddenMark.range(openBracket.from, openBracket.to));
                decos.push(hiddenMark.range(closeBracket.from, closeParen.to));
              }
            }
          }
          return;
        }

        if (name === "Autolink") {
          linkRanges.push({ from: node.from, to: node.to });
          if (node.to > node.from) {
            decos.push(linkMark.range(node.from, node.to));
          }
          return false;
        }

        if (name === "URL") {
          if (node.node.parent?.name === "Image") {
            return;
          }
          linkRanges.push({ from: node.from, to: node.to });
          if (node.to > node.from) {
            decos.push(linkMark.range(node.from, node.to));
          }
          return;
        }

        if (name === "LinkReference") {
          linkRanges.push({ from: node.from, to: node.to });
          return;
        }

        if (name === "LinkTitle") {
          if (node.to > node.from) {
            decos.push(linkTitleMark.range(node.from, node.to));
          }
          return;
        }

        if (!hideSyntax) {
          return;
        }

        // ATX heading markers (`# `) and quote markers (`> `): hide once cursor
        // leaves the marker prefix. Skip Setext underline marks (`---` / `===`)
        // and callout header lines already replaced by CalloutBadgeWidget.
        if (
          name === "QuoteMark" ||
          (name === "HeaderMark" &&
            node.node.parent?.name.startsWith("ATXHeading") === true)
        ) {
          const line = doc.lineAt(node.from);
          if (name === "QuoteMark" && calloutHeaderLines.has(line.number)) {
            return;
          }
          let hideTo = node.to;
          if (hideTo < line.to && doc.sliceString(hideTo, hideTo + 1) === " ") {
            hideTo += 1;
          }
          if (
            hideTo > node.from &&
            (alwaysHide || !selectionTouchesRange(state, node.from, hideTo))
          ) {
            decos.push(hiddenMark.range(node.from, hideTo));
          }
          return;
        }

        // Inline formatting marks: hide as soon as cursor leaves the formatted span
        if (
          name === "EmphasisMark" ||
          name === "StrikethroughMark" ||
          name === "CodeMark"
        ) {
          const parent = node.node.parent;
          const checkFrom = parent ? parent.from : node.from;
          const checkTo = parent ? parent.to : node.to;
          if (
            node.to > node.from &&
            (alwaysHide || !selectionTouchesRange(state, checkFrom, checkTo))
          ) {
            decos.push(hiddenMark.range(node.from, node.to));
          }
          return;
        }

        // Task list checkboxes: replace `- [ ]` / `- [x]` prefix with a real checkbox
        // as soon as the cursor moves past the checkbox prefix.
        if (name === "TaskMarker") {
          const text = doc.sliceString(node.from, node.to);
          if (text === "[ ]" || text === "[x]" || text === "[X]") {
            const listItem = node.node.parent?.parent;
            const listMark =
              listItem?.name === "ListItem"
                ? listItem.getChild("ListMark")
                : null;
            const replaceFrom = listMark ? listMark.from : node.from;
            const replaceTo = node.to;
            if (
              alwaysHide ||
              !selectionTouchesRange(state, replaceFrom, replaceTo)
            ) {
              decos.push(
                Decoration.replace({
                  widget: new TaskCheckboxWidget(
                    text !== "[ ]",
                    node.from,
                    mode === "live",
                  ),
                }).range(replaceFrom, replaceTo),
              );
            }
          }
          return;
        }

        // Horizontal rules (---): render a clean divider when cursor is outside the rule
        if (name === "HorizontalRule") {
          const line = doc.lineAt(node.from);
          if (alwaysHide || !selectionTouchesRange(state, line.from, line.to)) {
            decos.push(hrLineDeco.range(line.from));
            if (node.to > node.from) {
              decos.push(
                Decoration.replace({
                  widget: new HorizontalRuleWidget(),
                }).range(node.from, node.to),
              );
            }
          }
        }
      },
    });

    // ==highlight==, %%comment%%, and $math$ spans outside code blocks, frontmatter, and inline code
    for (let lineNo = visibleStartLine; lineNo <= visibleEndLine; lineNo++) {
      if (lineNo <= frontmatterLineCount || seenHighlightLines.has(lineNo)) {
        continue;
      }
      seenHighlightLines.add(lineNo);
      const line = doc.line(lineNo);
      const isInsideCode = (a: number, b: number) =>
        codeRanges.some((r) => a >= r.from && b <= r.to);
      const overlapsExistingLink = (a: number, b: number) =>
        linkRanges.some((r) => a < r.to && b > r.from);

      HIGHLIGHT_PATTERN.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = HIGHLIGHT_PATTERN.exec(line.text)) !== null) {
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + match[0].length;
        if (isInsideCode(matchFrom, matchTo)) {
          continue;
        }
        const innerFrom = matchFrom + 2;
        const innerTo = matchTo - 2;
        if (innerTo > innerFrom) {
          decos.push(highlightMark.range(innerFrom, innerTo));
          if (
            hideSyntax &&
            (alwaysHide || !selectionTouchesRange(state, matchFrom, matchTo))
          ) {
            decos.push(hiddenMark.range(matchFrom, innerFrom));
            decos.push(hiddenMark.range(innerTo, matchTo));
          }
        }
      }

      COMMENT_PATTERN.lastIndex = 0;
      while ((match = COMMENT_PATTERN.exec(line.text)) !== null) {
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + match[0].length;
        if (isInsideCode(matchFrom, matchTo)) {
          continue;
        }
        if (
          hideSyntax &&
          (alwaysHide || !selectionTouchesRange(state, matchFrom, matchTo))
        ) {
          decos.push(hiddenMark.range(matchFrom, matchTo));
        } else {
          decos.push(commentMark.range(matchFrom, matchTo));
        }
      }

      INLINE_MATH_PATTERN.lastIndex = 0;
      while ((match = INLINE_MATH_PATTERN.exec(line.text)) !== null) {
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + match[0].length;
        if (isInsideCode(matchFrom, matchTo)) {
          continue;
        }
        const innerFrom = matchFrom + 1;
        const innerTo = matchTo - 1;
        if (innerTo > innerFrom) {
          decos.push(inlineMathMark.range(innerFrom, innerTo));
          if (
            hideSyntax &&
            (alwaysHide || !selectionTouchesRange(state, matchFrom, matchTo))
          ) {
            decos.push(hiddenMark.range(matchFrom, innerFrom));
            decos.push(hiddenMark.range(innerTo, matchTo));
          }
        }
      }

      const fnDefMatch = FOOTNOTE_DEF_PATTERN.exec(line.text);
      if (fnDefMatch) {
        const defFrom = line.from;
        const defTo = line.from + fnDefMatch[0].length;
        if (!isInsideCode(defFrom, defTo)) {
          const labelFrom = defFrom + 2;
          const labelTo = labelFrom + fnDefMatch[2].length;
          if (
            hideSyntax &&
            (alwaysHide || !selectionTouchesRange(state, defFrom, defTo))
          ) {
            decos.push(hiddenMark.range(defFrom, labelFrom));
            decos.push(footnoteDefMark.range(labelFrom, labelTo));
            decos.push(hiddenMark.range(labelTo, defTo - 1));
            decos.push(footnoteDefMark.range(defTo - 1, defTo));
          } else {
            decos.push(footnoteRawMark.range(defFrom, defTo));
          }
        }
      }

      FOOTNOTE_REF_PATTERN.lastIndex = 0;
      while ((match = FOOTNOTE_REF_PATTERN.exec(line.text)) !== null) {
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + match[0].length;
        if (isInsideCode(matchFrom, matchTo)) {
          continue;
        }
        const innerFrom = matchFrom + 2;
        const innerTo = matchTo - 1;
        if (
          hideSyntax &&
          (alwaysHide || !selectionTouchesRange(state, matchFrom, matchTo))
        ) {
          decos.push(hiddenMark.range(matchFrom, innerFrom));
          decos.push(footnoteRefMark.range(innerFrom, innerTo));
          decos.push(hiddenMark.range(innerTo, matchTo));
        } else {
          decos.push(footnoteRawMark.range(matchFrom, matchTo));
        }
      }

      BARE_URL_RE.lastIndex = 0;
      while ((match = BARE_URL_RE.exec(line.text)) !== null) {
        const clean = trimBareUrlMatch(match[0]);
        if (!clean) {
          continue;
        }
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + clean.length;
        if (
          isInsideCode(matchFrom, matchTo) ||
          overlapsExistingLink(matchFrom, matchTo)
        ) {
          continue;
        }
        decos.push(linkMark.range(matchFrom, matchTo));
      }
    }
  }

  return Decoration.set(decos, true);
}

export function createMarkdownModeExtension(
  mode: EditorMode,
  imagePreview?: InlineImagePreviewOptions,
): Extension {
  const inlinePlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildMarkdownDecorations(view, mode);
      }

      update(update: ViewUpdate): void {
        const treeChanged =
          syntaxTree(update.state) !== syntaxTree(update.startState);
        if (
          update.docChanged ||
          update.viewportChanged ||
          treeChanged ||
          (mode === "live" && update.selectionSet)
        ) {
          this.decorations = buildMarkdownDecorations(update.view, mode);
        }
      }
    },
    {
      decorations: (plugin) => plugin.decorations,
    },
  );

  const extensions: Extension[] = [
    inlinePlugin,
    createFrontmatterPreviewExtension(mode),
    createTablePreviewExtension(mode),
  ];

  if (imagePreview) {
    extensions.push(createImagePreviewExtension(mode, imagePreview));
  }

  return extensions;
}
