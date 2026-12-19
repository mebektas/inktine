import {
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  WidgetType,
} from "@codemirror/view";
import { isValidFrontmatterInnerLines } from "../core/noteInspector";
import type { EditorMode } from "./livePreview";

const FRONTMATTER_OPEN_RE = /^---[ \t]*$/;
const FRONTMATTER_CLOSE_RE = /^(?:---|\.\.\.)[ \t]*$/;
const FRONTMATTER_KEY_RE = /^([A-Za-z0-9_-]+)[ \t]*:/;

export const setFrontmatterExpandedEffect = StateEffect.define<boolean>();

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
          effects: setFrontmatterExpandedEffect.of(true),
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
  expanded = false,
): DecorationSet {
  if (mode === "source") {
    return Decoration.none;
  }
  const block = findFrontmatterBlock(state.doc);
  if (!block) {
    return Decoration.none;
  }
  if (mode === "live" && expanded) {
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
 * StateField-backed frontmatter collapse widget. In Live mode, frontmatter
 * stays collapsed unless the user explicitly clicks the Properties bar,
 * and collapses again as soon as selection moves back into the note body.
 */
export function createFrontmatterPreviewExtension(mode: EditorMode): Extension {
  if (mode === "source") {
    return [];
  }

  const expandedField = StateField.define<boolean>({
    create() {
      return false;
    },
    update(expanded, tr) {
      if (mode !== "live") {
        return false;
      }
      let next = expanded;
      let hasExplicitEffect = false;
      for (const effect of tr.effects) {
        if (effect.is(setFrontmatterExpandedEffect)) {
          next = effect.value;
          hasExplicitEffect = true;
        }
      }
      const block = findFrontmatterBlock(tr.state.doc);
      if (!block) {
        return false;
      }
      if (
        next &&
        !hasExplicitEffect &&
        tr.selection !== null &&
        !selectionTouchesFrontmatter(tr.state, block.endOffset)
      ) {
        return false;
      }
      return next;
    },
  });

  const decoField = StateField.define<DecorationSet>({
    create(state) {
      return buildFrontmatterDecorations(
        state,
        mode,
        state.field(expandedField, false) ?? false,
      );
    },
    update(decos, tr) {
      const prevExpanded = tr.startState.field(expandedField, false) ?? false;
      const nextExpanded = tr.state.field(expandedField, false) ?? false;
      if (tr.docChanged || tr.reconfigured || prevExpanded !== nextExpanded) {
        return buildFrontmatterDecorations(tr.state, mode, nextExpanded);
      }
      return decos;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  if (mode !== "live") {
    return [expandedField, decoField];
  }

  const frontmatterGuardKeymap = Prec.high(
    keymap.of([
      {
        key: "Escape",
        run(view) {
          if (!(view.state.field(expandedField, false) ?? false)) {
            return false;
          }
          const block = findFrontmatterBlock(view.state.doc);
          const bodyPos =
            block && block.lineCount < view.state.doc.lines
              ? view.state.doc.line(block.lineCount + 1).from
              : view.state.doc.length;
          view.dispatch({
            effects: setFrontmatterExpandedEffect.of(false),
            selection: { anchor: bodyPos },
            scrollIntoView: true,
          });
          return true;
        },
      },
      {
        key: "Backspace",
        run(view) {
          if (
            view.state.readOnly ||
            (view.state.field(expandedField, false) ?? false)
          ) {
            return false;
          }
          const sel = view.state.selection.main;
          if (view.state.selection.ranges.length !== 1 || !sel.empty) {
            return false;
          }
          const block = findFrontmatterBlock(view.state.doc);
          if (!block) {
            return false;
          }
          // Protect the collapsed Properties block from accidental Backspace
          // at the very start of the first body line.
          const firstBodyStart =
            block.lineCount < view.state.doc.lines
              ? view.state.doc.line(block.lineCount + 1).from
              : block.endOffset;
          return sel.head <= firstBodyStart;
        },
      },
    ]),
  );

  return [expandedField, decoField, frontmatterGuardKeymap];
}
