import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view";
import { getActiveLocale, t, type SupportedLocale } from "../i18n";
import type { EditorMode } from "./livePreview";

export type TableAlignment = "left" | "center" | "right";

export interface ParsedMarkdownTable {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
}

interface RawTableRange {
  from: number;
  to: number;
}

export const setRawTableRangeEffect = StateEffect.define<RawTableRange | null>();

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

export const rawTableRangeField = StateField.define<RawTableRange | null>({
  create() {
    return null;
  },
  update(prev, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRawTableRangeEffect)) {
        return effect.value;
      }
    }
    if (!prev) {
      return null;
    }
    const mappedFrom = tr.changes.mapPos(prev.from, 1);
    const mappedTo = tr.changes.mapPos(prev.to, -1);
    const nextRange = {
      from: Math.min(mappedFrom, mappedTo),
      to: Math.max(mappedFrom, mappedTo),
    };
    if (
      tr.selection &&
      !selectionTouchesRange(tr.state, nextRange.from, nextRange.to)
    ) {
      return null;
    }
    return nextRange;
  },
});

export function isTableInRawMode(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  const rawRange = state.field(rawTableRangeField, false);
  if (!rawRange) {
    return false;
  }
  return rawRange.from <= to && rawRange.to >= from;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignmentCell(cell: string): TableAlignment {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(":");
  const right = trimmed.endsWith(":");
  if (left && right) {
    return "center";
  }
  if (right) {
    return "right";
  }
  return "left";
}

export function parseMarkdownTable(raw: string): ParsedMarkdownTable | null {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) {
    return null;
  }
  const headers = splitTableRow(lines[0]);
  if (headers.length === 0) {
    return null;
  }
  const delimiterCells = splitTableRow(lines[1]);
  const alignments: TableAlignment[] = headers.map((_, idx) =>
    parseAlignmentCell(delimiterCells[idx] ?? ""),
  );
  const rows: string[][] = [];
  for (let i = 2; i < lines.length; i++) {
    const cells = splitTableRow(lines[i]);
    const normalized = headers.map((_, idx) => cells[idx] ?? "");
    rows.push(normalized);
  }
  return { headers, alignments, rows };
}

function escapeTableCell(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/(?<!\\)\|/g, "\\|")
    .trim();
}

function formatAlignmentDelimiter(align: TableAlignment): string {
  switch (align) {
    case "center":
      return ":---:";
    case "right":
      return "---:";
    default:
      return "---";
  }
}

export function serializeMarkdownTable(table: ParsedMarkdownTable): string {
  const colCount = Math.max(1, table.headers.length);
  const formatRow = (cells: string[]): string => {
    const padded = Array.from({ length: colCount }, (_, idx) =>
      escapeTableCell(cells[idx] ?? ""),
    );
    return `| ${padded.join(" | ")} |`;
  };
  const headerLine = formatRow(table.headers);
  const delimiterLine = `| ${Array.from({ length: colCount }, (_, idx) =>
    formatAlignmentDelimiter(table.alignments[idx] ?? "left"),
  ).join(" | ")} |`;
  const bodyLines = table.rows.map((row) => formatRow(row));
  return [headerLine, delimiterLine, ...bodyLines].join("\n");
}

export function updateTableCell(
  table: ParsedMarkdownTable,
  rowIdx: number,
  colIdx: number,
  nextText: string,
): ParsedMarkdownTable {
  if (rowIdx === -1) {
    const headers = table.headers.map((cell, idx) =>
      idx === colIdx ? nextText.trim() : cell,
    );
    return { ...table, headers };
  }
  const rows = table.rows.map((row, rIdx) =>
    rIdx === rowIdx
      ? row.map((cell, cIdx) => (cIdx === colIdx ? nextText.trim() : cell))
      : row,
  );
  return { ...table, rows };
}

const CELL_CHECKBOX_RE = /\[([ xX])\]/g;

