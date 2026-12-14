import { EditorSelection, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

type InlineFormatKind =
  | "bold"
  | "italic"
  | "strikethrough"
  | "highlight"
  | "code"
  | "math"
  | "comment";

type ListKind = "bullet" | "numbered" | "task";
export type HeadingLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface ParagraphState {
  listKind: ListKind | null;
  headingLevel: HeadingLevel;
  isQuote: boolean;
}

const INLINE_MARKERS: Record<InlineFormatKind, string> = {
  bold: "**",
  italic: "*",
  strikethrough: "~~",
  highlight: "==",
  code: "`",
  math: "$",
  comment: "%%",
};

interface FormatTarget {
  state: EditorState;
  dispatch: (tr: ReturnType<EditorState["update"]>) => void;
}

export function clampRange(
  from: number,
  to: number,
  maxLength: number,
): { from: number; to: number } {
  const safeFrom = Math.max(0, Math.min(from, maxLength));
  const safeTo = Math.max(safeFrom, Math.min(to, maxLength));
  return { from: safeFrom, to: safeTo };
}

function isWrappedExternally(
  doc: EditorState["doc"],
  from: number,
  to: number,
  marker: string,
): boolean {
  const len = marker.length;
  if (from < len || to + len > doc.length) {
    return false;
  }
  const before = doc.sliceString(from - len, from);
  const after = doc.sliceString(to, to + len);
  if (before !== marker || after !== marker) {
    return false;
  }
  // Avoid mistaking `**bold**` or `$$block$$` for single `*` or `$` markers
  if (marker === "*" || marker === "$") {
    const ch = marker;
    const prevIsSame = from >= 2 && doc.sliceString(from - 2, from - 1) === ch;
    const nextIsSame =
      to + 2 <= doc.length && doc.sliceString(to + 1, to + 2) === ch;
    const prev3IsSame = from >= 3 && doc.sliceString(from - 3, from - 2) === ch;
    const next3IsSame =
      to + 3 <= doc.length && doc.sliceString(to + 2, to + 3) === ch;
    if (prevIsSame && nextIsSame && !(prev3IsSame && next3IsSame)) {
      return false;
    }
  }
  return true;
}

function isWrappedInternally(selected: string, marker: string): boolean {
  const len = marker.length;
  if (selected.length < len * 2) {
    return false;
  }
  if (!selected.startsWith(marker) || !selected.endsWith(marker)) {
    return false;
  }
  if (marker === "*" || marker === "$") {
    const dbl = marker + marker;
    const trp = dbl + marker;
    const startsDouble = selected.startsWith(dbl);
    const endsDouble = selected.endsWith(dbl);
    const startsTriple = selected.startsWith(trp);
    const endsTriple = selected.endsWith(trp);
    if (startsDouble && endsDouble && !(startsTriple && endsTriple)) {
      return false;
    }
  }
  return true;
}

export function applyInlineFormatToTarget(
  target: FormatTarget,
  kind: InlineFormatKind,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const marker = INLINE_MARKERS[kind];
  const markerLen = marker.length;
  const main = state.selection.main;
  const range = clampRange(
    explicitRange ? explicitRange.from : main.from,
    explicitRange ? explicitRange.to : main.to,
    state.doc.length,
  );

  if (range.from === range.to) {
    target.dispatch(
      state.update({
        changes: {
          from: range.from,
          to: range.to,
          insert: `${marker}${marker}`,
        },
        selection: EditorSelection.cursor(range.from + markerLen),
        scrollIntoView: true,
        userEvent: "input.format",
      }),
    );
    return true;
  }

  const selected = state.sliceDoc(range.from, range.to);

  if (isWrappedInternally(selected, marker)) {
    const unwrapped = selected.slice(markerLen, selected.length - markerLen);
    target.dispatch(
      state.update({
        changes: { from: range.from, to: range.to, insert: unwrapped },
        selection: EditorSelection.range(
          range.from,
          range.from + unwrapped.length,
        ),
        scrollIntoView: true,
        userEvent: "input.format",
      }),
    );
    return true;
  }

  if (isWrappedExternally(state.doc, range.from, range.to, marker)) {
    target.dispatch(
      state.update({
        changes: [
          { from: range.from - markerLen, to: range.from, insert: "" },
          { from: range.to, to: range.to + markerLen, insert: "" },
        ],
        selection: EditorSelection.range(
          range.from - markerLen,
          range.to - markerLen,
        ),
        scrollIntoView: true,
        userEvent: "input.format",
      }),
    );
    return true;
  }

  const wrapped = `${marker}${selected}${marker}`;
  target.dispatch(
    state.update({
      changes: { from: range.from, to: range.to, insert: wrapped },
      selection: EditorSelection.range(
        range.from + markerLen,
        range.from + markerLen + selected.length,
      ),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

function stripInlineFormatting(text: string): string {
  let result = text;
  let prev = "";
  let iterations = 0;
  // Unwrap nested formatting markers iteratively (e.g. ***bold+italic***)
  while (result !== prev && iterations < 5) {
    prev = result;
    iterations += 1;
    result = result
      .replace(/%%([^%\n]+)%%/g, "$1")
      .replace(/==([^=\n]+)==/g, "$1")
      .replace(/~~([^~\n]+)~~/g, "$1")
      .replace(/\*\*([^*\n]+)\*\*/g, "$1")
      .replace(/(?<!\w)__([^_\n]+)__(?!\w)/g, "$1")
      .replace(/\*([^*\n]+)\*/g, "$1")
      .replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "$1")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g, "$1");
  }
  return result;
}

const EXPANDABLE_MARKERS = ["**", "__", "~~", "==", "%%", "*", "_", "`", "$"];

function expandSelectionAcrossSurroundingMarkers(
  doc: EditorState["doc"],
  from: number,
  to: number,
): { from: number; to: number } {
  let left = from;
  let right = to;
  let expanded = true;
  let iterations = 0;

  while (expanded && iterations < 8) {
    expanded = false;
    iterations += 1;
    for (const marker of EXPANDABLE_MARKERS) {
      if (isWrappedExternally(doc, left, right, marker)) {
        left -= marker.length;
        right += marker.length;
        expanded = true;
        break;
      }
    }
  }
  return { from: left, to: right };
}

export function clearFormattingInTarget(
  target: FormatTarget,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const main = state.selection.main;
  const raw = clampRange(
    explicitRange ? explicitRange.from : main.from,
    explicitRange ? explicitRange.to : main.to,
    state.doc.length,
  );
  const line = state.doc.lineAt(raw.from);
  const expanded =
    raw.from === raw.to
      ? { from: line.from, to: line.to }
      : expandSelectionAcrossSurroundingMarkers(state.doc, raw.from, raw.to);
  const { from, to } = expanded;
  const original = state.sliceDoc(from, to);
  const cleaned = stripInlineFormatting(original);
  if (cleaned === original) {
    return false;
  }
  target.dispatch(
    state.update({
      changes: { from, to, insert: cleaned },
      selection:
        raw.from === raw.to
          ? EditorSelection.cursor(Math.min(raw.from, from + cleaned.length))
          : EditorSelection.range(from, from + cleaned.length),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

const HEADING_LINE_RE = /^(\s*)(#{1,6})\s+/;
const QUOTE_LINE_RE = /^(\s*)>\s?/;
const TASK_LIST_LINE_RE = /^(\s*)[-*+]\s+\[[ xX]\]\s+/;
const BULLET_LIST_LINE_RE = /^(\s*)[-*+]\s+/;
const NUMBERED_LIST_LINE_RE = /^(\s*)\d+[.)]\s+/;

export function inspectParagraphState(
  state: EditorState,
  pos?: number,
): ParagraphState {
  const safePos = clampRange(
    pos ?? state.selection.main.from,
    pos ?? state.selection.main.from,
    state.doc.length,
  ).from;
  const text = state.doc.lineAt(safePos).text;

  const isQuote = QUOTE_LINE_RE.test(text);
  const bodyAfterQuote = isQuote ? text.replace(QUOTE_LINE_RE, "$1") : text;

  const headingMatch = HEADING_LINE_RE.exec(bodyAfterQuote);
  const headingLevel = (
    headingMatch ? Math.min(6, headingMatch[2].length) : 0
  ) as HeadingLevel;

  let listKind: ListKind | null = null;
  if (TASK_LIST_LINE_RE.test(bodyAfterQuote)) {
    listKind = "task";
  } else if (BULLET_LIST_LINE_RE.test(bodyAfterQuote)) {
    listKind = "bullet";
  } else if (NUMBERED_LIST_LINE_RE.test(bodyAfterQuote)) {
    listKind = "numbered";
  }

  return { listKind, headingLevel, isQuote };
}

function getSelectedLineRange(
  state: EditorState,
  explicitRange?: { from: number; to: number },
): { startLine: number; endLine: number } {
  const main = state.selection.main;
  const range = clampRange(
    explicitRange ? explicitRange.from : main.from,
    explicitRange ? explicitRange.to : main.to,
    state.doc.length,
  );
  const startLine = state.doc.lineAt(range.from).number;
  const endPos =
    range.to > range.from && state.doc.lineAt(range.to).from === range.to
      ? range.to - 1
      : range.to;
  const endLine = state.doc.lineAt(endPos).number;
  return { startLine, endLine };
}

function stripListPrefix(text: string): { indent: string; rest: string } {
  for (const re of [
    TASK_LIST_LINE_RE,
    BULLET_LIST_LINE_RE,
    NUMBERED_LIST_LINE_RE,
  ]) {
    const match = re.exec(text);
    if (match) {
      return { indent: match[1], rest: text.slice(match[0].length) };
    }
  }
  const indentMatch = /^(\s*)/.exec(text);
  const indent = indentMatch ? indentMatch[1] : "";
  return { indent, rest: text.slice(indent.length) };
}

export function toggleListLineToTarget(
  target: FormatTarget,
  kind: ListKind,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const { startLine, endLine } = getSelectedLineRange(state, explicitRange);
  const lines = [];
  for (let n = startLine; n <= endLine; n++) {
    lines.push(state.doc.line(n));
  }

  const allAlreadyKind = lines.every((line) => {
    if (kind === "task") return TASK_LIST_LINE_RE.test(line.text);
    if (kind === "bullet") {
      return (
        BULLET_LIST_LINE_RE.test(line.text) &&
        !TASK_LIST_LINE_RE.test(line.text)
      );
    }
    return NUMBERED_LIST_LINE_RE.test(line.text);
  });

  const changes: { from: number; to: number; insert: string }[] = [];
  lines.forEach((line, idx) => {
    const { indent, rest } = stripListPrefix(line.text);
    const cleanedRest = rest.replace(/^#{1,6}\s+/, "");
    let nextText: string;
    if (allAlreadyKind) {
      nextText = `${indent}${rest}`;
    } else if (kind === "bullet") {
      nextText = `${indent}- ${cleanedRest}`;
    } else if (kind === "task") {
      nextText = `${indent}- [ ] ${cleanedRest}`;
    } else {
      nextText = `${indent}${idx + 1}. ${cleanedRest}`;
    }
    if (nextText !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: nextText });
    }
  });

  if (changes.length === 0) {
    return false;
  }

  const preview = state.update({ changes });
  const endLineAfter = preview.state.doc.line(endLine);
  target.dispatch(
    state.update({
      changes,
      selection: EditorSelection.cursor(endLineAfter.to),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

export function setHeadingLevelToTarget(
  target: FormatTarget,
  level: HeadingLevel,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const { startLine, endLine } = getSelectedLineRange(state, explicitRange);
  const changes: { from: number; to: number; insert: string }[] = [];

  for (let n = startLine; n <= endLine; n++) {
    const line = state.doc.line(n);
    const quoteMatch = QUOTE_LINE_RE.exec(line.text);
    const quotePrefix = quoteMatch ? quoteMatch[0] : "";
    const body = quoteMatch ? line.text.slice(quotePrefix.length) : line.text;
    const withoutHeading = body.replace(HEADING_LINE_RE, "$1");
    let nextText: string;
    if (level === 0) {
      nextText = `${quotePrefix}${withoutHeading}`;
    } else {
      const { rest } = stripListPrefix(withoutHeading);
      nextText = `${quotePrefix}${"#".repeat(level)} ${rest.trimStart()}`;
    }
    if (nextText !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: nextText });
    }
  }

  if (changes.length === 0) {
    return false;
  }

  const preview = state.update({ changes });
  const endLineAfter = preview.state.doc.line(endLine);
  target.dispatch(
    state.update({
      changes,
      selection: EditorSelection.cursor(endLineAfter.to),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

export function toggleQuoteLineToTarget(
  target: FormatTarget,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const { startLine, endLine } = getSelectedLineRange(state, explicitRange);
  const lines = [];
  for (let n = startLine; n <= endLine; n++) {
    lines.push(state.doc.line(n));
  }
  const allQuoted = lines.every((line) => QUOTE_LINE_RE.test(line.text));
  const changes: { from: number; to: number; insert: string }[] = [];

  for (const line of lines) {
    const nextText = allQuoted
      ? line.text.replace(QUOTE_LINE_RE, "$1")
      : `> ${line.text}`;
    if (nextText !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: nextText });
    }
  }

  if (changes.length === 0) {
    return false;
  }

  const preview = state.update({ changes });
  const endLineAfter = preview.state.doc.line(endLine);
  target.dispatch(
    state.update({
      changes,
      selection: EditorSelection.cursor(endLineAfter.to),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

const URL_LIKE_RE = /^https?:\/\/\S+$/i;

export function applyInternalLinkToTarget(
  target: FormatTarget,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const main = state.selection.main;
  const range = clampRange(
    explicitRange ? explicitRange.from : main.from,
    explicitRange ? explicitRange.to : main.to,
    state.doc.length,
  );
  if (range.from === range.to) {
    target.dispatch(
      state.update({
        changes: { from: range.from, to: range.to, insert: "[[]]" },
        selection: EditorSelection.cursor(range.from + 2),
        scrollIntoView: true,
        userEvent: "input.format",
      }),
    );
    return true;
  }
  const selected = state.sliceDoc(range.from, range.to);
  const insert = `[[${selected}]]`;
  target.dispatch(
    state.update({
      changes: { from: range.from, to: range.to, insert },
      selection: EditorSelection.range(
        range.from + 2,
        range.from + 2 + selected.length,
      ),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

export function applyLinkFormatToTarget(
  target: FormatTarget,
  explicitRange?: { from: number; to: number },
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const main = state.selection.main;
  const range = clampRange(
    explicitRange ? explicitRange.from : main.from,
    explicitRange ? explicitRange.to : main.to,
    state.doc.length,
  );

  if (range.from === range.to) {
    const insert = "[link](https://)";
    target.dispatch(
      state.update({
        changes: { from: range.from, to: range.to, insert },
        selection: EditorSelection.range(range.from + 1, range.from + 5),
        scrollIntoView: true,
        userEvent: "input.format",
      }),
    );
    return true;
  }

  const selected = state.sliceDoc(range.from, range.to);
  if (URL_LIKE_RE.test(selected.trim())) {
    const url = selected.trim();
    const insert = `[link](${url})`;
    target.dispatch(
      state.update({
        changes: { from: range.from, to: range.to, insert },
        selection: EditorSelection.range(range.from + 1, range.from + 5),
        scrollIntoView: true,
        userEvent: "input.format",
      }),
    );
    return true;
  }

  const insert = `[${selected}](https://)`;
  const urlStart = range.from + selected.length + 3;
  const urlEnd = urlStart + "https://".length;
  target.dispatch(
    state.update({
      changes: { from: range.from, to: range.to, insert },
      selection: EditorSelection.range(urlStart, urlEnd),
      scrollIntoView: true,
      userEvent: "input.format",
    }),
  );
  return true;
}

function insertBlockTemplateToTarget(
  target: FormatTarget,
  template: string,
  selectOffsetInTemplate: number,
  selectLength: number,
  explicitPos?: number,
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const rawPos = clampRange(
    explicitPos ?? state.selection.main.to,
    explicitPos ?? state.selection.main.to,
    state.doc.length,
  ).from;
  const line = state.doc.lineAt(rawPos);
  const lineHasContent = line.text.trim().length > 0;
  // Insert after the current line if it already has content so we never split a word in half.
  const insertPos = lineHasContent ? line.to : rawPos;
  const prefix = lineHasContent ? "\n\n" : "";
  const hasTrailingText =
    insertPos < state.doc.length &&
    state.sliceDoc(insertPos, insertPos + 1) !== "\n";
  const suffix = hasTrailingText ? "\n" : "";
  const insert = `${prefix}${template}${suffix}`;
  const selectFrom = insertPos + prefix.length + selectOffsetInTemplate;
  const selectTo = selectFrom + selectLength;

  target.dispatch(
    state.update({
      changes: { from: insertPos, to: insertPos, insert },
      selection: EditorSelection.range(selectFrom, selectTo),
      scrollIntoView: true,
      userEvent: "input.insertTemplate",
    }),
  );
  return true;
}

export function insertFootnoteToTarget(
  target: FormatTarget,
  explicitPos?: number,
): boolean {
  const { state } = target;
  if (state.readOnly) {
    return false;
  }
  const fullText = state.doc.toString();
  let maxId = 0;
  const existingRe = /\[\^(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = existingRe.exec(fullText)) !== null) {
    const n = Number.parseInt(match[1], 10);
    if (Number.isFinite(n) && n > maxId) {
      maxId = n;
    }
  }
  const nextId = maxId + 1;
  const ref = `[^${nextId}]`;
  const pos = clampRange(
    explicitPos ?? state.selection.main.to,
    explicitPos ?? state.selection.main.to,
    state.doc.length,
  ).from;
  const docLen = state.doc.length;
  const tailSeparator =
    pos === docLen || docLen === 0
      ? "\n\n"
      : fullText.endsWith("\n\n")
        ? ""
        : fullText.endsWith("\n")
          ? "\n"
          : "\n\n";
  const definition = `${tailSeparator}[^${nextId}]: `;

  const changes =
    pos === docLen
      ? [{ from: pos, to: pos, insert: `${ref}${definition}` }]
      : [
          { from: pos, to: pos, insert: ref },
          { from: docLen, to: docLen, insert: definition },
        ];
  const cursorAfter = docLen + ref.length + definition.length;

  target.dispatch(
    state.update({
      changes,
      selection: EditorSelection.cursor(cursorAfter),
      scrollIntoView: true,
      userEvent: "input.insertTemplate",
    }),
  );
  return true;
}

export function insertTableTemplateToTarget(
  target: FormatTarget,
  explicitPos?: number,
): boolean {
  return insertBlockTemplateToTarget(
    target,
    "| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n",
    2,
    "Column 1".length,
    explicitPos,
  );
}

export function insertCalloutTemplateToTarget(
  target: FormatTarget,
  explicitPos?: number,
): boolean {
  return insertBlockTemplateToTarget(
    target,
    "> [!NOTE] Title\n> ",
    "> [!NOTE] ".length,
    "Title".length,
    explicitPos,
  );
}

export function insertHorizontalRuleToTarget(
  target: FormatTarget,
  explicitPos?: number,
): boolean {
  return insertBlockTemplateToTarget(target, "---\n", 4, 0, explicitPos);
}

export function insertCodeBlockToTarget(
  target: FormatTarget,
  explicitPos?: number,
): boolean {
  return insertBlockTemplateToTarget(target, "```\n\n```\n", 3, 0, explicitPos);
}

export function insertMathBlockToTarget(
  target: FormatTarget,
  explicitPos?: number,
): boolean {
  return insertBlockTemplateToTarget(target, "$$\n\n$$\n", 3, 0, explicitPos);
}

function runAndFocus(view: EditorView, applied: boolean): boolean {
  if (applied) {
    view.focus();
  }
  return applied;
}

export function applyInlineFormat(
  view: EditorView,
  kind: InlineFormatKind,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, applyInlineFormatToTarget(view, kind, explicitRange));
}

export function clearFormatting(
  view: EditorView,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, clearFormattingInTarget(view, explicitRange));
}

export function toggleListLine(
  view: EditorView,
  kind: ListKind,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, toggleListLineToTarget(view, kind, explicitRange));
}

export function setHeadingLevel(
  view: EditorView,
  level: HeadingLevel,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, setHeadingLevelToTarget(view, level, explicitRange));
}

export function toggleQuoteLine(
  view: EditorView,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, toggleQuoteLineToTarget(view, explicitRange));
}

export function applyInternalLink(
  view: EditorView,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, applyInternalLinkToTarget(view, explicitRange));
}

export function applyLinkFormat(
  view: EditorView,
  explicitRange?: { from: number; to: number },
): boolean {
  return runAndFocus(view, applyLinkFormatToTarget(view, explicitRange));
}

export function insertFootnote(
  view: EditorView,
  explicitPos?: number,
): boolean {
  return runAndFocus(view, insertFootnoteToTarget(view, explicitPos));
}

export function insertTableTemplate(
  view: EditorView,
  explicitPos?: number,
): boolean {
  return runAndFocus(view, insertTableTemplateToTarget(view, explicitPos));
}

export function insertCalloutTemplate(
  view: EditorView,
  explicitPos?: number,
): boolean {
  return runAndFocus(view, insertCalloutTemplateToTarget(view, explicitPos));
}

export function insertHorizontalRule(
  view: EditorView,
  explicitPos?: number,
): boolean {
  return runAndFocus(view, insertHorizontalRuleToTarget(view, explicitPos));
}

export function insertCodeBlock(
  view: EditorView,
  explicitPos?: number,
): boolean {
  return runAndFocus(view, insertCodeBlockToTarget(view, explicitPos));
}

export function insertMathBlock(
  view: EditorView,
  explicitPos?: number,
): boolean {
  return runAndFocus(view, insertMathBlockToTarget(view, explicitPos));
}
