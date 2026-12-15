import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  type Range,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view";
import type { EditorMode } from "./livePreview";

type TableAlignment = "left" | "center" | "right";

interface ParsedMarkdownTable {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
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

const INLINE_TOKEN_RE =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|(?<!\w)__[^_\n]+__(?!\w)|~~[^~\n]+~~|==[^=\n]+==|\*[^*\n]+\*|(?<!\w)_[^_\n]+_(?!\w)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))/g;

function appendInlineMarkdown(parent: HTMLElement, text: string): void {
  INLINE_TOKEN_RE.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(
        document.createTextNode(text.slice(lastIndex, match.index)),
      );
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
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

class MarkdownTableWidget extends WidgetType {
  constructor(
    private readonly raw: string,
    private readonly parsed: ParsedMarkdownTable,
    private readonly tableFrom: number,
    private readonly interactive: boolean,
  ) {
    super();
  }

  eq(other: MarkdownTableWidget): boolean {
    return (
      other.raw === this.raw &&
      other.tableFrom === this.tableFrom &&
      other.interactive === this.interactive
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "cm-lp-table-wrap";

    const table = document.createElement("table");
    table.className = "cm-lp-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    headerRow.dataset.tableLineOffset = "0";
    this.parsed.headers.forEach((cellText, colIdx) => {
      const th = document.createElement("th");
      const align = this.parsed.alignments[colIdx] ?? "left";
      th.className = `cm-lp-table-cell cm-lp-align-${align}`;
      appendInlineMarkdown(th, cellText);
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    if (this.parsed.rows.length > 0) {
      const tbody = document.createElement("tbody");
      this.parsed.rows.forEach((rowCells, rowIdx) => {
        const tr = document.createElement("tr");
        // Line 0 is header, line 1 is delimiter, body starts at line 2
        tr.dataset.tableLineOffset = String(rowIdx + 2);
        rowCells.forEach((cellText, colIdx) => {
          const td = document.createElement("td");
          const align = this.parsed.alignments[colIdx] ?? "left";
          td.className = `cm-lp-table-cell cm-lp-align-${align}`;
          appendInlineMarkdown(td, cellText);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
    }

    if (this.interactive) {
      wrapper.classList.add("is-editable");
      wrapper.addEventListener("mousedown", (e) => {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (
          e.button === 0 &&
          !e.ctrlKey &&
          !e.metaKey &&
          target?.closest("[data-link-href]")
        ) {
          return;
        }
        e.preventDefault();
        const tr = target?.closest<HTMLTableRowElement>("tr");
        const offsetRaw = Number.parseInt(
          tr?.dataset.tableLineOffset ?? "0",
          10,
        );
        const startLineNo = view.state.doc.lineAt(this.tableFrom).number;
        const targetLineNo = Math.min(
          view.state.doc.lines,
          startLineNo + (Number.isFinite(offsetRaw) ? offsetRaw : 0),
        );
        const targetPos = view.state.doc.line(targetLineNo).from;
        view.dispatch({
          selection: { anchor: targetPos },
          scrollIntoView: true,
        });
        view.focus();
      });
    }

    wrapper.appendChild(table);
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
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
      if (!alwaysRender && selectionTouchesRange(state, node.from, node.to)) {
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
  return StateField.define<DecorationSet>({
    create(state) {
      return buildTableDecorations(state, mode);
    },
    update(prev, tr) {
      if (
        tr.docChanged ||
        syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
        (mode === "live" && tr.selection !== null)
      ) {
        return buildTableDecorations(tr.state, mode);
      }
      return prev;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}