export function toggleTableCellCheckbox(
  cellText: string,
  checkboxIndex: number,
): string {
  let seen = 0;
  return cellText.replace(CELL_CHECKBOX_RE, (match, mark: string) => {
    const isTarget = seen === checkboxIndex;
    seen += 1;
    if (!isTarget) {
      return match;
    }
    return mark === " " ? "[x]" : "[ ]";
  });
}

export function insertTableCellCheckbox(cellText: string): string {
  const trimmed = cellText.trim();
  if (trimmed.length === 0) {
    return "[ ]";
  }
  if (/^\[[ xX]\]/.test(trimmed)) {
    return trimmed;
  }
  return `[ ] ${trimmed}`;
}

export function hasTableCellCheckbox(cellText: string): boolean {
  return /\[[ xX]\]/.test(cellText);
}

export function removeTableCellCheckbox(cellText: string): string {
  return cellText
    .replace(/\s*\[[ xX]\]\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function addTableRow(
  table: ParsedMarkdownTable,
  atIndex?: number,
): ParsedMarkdownTable {
  const emptyRow = Array.from({ length: table.headers.length }, () => "");
  const insertAt =
    atIndex === undefined
      ? table.rows.length
      : Math.max(0, Math.min(table.rows.length, atIndex));
  const rows = [
    ...table.rows.slice(0, insertAt),
    emptyRow,
    ...table.rows.slice(insertAt),
  ];
  return { ...table, rows };
}

export function deleteTableRow(
  table: ParsedMarkdownTable,
  rowIdx: number,
): ParsedMarkdownTable {
  if (rowIdx < 0 || rowIdx >= table.rows.length) {
    return table;
  }
  return {
    ...table,
    rows: table.rows.filter((_, idx) => idx !== rowIdx),
  };
}

export function addTableColumn(
  table: ParsedMarkdownTable,
  atIndex?: number,
): ParsedMarkdownTable {
  const insertAt =
    atIndex === undefined
      ? table.headers.length
      : Math.max(0, Math.min(table.headers.length, atIndex));
  const headers = [
    ...table.headers.slice(0, insertAt),
    `Column ${table.headers.length + 1}`,
    ...table.headers.slice(insertAt),
  ];
  const alignments: TableAlignment[] = [
    ...table.alignments.slice(0, insertAt),
    "left",
    ...table.alignments.slice(insertAt),
  ];
  const rows = table.rows.map((row) => [
    ...row.slice(0, insertAt),
    "",
    ...row.slice(insertAt),
  ]);
  return { headers, alignments, rows };
}

export function deleteTableColumn(
  table: ParsedMarkdownTable,
  colIdx: number,
): ParsedMarkdownTable {
  if (table.headers.length <= 1 || colIdx < 0 || colIdx >= table.headers.length) {
    return table;
  }
  return {
    headers: table.headers.filter((_, idx) => idx !== colIdx),
    alignments: table.alignments.filter((_, idx) => idx !== colIdx),
    rows: table.rows.map((row) => row.filter((_, idx) => idx !== colIdx)),
  };
}

export function setTableColumnAlignment(
  table: ParsedMarkdownTable,
  colIdx: number,
  alignment: TableAlignment,
): ParsedMarkdownTable {
  if (colIdx < 0 || colIdx >= table.alignments.length) {
    return table;
  }
  return {
    ...table,
    alignments: table.alignments.map((cur, idx) =>
      idx === colIdx ? alignment : cur,
    ),
  };
}

const INLINE_TOKEN_RE =
  /(\[[ xX]\]|`[^`\n]+`|\*\*[^*\n]+\*\*|(?<!\w)__[^_\n]+__(?!\w)|~~[^~\n]+~~|==[^=\n]+==|\*[^*\n]+\*|(?<!\w)_[^_\n]+_(?!\w)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))/g;

function appendInlineMarkdown(
  parent: HTMLElement,
  text: string,
  interactive: boolean,
  onToggleCheckbox?: (checkboxIndex: number) => void,
): void {
  INLINE_TOKEN_RE.lastIndex = 0;
  let lastIndex = 0;
  let checkboxIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(
        document.createTextNode(text.slice(lastIndex, match.index)),
      );
    }
    const token = match[0];
    if (/^\[[ xX]\]$/.test(token)) {
      const currentIdx = checkboxIndex;
      checkboxIndex += 1;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "cm-lp-table-checkbox";
      checkbox.checked = token[1] !== " ";
      checkbox.disabled = !interactive;
      checkbox.setAttribute("aria-label", "Toggle cell checkbox");
      checkbox.addEventListener("mousedown", (e) => {
        e.stopPropagation();
      });
      checkbox.addEventListener("click", (e) => {
        e.stopPropagation();
      });
      checkbox.addEventListener("change", (e) => {
        e.stopPropagation();
        if (!interactive) {
          checkbox.checked = token[1] !== " ";
          return;
        }
        onToggleCheckbox?.(currentIdx);
      });
      parent.appendChild(checkbox);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.className = "cm-lp-inline-code";
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      const del = document.createElement("del");
      del.textContent = token.slice(2, -2);
      parent.appendChild(del);
    } else if (token.startsWith("==") && token.endsWith("==")) {
      const mark = document.createElement("span");
      mark.className = "cm-lp-highlight";
      mark.textContent = token.slice(2, -2);
      parent.appendChild(mark);
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      const em = document.createElement("em");
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    } else if (match[2] !== undefined) {
      const linkSpan = document.createElement("span");
      linkSpan.className = "cm-lp-table-link";
      linkSpan.textContent = match[2];
      if (match[3]) {
        const href = match[3].trim();
        linkSpan.title = href;
        linkSpan.dataset.linkHref = href;
      }
      parent.appendChild(linkSpan);
    } else {
      parent.appendChild(document.createTextNode(token));
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

interface MenuAction {
  kind?: "item" | "separator";
  label?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

let activeFloatingMenuCleanup: (() => void) | null = null;

function closeActiveFloatingTableMenu(): void {
  if (activeFloatingMenuCleanup) {
    const cleanup = activeFloatingMenuCleanup;
    activeFloatingMenuCleanup = null;
    cleanup();
  }
}

/**
 * Mount a table action popover directly on `document.body` using `position: fixed`
 * so it is never clipped by the table scroll container and never stretches short tables.
 */
function openFloatingTableMenu(
  anchorX: number,
  anchorY: number,
  actions: MenuAction[],
): void {
  closeActiveFloatingTableMenu();
  if (typeof document === "undefined") {
    return;
  }

  const menu = document.createElement("div");
  menu.className = "cm-lp-table-floating-menu";
  menu.setAttribute("role", "menu");

  for (const action of actions) {
    if (action.kind === "separator") {
      const sep = document.createElement("div");
      sep.className = "cm-lp-table-floating-sep";
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cm-lp-table-floating-item${action.danger ? " is-danger" : ""}`;
    btn.textContent = action.label ?? "";
    btn.disabled = Boolean(action.disabled);
    btn.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
    });
    btn.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      closeActiveFloatingTableMenu();
      action.onSelect?.();
    });
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const margin = 8;
  const maxX = Math.max(margin, window.innerWidth - rect.width - margin);
  const maxY = Math.max(margin, window.innerHeight - rect.height - margin);
  const clampedX = Math.min(Math.max(margin, anchorX), maxX);
  const clampedY = Math.min(Math.max(margin, anchorY), maxY);
  menu.style.setProperty("--menu-x", `${Math.round(clampedX)}px`);
  menu.style.setProperty("--menu-y", `${Math.round(clampedY)}px`);

  const onOutsideMouseDown = (evt: MouseEvent) => {
    if (evt.target instanceof Node && !menu.contains(evt.target)) {
      closeActiveFloatingTableMenu();
    }
  };
  const onKeyDown = (evt: KeyboardEvent) => {
    if (evt.key === "Escape") {
      evt.preventDefault();
      closeActiveFloatingTableMenu();
    }
  };
  const onDismiss = () => {
    closeActiveFloatingTableMenu();
  };

  document.addEventListener("mousedown", onOutsideMouseDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onDismiss, true);
  window.addEventListener("blur", onDismiss);

  activeFloatingMenuCleanup = () => {
    menu.remove();
    document.removeEventListener("mousedown", onOutsideMouseDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onDismiss, true);
    window.removeEventListener("blur", onDismiss);
  };
}

