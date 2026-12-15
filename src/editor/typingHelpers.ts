import {
  EditorSelection,
  Prec,
  type EditorState,
  type Extension,
  type Transaction,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

interface TypingHelperOptions {
  autoPairBrackets: boolean;
  wrapSelection: boolean;
}

const WRAP_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
  "`": "`",
  "*": "*",
  "~": "~",
  "=": "=",
  $: "$",
};

const AUTO_PAIR_MAP: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
  "`": "`",
};

const CLOSING_SKIP_CHARS = new Set([")", "]", "}", '"', "'", "`"]);
const WORD_CHAR_RE = /[A-Za-z0-9_]/;

/**
 * Pure handler for auto-pairing brackets/quotes and wrapping non-empty
 * selections when the user types an opening delimiter.
 */
export function buildTypingHelperTransaction(
  state: EditorState,
  from: number,
  to: number,
  text: string,
  options: TypingHelperOptions,
): Transaction | null {
  if (state.readOnly || text.length !== 1) {
    return null;
  }

  // Selection wrapping: typing `*`, `~`, `=`, `(`, `[`, `"`, etc. wraps selected text
  if (options.wrapSelection && to > from) {
    const close = WRAP_PAIRS[text];
    if (!close) {
      return null;
    }
    const selected = state.sliceDoc(from, to);
    return state.update({
      changes: { from, to, insert: `${text}${selected}${close}` },
      selection: EditorSelection.range(from + 1, from + 1 + selected.length),
      scrollIntoView: true,
      userEvent: "input.type",
    });
  }

  // Auto-pair brackets/quotes on collapsed cursor
  if (!options.autoPairBrackets || from !== to) {
    return null;
  }

  const nextChar =
    from < state.doc.length ? state.sliceDoc(from, from + 1) : "";
  const prevChar = from > 0 ? state.sliceDoc(from - 1, from) : "";

  // Skip over an already-present closing delimiter instead of duplicating it
  if (CLOSING_SKIP_CHARS.has(text) && nextChar === text) {
    return state.update({
      selection: EditorSelection.cursor(from + 1),
      scrollIntoView: true,
      userEvent: "input.type",
    });
  }

  const close = AUTO_PAIR_MAP[text];
  if (!close) {
    return null;
  }

  // Do not auto-pair a 3rd consecutive backtick so typing fenced code blocks
  // (` ``` `) never leaves a stray trailing 4th backtick.
  if (
    text === "`" &&
    from >= 2 &&
    state.sliceDoc(from - 2, from) === "``"
  ) {
    return null;
  }

  // Do not auto-pair apostrophes or quotes right after a word character (e.g. `don't`)
  if ((text === "'" || text === '"') && WORD_CHAR_RE.test(prevChar)) {
    return null;
  }
  // Do not auto-pair inside an existing word
  if (WORD_CHAR_RE.test(nextChar)) {
    return null;
  }

  return state.update({
    changes: { from, to, insert: `${text}${close}` },
    selection: EditorSelection.cursor(from + 1),
    scrollIntoView: true,
    userEvent: "input.type",
  });
}

/**
 * Pure handler for Backspace when the cursor sits directly inside an empty
 * auto-paired delimiter (`(|)`, `[|]`, `{|}`, `"|"`, `'|'`, `` `|` ``).
 * Deletes both characters in a single step.
 */
export function buildAutoPairBackspaceTransaction(
  state: EditorState,
  options: TypingHelperOptions,
): Transaction | null {
  if (state.readOnly || !options.autoPairBrackets) {
    return null;
  }
  if (state.selection.ranges.length !== 1) {
    return null;
  }
  const main = state.selection.main;
  if (!main.empty || main.from <= 0 || main.from >= state.doc.length) {
    return null;
  }

  const prevChar = state.sliceDoc(main.from - 1, main.from);
  const nextChar = state.sliceDoc(main.from, main.from + 1);
  if (AUTO_PAIR_MAP[prevChar] !== nextChar) {
    return null;
  }

  return state.update({
    changes: { from: main.from - 1, to: main.from + 1, insert: "" },
    selection: EditorSelection.cursor(main.from - 1),
    scrollIntoView: true,
    userEvent: "delete.backward",
  });
}

export function createTypingHelpersExtension(
  options: TypingHelperOptions,
): Extension {
  if (!options.autoPairBrackets && !options.wrapSelection) {
    return [];
  }
  const extensions: Extension[] = [
    EditorView.inputHandler.of((view, from, to, text) => {
      const tr = buildTypingHelperTransaction(
        view.state,
        from,
        to,
        text,
        options,
      );
      if (!tr) {
        return false;
      }
      view.dispatch(tr);
      return true;
    }),
  ];

  if (options.autoPairBrackets) {
    extensions.push(
      Prec.high(
        keymap.of([
          {
            key: "Backspace",
            run: (view) => {
              const tr = buildAutoPairBackspaceTransaction(view.state, options);
              if (!tr) {
                return false;
              }
              view.dispatch(tr);
              return true;
            },
          },
        ]),
      ),
    );
  }

  return extensions;
}
