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

export type EditorMode = "live" | "source" | "reading";

const hiddenMark = Decoration.replace({});
const inlineCodeMark = Decoration.mark({ class: "cm-lp-inline-code" });
const highlightMark = Decoration.mark({ class: "cm-lp-highlight" });
const quoteLineDeco = Decoration.line({ class: "cm-lp-quote-line" });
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
const codeBlockFirstFenceMutedDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-first cm-lp-codeblock-fence",
});
const codeBlockLastFenceMutedDeco = Decoration.line({
  class: "cm-lp-codeblock-line cm-lp-codeblock-last cm-lp-codeblock-fence",
});
const hrLineDeco = Decoration.line({ class: "cm-lp-hr-line" });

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
  const codeRanges: { from: number; to: number }[] = [];
  const seenCodeLines = new Set<number>();
  const seenQuoteLines = new Set<number>();
  const seenHighlightLines = new Set<number>();

  for (const { from, to } of visibleRanges) {
    const visibleStartLine = doc.lineAt(from).number;
    const visibleEndLine = doc.lineAt(to).number;

    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;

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
                (hideSyntax && !firstLineTouched
                  ? codeBlockFirstFenceMutedDeco
                  : codeBlockFirstLineDeco
                ).range(line.from),
              );
            } else if (isLast) {
              decos.push(
                (isClosed && hideSyntax && !lastLineTouched
                  ? codeBlockLastFenceMutedDeco
                  : codeBlockLastLineDeco
                ).range(line.from),
              );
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

        if (name === "Blockquote") {
          const lineFrom = Math.max(
            doc.lineAt(node.from).number,
            visibleStartLine,
          );
          const lineTo = Math.min(
            doc.lineAt(Math.max(node.from, node.to - 1)).number,
            visibleEndLine,
          );
          for (let lineNo = lineFrom; lineNo <= lineTo; lineNo++) {
            if (seenQuoteLines.has(lineNo)) {
              continue;
            }
            seenQuoteLines.add(lineNo);
            decos.push(quoteLineDeco.range(doc.line(lineNo).from));
          }
          return;
        }

        if (!hideSyntax) {
          return;
        }

        // ATX heading markers (`# `) and quote markers (`> `): hide once cursor
        // leaves the marker prefix. Skip Setext underline marks (`---` / `===`).
        if (
          name === "QuoteMark" ||
          (name === "HeaderMark" &&
            node.node.parent?.name.startsWith("ATXHeading") === true)
        ) {
          const line = doc.lineAt(node.from);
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

        // Inline Markdown links `[label](url "title")`: use LinkMark AST nodes
        if (name === "Link") {
          if (alwaysHide || !selectionTouchesRange(state, node.from, node.to)) {
            const marks = node.node.getChildren("LinkMark");
            if (marks.length === 4) {
              const openBracket = marks[0];
              const closeBracket = marks[1];
              const closeParen = marks[3];
              if (
                openBracket.to < closeBracket.from &&
                doc.sliceString(openBracket.from, openBracket.to) === "[" &&
                doc.sliceString(closeBracket.from, closeBracket.to) === "]" &&
                doc.sliceString(closeParen.from, closeParen.to) === ")"
              ) {
                decos.push(hiddenMark.range(openBracket.from, openBracket.to));
                decos.push(hiddenMark.range(closeBracket.from, closeParen.to));
              }
            }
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

    // ==highlight== spans outside code blocks and inline code
    for (let lineNo = visibleStartLine; lineNo <= visibleEndLine; lineNo++) {
      if (seenHighlightLines.has(lineNo)) {
        continue;
      }
      seenHighlightLines.add(lineNo);
      const line = doc.line(lineNo);
      HIGHLIGHT_PATTERN.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = HIGHLIGHT_PATTERN.exec(line.text)) !== null) {
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + match[0].length;
        const insideCode = codeRanges.some(
          (r) => matchFrom >= r.from && matchTo <= r.to,
        );
        if (insideCode) {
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
    }
  }

  return Decoration.set(decos, true);
}

export function createMarkdownModeExtension(mode: EditorMode): Extension {
  return ViewPlugin.fromClass(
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
}