function createMenuTrigger(
  symbol: string,
  title: string,
  className: string,
  buildActions: () => MenuAction[],
): HTMLButtonElement {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = className;
  trigger.title = title;
  trigger.setAttribute("aria-label", title);
  trigger.textContent = symbol;

  trigger.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = trigger.getBoundingClientRect();
    openFloatingTableMenu(rect.left, rect.bottom + 4, buildActions());
  });

  return trigger;
}

class MarkdownTableWidget extends WidgetType {
  private readonly locale: SupportedLocale;

  constructor(
    private readonly raw: string,
    private readonly parsed: ParsedMarkdownTable,
    private readonly tableFrom: number,
    private readonly tableTo: number,
    private readonly interactive: boolean,
  ) {
    super();
    this.locale = getActiveLocale();
  }

  eq(other: MarkdownTableWidget): boolean {
    return (
      other.raw === this.raw &&
      other.tableFrom === this.tableFrom &&
      other.tableTo === this.tableTo &&
      other.interactive === this.interactive &&
      other.locale === this.locale
    );
  }

  destroy(): void {
    closeActiveFloatingTableMenu();
  }

  private commitTable(view: EditorView, next: ParsedMarkdownTable): void {
    const serialized = serializeMarkdownTable(next);
    if (serialized === this.raw) {
      return;
    }
    view.dispatch({
      changes: {
        from: this.tableFrom,
        to: this.tableTo,
        insert: serialized,
      },
    });
  }

