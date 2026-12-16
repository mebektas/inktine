import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view";
import { isValidFrontmatterInnerLines } from "../core/noteInspector";
import type { EditorMode } from "./livePreview";

const FRONTMATTER_OPEN_RE = /^---[ \t]*$/;
const FRONTMATTER_CLOSE_RE = /^(?:---|\.\.\.)[ \t]*$/;
const FRONTMATTER_KEY_RE = /^([A-Za-z0-9_-]+)[ \t]*:/;

export interface FrontmatterBlockInfo {
  lineCount: number;
  endOffset: number;
  keys: string[];
}

export function findFrontmatterBlock(
  doc: EditorState["doc"],
): FrontmatterBlockInfo | null {
  if (doc.lines < 3) {
    return null;
  }
  if (!FRONTMATTER_OPEN_RE.test(doc.line(1).text)) {
    return null;
  }
  const innerLines: string[] = [];
  for (let lineNo = 2; lineNo <= doc.lines; lineNo++) {
    const lineText = doc.line(lineNo).text;
    if (FRONTMATTER_CLOSE_RE.test(lineText)) {
      if (!isValidFrontmatterInnerLines(innerLines)) {
        return null;
      }
      const keys: string[] = [];
      for (const inner of innerLines) {
        const match = FRONTMATTER_KEY_RE.exec(inner);
        if (match && !keys.includes(match[1])) {
          keys.push(match[1]);
        }
      }
      return {
        lineCount: lineNo,
        endOffset: doc.line(lineNo).to,
        keys,
      };
    }
    innerLines.push(lineText);
  }
  return null;
}

function selectionTouchesFrontmatter(
  state: EditorState,
  endOffset: number,
): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= endOffset && range.to >= 0) {
      return true;
    }
  }
  return false;
}

class FrontmatterSummaryWidget extends WidgetType {
  constructor(
    private readonly keys: readonly string[],
    private readonly interactive: boolean,
  ) {
    super();
  }

  eq(other: FrontmatterSummaryWidget): boolean {
    if (
      other.interactive !== this.interactive ||
      other.keys.length !== this.keys.length
    ) {
      return false;
    }
    for (let i = 0; i < this.keys.length; i++) {
      if (other.keys[i] !== this.keys[i]) {
        return false;
      }
    }
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement("div");
    bar.className = this.interactive
      ? "cm-lp-fm-bar is-editable"
      : "cm-lp-fm-bar";
    if (this.interactive) {
      bar.title = "Click to edit frontmatter properties";
      bar.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const targetPos =
          view.state.doc.lines >= 2 ? view.state.doc.line(2).from : 0;
        view.dispatch({
          selection: { anchor: targetPos },
          scrollIntoView: true,
        });
        view.focus();
      });
    }

    const label = document.createElement("span");
    label.className = "cm-lp-fm-label";
    label.textContent = "Properties";
    bar.appendChild(label);

    const count = document.createElement("span");
    count.className = "cm-lp-fm-count";
    count.textContent = String(this.keys.length);
    bar.appendChild(count);

    if (this.keys.length > 0) {
      const preview = document.createElement("span");
      preview.className = "cm-lp-fm-keys";
      preview.textContent = this.keys.join(", ");
      bar.appendChild(preview);
    }

    return bar;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function buildFrontmatterDecorations(
  state: EditorState,
  mode: EditorMode,
): DecorationSet {
  if (mode === "source") {
    return Decoration.none;
  }
  const block = findFrontmatterBlock(state.doc);
  if (!block) {
    return Decoration.none;
  }
  const alwaysCollapse = mode === "reading";
  if (!alwaysCollapse && selectionTouchesFrontmatter(state, block.endOffset)) {
    return Decoration.none;
  }
  const decos: Range<Decoration>[] = [
    Decoration.replace({
      block: true,
      widget: new FrontmatterSummaryWidget(block.keys, mode === "live"),
    }).range(0, block.endOffset),
  ];
  return Decoration.set(decos, true);
}

/**
 * StateField-backed frontmatter collapse widget. Multi-line `block: true`
 * replace decorations must live in a `StateField` rather than a `ViewPlugin`.
 */
export function createFrontmatterPreviewExtension(mode: EditorMode): Extension {
  if (mode === "source") {
    return [];
  }
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildFrontmatterDecorations(state, mode);
    },
    update(decos, tr) {
      if (tr.docChanged || (mode === "live" && tr.selection !== null)) {
        return buildFrontmatterDecorations(tr.state, mode);
      }
      return decos;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return field;
}