  private openRawMarkdown(view: EditorView): void {
    closeActiveFloatingTableMenu();
    view.dispatch({
      effects: setRawTableRangeEffect.of({
        from: this.tableFrom,
        to: this.tableTo,
      }),
      selection: { anchor: this.tableFrom },
      scrollIntoView: true,
    });
    view.focus();
  }

  private mountCellEditor(
    view: EditorView,
    cellEl: HTMLElement,
    rowIdx: number,
    colIdx: number,
    initialText: string,
  ): void {
    if (cellEl.dataset.editing === "true") {
      return;
    }
    closeActiveFloatingTableMenu();
    cellEl.dataset.editing = "true";
    const parentCell = cellEl.closest("td, th");
    parentCell?.classList.add("is-cell-editing");

    cellEl.contentEditable = "true";
    cellEl.classList.add("is-editing-inline");
    cellEl.textContent = initialText;

    let finished = false;
    const onMouseDown = (e: MouseEvent) => {
      e.stopPropagation();
    };
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const plain = e.clipboardData?.getData("text/plain") ?? "";
      if (!plain) {
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
        cellEl.textContent = (cellEl.textContent ?? "") + plain;
        return;
      }
      selection.deleteFromDocument();
      const textNode = document.createTextNode(plain.replace(/\r?\n/g, " "));
      const range = selection.getRangeAt(0);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    };
    const onBlur = () => {
      finish(true);
    };

    const finish = (save: boolean) => {
      if (finished) {
        return;
      }
      finished = true;
      cellEl.removeEventListener("mousedown", onMouseDown);
      cellEl.removeEventListener("paste", onPaste);
      cellEl.removeEventListener("keydown", onKeyDown);
      cellEl.removeEventListener("blur", onBlur);
      cellEl.contentEditable = "false";
      cellEl.removeAttribute("contenteditable");
      cellEl.classList.remove("is-editing-inline");
      delete cellEl.dataset.editing;
      parentCell?.classList.remove("is-cell-editing");

      if (save) {
        const nextValue = (cellEl.textContent ?? "").replace(/\u00a0/g, " ");
        if (nextValue.trim() !== initialText.trim()) {
          this.commitTable(
            view,
            updateTableCell(this.parsed, rowIdx, colIdx, nextValue),
          );
          return;
        }
      }
      cellEl.textContent = "";
      appendInlineMarkdown(cellEl, initialText, this.interactive, (cbIdx) => {
        if (!this.interactive) {
          return;
        }
        const updated = toggleTableCellCheckbox(initialText, cbIdx);
        this.commitTable(
          view,
          updateTableCell(this.parsed, rowIdx, colIdx, updated),
        );
      });
    };

    cellEl.addEventListener("mousedown", onMouseDown);
    cellEl.addEventListener("paste", onPaste);
    cellEl.addEventListener("keydown", onKeyDown);
    cellEl.addEventListener("blur", onBlur);

    cellEl.focus();
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(cellEl);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  toDOM(view: EditorView): HTMLElement {
    const shell = document.createElement("div");
    shell.className = `cm-lp-table-shell${this.interactive ? " is-editable" : ""}`;

    if (this.interactive) {
      const topBar = document.createElement("div");
      topBar.className = "cm-lp-table-top-bar";

      const rawBtn = document.createElement("button");
      rawBtn.type = "button";
      rawBtn.className = "cm-lp-table-raw-btn";
      rawBtn.textContent = "</>";
      rawBtn.title = t("editor.table.editMarkdown");
      rawBtn.setAttribute("aria-label", t("editor.table.editMarkdown"));
      rawBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      rawBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openRawMarkdown(view);
      });

      topBar.appendChild(rawBtn);
      shell.appendChild(topBar);
    }

    const bodyRowLayout = document.createElement("div");
    bodyRowLayout.className = "cm-lp-table-main-row";

    const wrapper = document.createElement("div");
    wrapper.className = "cm-lp-table-wrap";

    const table = document.createElement("table");
    table.className = "cm-lp-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    this.parsed.headers.forEach((cellText, colIdx) => {
      const th = document.createElement("th");
      const align = this.parsed.alignments[colIdx] ?? "left";
      th.className = `cm-lp-table-cell cm-lp-align-${align}`;

      const cellInner = document.createElement("div");
      cellInner.className = "cm-lp-table-cell-inner";

      const contentSpan = document.createElement("div");
      contentSpan.className = "cm-lp-table-cell-content";
      appendInlineMarkdown(contentSpan, cellText, this.interactive, (cbIdx) => {
        if (!this.interactive) {
          return;
        }
        const updated = toggleTableCellCheckbox(cellText, cbIdx);
        this.commitTable(view, updateTableCell(this.parsed, -1, colIdx, updated));
      });
      cellInner.appendChild(contentSpan);

      if (this.interactive) {
        const buildColActions = (): MenuAction[] => [
          {
            label: t("editor.table.alignLeft"),
            onSelect: () =>
              this.commitTable(
                view,
                setTableColumnAlignment(this.parsed, colIdx, "left"),
              ),
          },
          {
            label: t("editor.table.alignCenter"),
            onSelect: () =>
              this.commitTable(
                view,
                setTableColumnAlignment(this.parsed, colIdx, "center"),
              ),
          },
          {
            label: t("editor.table.alignRight"),
            onSelect: () =>
              this.commitTable(
                view,
                setTableColumnAlignment(this.parsed, colIdx, "right"),
              ),
          },
          { kind: "separator" },
          {
            label: t("editor.table.insertColLeft"),
            onSelect: () =>
              this.commitTable(view, addTableColumn(this.parsed, colIdx)),
          },
          {
            label: t("editor.table.insertColRight"),
            onSelect: () =>
              this.commitTable(view, addTableColumn(this.parsed, colIdx + 1)),
          },
          {
            label: t("editor.table.insertCheckbox"),
            disabled: hasTableCellCheckbox(cellText),
            onSelect: () =>
              this.commitTable(
                view,
                updateTableCell(
                  this.parsed,
                  -1,
                  colIdx,
                  insertTableCellCheckbox(cellText),
                ),
              ),
          },
          {
            label: t("editor.table.deleteCheckbox"),
            disabled: !hasTableCellCheckbox(cellText),
            onSelect: () =>
              this.commitTable(
                view,
                updateTableCell(
                  this.parsed,
                  -1,
                  colIdx,
                  removeTableCellCheckbox(cellText),
                ),
              ),
          },
          { kind: "separator" },
          {
            label: t("editor.table.deleteColumn"),
            danger: true,
            disabled: this.parsed.headers.length <= 1,
            onSelect: () =>
              this.commitTable(view, deleteTableColumn(this.parsed, colIdx)),
          },
        ];

        const colMenu = createMenuTrigger(
          "⋯",
          t("editor.table.columnOptions"),
          "cm-lp-table-grip-btn",
          buildColActions,
        );
        cellInner.appendChild(colMenu);

        th.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openFloatingTableMenu(e.clientX, e.clientY, buildColActions());
        });

        th.addEventListener("click", (e) => {
          const target = e.target instanceof HTMLElement ? e.target : null;
          if (
            target?.closest("button") ||
            target?.closest("input") ||
            target?.closest("[data-link-href]")
          ) {
            return;
          }
          e.stopPropagation();
          this.mountCellEditor(view, contentSpan, -1, colIdx, cellText);
        });
      }

      th.appendChild(cellInner);
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    this.parsed.rows.forEach((rowCells, rowIdx) => {
      const tr = document.createElement("tr");
      rowCells.forEach((cellText, colIdx) => {
        const td = document.createElement("td");
        const align = this.parsed.alignments[colIdx] ?? "left";
        td.className = `cm-lp-table-cell cm-lp-align-${align}`;

        const cellInner = document.createElement("div");
        cellInner.className = "cm-lp-table-cell-inner";

        const buildCellRowActions = (): MenuAction[] => [
          {
            label: t("editor.table.insertCheckbox"),
            disabled: hasTableCellCheckbox(cellText),
            onSelect: () =>
              this.commitTable(
                view,
                updateTableCell(
                  this.parsed,
                  rowIdx,
                  colIdx,
                  insertTableCellCheckbox(cellText),
                ),
              ),
          },
          {
            label: t("editor.table.deleteCheckbox"),
            disabled: !hasTableCellCheckbox(cellText),
            onSelect: () =>
              this.commitTable(
                view,
                updateTableCell(
                  this.parsed,
                  rowIdx,
                  colIdx,
                  removeTableCellCheckbox(cellText),
                ),
              ),
          },
          { kind: "separator" },
          {
            label: t("editor.table.insertRowAbove"),
            onSelect: () =>
              this.commitTable(view, addTableRow(this.parsed, rowIdx)),
          },
          {
            label: t("editor.table.insertRowBelow"),
            onSelect: () =>
              this.commitTable(view, addTableRow(this.parsed, rowIdx + 1)),
          },
          { kind: "separator" },
          {
            label: t("editor.table.editMarkdown"),
            onSelect: () => this.openRawMarkdown(view),
          },
          {
            label: t("editor.table.deleteRow"),
            danger: true,
            onSelect: () =>
              this.commitTable(view, deleteTableRow(this.parsed, rowIdx)),
          },
        ];

        if (this.interactive && colIdx === 0) {
          const rowMenu = createMenuTrigger(
            "⋮",
            t("editor.table.rowOptions"),
            "cm-lp-table-grip-btn cm-lp-table-row-grip",
            buildCellRowActions,
          );
          cellInner.appendChild(rowMenu);
        }

        const contentSpan = document.createElement("div");
        contentSpan.className = "cm-lp-table-cell-content";
        appendInlineMarkdown(contentSpan, cellText, this.interactive, (cbIdx) => {
          if (!this.interactive) {
            return;
          }
          const updated = toggleTableCellCheckbox(cellText, cbIdx);
          this.commitTable(
            view,
            updateTableCell(this.parsed, rowIdx, colIdx, updated),
          );
        });
        cellInner.appendChild(contentSpan);

        if (this.interactive) {
          td.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openFloatingTableMenu(e.clientX, e.clientY, buildCellRowActions());
          });

          td.addEventListener("click", (e) => {
            const target = e.target instanceof HTMLElement ? e.target : null;
            if (
              target?.closest("button") ||
              target?.closest("input") ||
              target?.closest("[data-link-href]")
            ) {
              return;
            }
            e.stopPropagation();
            this.mountCellEditor(view, contentSpan, rowIdx, colIdx, cellText);
          });
        }

        td.appendChild(cellInner);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrapper.appendChild(table);
    bodyRowLayout.appendChild(wrapper);

    if (this.interactive) {
      const colZone = document.createElement("div");
      colZone.className = "cm-lp-table-add-col-zone";

      const addColBtn = document.createElement("button");
      addColBtn.type = "button";
      addColBtn.className = "cm-lp-table-add-icon-btn";
      addColBtn.title = t("editor.table.addColumn");
      addColBtn.setAttribute("aria-label", t("editor.table.addColumn"));
      addColBtn.textContent = "+";
      addColBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      addColBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.commitTable(view, addTableColumn(this.parsed));
      });
      colZone.appendChild(addColBtn);
      bodyRowLayout.appendChild(colZone);
    }

    shell.appendChild(bodyRowLayout);

    if (this.interactive) {
      const rowZone = document.createElement("div");
      rowZone.className = "cm-lp-table-add-row-zone";

      const addRowBtn = document.createElement("button");
      addRowBtn.type = "button";
      addRowBtn.className = "cm-lp-table-add-icon-btn";
      addRowBtn.title = t("editor.table.addRow");
      addRowBtn.setAttribute("aria-label", t("editor.table.addRow"));
      addRowBtn.textContent = "+";
      addRowBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      addRowBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.commitTable(view, addTableRow(this.parsed));
      });
      rowZone.appendChild(addRowBtn);
      shell.appendChild(rowZone);
    }

    return shell;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function buildTableDecorations(
  state: EditorState,
  mode: EditorMode,
): DecorationSet {
  if (mode === "source") {
    return Decoration.none;
  }
  const alwaysRender = mode === "reading";
  const decos: Range<Decoration>[] = [];
  const doc = state.doc;

  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "Table") {
        return;
      }
      if (!alwaysRender && isTableInRawMode(state, node.from, node.to)) {
        return false;
      }
      const raw = doc.sliceString(node.from, node.to);
      const parsed = parseMarkdownTable(raw);
      if (!parsed) {
        return false;
      }
      decos.push(
        Decoration.replace({
          widget: new MarkdownTableWidget(
            raw,
            parsed,
            node.from,
            node.to,
            mode === "live",
          ),
          block: true,
        }).range(node.from, node.to),
      );
      return false;
    },
  });

  return Decoration.set(decos, true);
}

export function createTablePreviewExtension(mode: EditorMode): Extension {
  if (mode === "source") {
    return [];
  }
  const tableField = StateField.define<DecorationSet>({
    create(state) {
      return buildTableDecorations(state, mode);
    },
    update(prev, tr) {
      const rawChanged =
        tr.state.field(rawTableRangeField, false) !==
        tr.startState.field(rawTableRangeField, false);
      if (
        tr.docChanged ||
        rawChanged ||
        syntaxTree(tr.state) !== syntaxTree(tr.startState)
      ) {
        return buildTableDecorations(tr.state, mode);
      }
      return prev;
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  return [rawTableRangeField, tableField];
}
