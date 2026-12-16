export type FrontmatterValueKind = "text" | "number" | "boolean" | "list";

export interface FrontmatterProperty {
  key: string;
  kind: FrontmatterValueKind;
  value: string | number | boolean | string[];
  /** Line range inside the frontmatter inner lines (inclusive, 0-based). */
  startLine: number;
  endLine: number;
}

interface ParsedFrontmatter {
  hasFrontmatter: boolean;
  /** End character offset in the full document (right after closing fence newline if present). */
  blockEndOffset: number;
  /** Number of document lines occupied by the frontmatter block (0 if none). */
  blockLineCount: number;
  innerLines: string[];
  closingFence: string;
  newline: "\n" | "\r\n";
  properties: FrontmatterProperty[];
}

interface OutlineHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  lineNumber: number;
  offset: number;
}

interface NoteStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  lines: number;
  readingMinutes: number;
}

const PROPERTY_KEY_RE = /^[A-Za-z0-9_-]+$/;
const TOP_LEVEL_KEY_LINE_RE = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/;
const YAML_COMMENT_LINE_RE = /^[ \t]*#/;
const YAML_INDENTED_LINE_RE = /^[ \t]+\S/;
const BLOCK_LIST_ITEM_RE = /^[ \t]+-[ \t]+(.*)$/;
const STRICT_NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const ATX_HEADING_RE = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})/;

/**
 * Validates that inner lines between top-of-file `---` fences actually form
 * YAML frontmatter (at least one `key:` entry and no bare prose lines) so two
 * Markdown horizontal rules wrapping normal text are never misclassified.
 */
export function isValidFrontmatterInnerLines(
  innerLines: readonly string[],
): boolean {
  let hasKeyLine = false;
  for (const line of innerLines) {
    if (!line.trim()) {
      continue;
    }
    if (TOP_LEVEL_KEY_LINE_RE.test(line)) {
      hasKeyLine = true;
      continue;
    }
    if (YAML_COMMENT_LINE_RE.test(line) || YAML_INDENTED_LINE_RE.test(line)) {
      continue;
    }
    return false;
  }
  return hasKeyLine;
}

function detectNewline(content: string): "\n" | "\r\n" {
  return content.includes("\r\n") ? "\r\n" : "\n";
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
  }
  return trimmed;
}

function needsYamlQuoting(value: string): boolean {
  if (!value) {
    return false;
  }
  if (value !== value.trim()) {
    return true;
  }
  const lower = value.toLowerCase();
  if (
    lower === "true" ||
    lower === "false" ||
    lower === "null" ||
    lower === "~" ||
    STRICT_NUMBER_RE.test(value)
  ) {
    return true;
  }
  if (/[:#[\]{}&*!|>'"%@`?,]/.test(value)) {
    return true;
  }
  return false;
}

function formatYamlScalar(value: string): string {
  const clean = value.replace(/\r?\n/g, " ");
  if (!clean) {
    return '""';
  }
  if (needsYamlQuoting(clean)) {
    const escaped = clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return clean;
}

function parseInlineYamlList(raw: string): string[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return null;
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) {
    return [];
  }
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < inner.length) {
        current += inner[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      const cleaned = current.trim();
      if (cleaned) {
        items.push(cleaned);
      }
      current = "";
      continue;
    }
    current += ch;
  }
  const trailing = current.trim();
  if (trailing) {
    items.push(trailing);
  }
  return items;
}

function formatPropertyLines(
  key: string,
  kind: FrontmatterValueKind,
  value: string | number | boolean | string[],
): string[] {
  if (kind === "boolean") {
    return [`${key}: ${Boolean(value) ? "true" : "false"}`];
  }
  if (kind === "number") {
    const numeric = typeof value === "number" ? value : Number(value);
    return [`${key}: ${Number.isFinite(numeric) ? String(numeric) : "0"}`];
  }
  if (kind === "list") {
    const items = Array.isArray(value)
      ? value.map((item) => item.trim()).filter(Boolean)
      : String(value)
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
    if (items.length === 0) {
      return [`${key}: []`];
    }
    return [
      `${key}:`,
      ...items.map((item) => `  - ${formatYamlScalar(item)}`),
    ];
  }
  const text = String(value);
  return [`${key}: ${text === "" ? '""' : formatYamlScalar(text)}`];
}

export function isValidFrontmatterKey(key: string): boolean {
  return PROPERTY_KEY_RE.test(key.trim());
}

export function parseFrontmatter(content: string): ParsedFrontmatter {
  const newline = detectNewline(content);
  const emptyResult: ParsedFrontmatter = {
    hasFrontmatter: false,
    blockEndOffset: 0,
    blockLineCount: 0,
    innerLines: [],
    closingFence: "---",
    newline,
    properties: [],
  };

  if (!content.startsWith("---")) {
    return emptyResult;
  }

  // Split preserving exact offsets for each line
  const rawLines = content.split(/\r?\n/);
  if (!/^---[ \t]*$/.test(rawLines[0] ?? "")) {
    return emptyResult;
  }

  let closingLineIdx = -1;
  for (let i = 1; i < rawLines.length; i++) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(rawLines[i])) {
      closingLineIdx = i;
      break;
    }
  }

  if (closingLineIdx === -1) {
    return emptyResult;
  }

  const innerLines = rawLines.slice(1, closingLineIdx);
  if (!isValidFrontmatterInnerLines(innerLines)) {
    return emptyResult;
  }
  const closingFence = rawLines[closingLineIdx].trim() === "..." ? "..." : "---";

  // Calculate exact byte/char end offset of the closing fence line (+ its trailing newline)
  let blockEndOffset = 0;
  for (let i = 0; i <= closingLineIdx; i++) {
    blockEndOffset += rawLines[i].length;
    if (blockEndOffset < content.length) {
      if (content.startsWith("\r\n", blockEndOffset)) {
        blockEndOffset += 2;
      } else if (content[blockEndOffset] === "\n") {
        blockEndOffset += 1;
      }
    }
  }

  const properties: FrontmatterProperty[] = [];
  let i = 0;
  while (i < innerLines.length) {
    const line = innerLines[i];
    const match = TOP_LEVEL_KEY_LINE_RE.exec(line);
    if (!match) {
      i += 1;
      continue;
    }
    const key = match[1];
    const rawRest = match[2].trim();
    const startLine = i;
    let endLine = i;

    if (rawRest === "") {
      // Check for indented block list items (`  - value`) or nested lines
      const listItems: string[] = [];
      let hasOnlyListItems = true;
      let j = i + 1;
      while (j < innerLines.length) {
        const nextLine = innerLines[j];
        if (!nextLine.trim()) {
          break;
        }
        const listMatch = BLOCK_LIST_ITEM_RE.exec(nextLine);
        if (listMatch) {
          listItems.push(unquoteYamlScalar(listMatch[1]));
          endLine = j;
          j += 1;
          continue;
        }
        if (/^[ \t]+/.test(nextLine)) {
          hasOnlyListItems = false;
          endLine = j;
          j += 1;
          continue;
        }
        break;
      }

      if (listItems.length > 0 && hasOnlyListItems) {
        properties.push({
          key,
          kind: "list",
          value: listItems,
          startLine,
          endLine,
        });
      } else if (endLine === startLine) {
        properties.push({
          key,
          kind: "text",
          value: "",
          startLine,
          endLine,
        });
      }
      i = endLine + 1;
      continue;
    }

    const inlineList = parseInlineYamlList(rawRest);
    if (inlineList !== null) {
      properties.push({
        key,
        kind: "list",
        value: inlineList,
        startLine,
        endLine,
      });
      i += 1;
      continue;
    }

    const lower = rawRest.toLowerCase();
    if (lower === "true" || lower === "false") {
      properties.push({
        key,
        kind: "boolean",
        value: lower === "true",
        startLine,
        endLine,
      });
      i += 1;
      continue;
    }

    if (STRICT_NUMBER_RE.test(rawRest)) {
      properties.push({
        key,
        kind: "number",
        value: Number(rawRest),
        startLine,
        endLine,
      });
      i += 1;
      continue;
    }

    properties.push({
      key,
      kind: "text",
      value: unquoteYamlScalar(rawRest),
      startLine,
      endLine,
    });
    i += 1;
  }

  return {
    hasFrontmatter: true,
    blockEndOffset,
    blockLineCount: closingLineIdx + 1,
    innerLines,
    closingFence,
    newline,
    properties,
  };
}

function rebuildWithFrontmatterLines(
  content: string,
  parsed: ParsedFrontmatter,
  nextInnerLines: string[],
): string {
  const nl = parsed.newline;
  const body = parsed.hasFrontmatter
    ? content.slice(parsed.blockEndOffset)
    : content;

  const hasNonBlank = nextInnerLines.some((line) => line.trim().length > 0);
  if (!hasNonBlank) {
    // Strip empty frontmatter block and any single leading blank separator line
    if (body.startsWith(nl)) {
      return body.slice(nl.length);
    }
    return body;
  }

  const block = ["---", ...nextInnerLines, parsed.closingFence].join(nl);
  if (!body) {
    return `${block}${nl}`;
  }
  if (!parsed.hasFrontmatter) {
    return `${block}${nl}${nl}${body}`;
  }
  return `${block}${nl}${body}`;
}

export function upsertFrontmatterProperty(
  content: string,
  rawKey: string,
  kind: FrontmatterValueKind,
  value: string | number | boolean | string[],
): string {
  const key = rawKey.trim();
  if (!isValidFrontmatterKey(key)) {
    return content;
  }
  const parsed = parseFrontmatter(content);
  const formatted = formatPropertyLines(key, kind, value);
  const nextLines = [...parsed.innerLines];
  const existing = parsed.properties.find((prop) => prop.key === key);

  if (existing) {
    nextLines.splice(
      existing.startLine,
      existing.endLine - existing.startLine + 1,
      ...formatted,
    );
  } else {
    nextLines.push(...formatted);
  }

  return rebuildWithFrontmatterLines(content, parsed, nextLines);
}

export function removeFrontmatterProperty(
  content: string,
  rawKey: string,
): string {
  const key = rawKey.trim();
  const parsed = parseFrontmatter(content);
  if (!parsed.hasFrontmatter) {
    return content;
  }
  const existing = parsed.properties.find((prop) => prop.key === key);
  if (!existing) {
    return content;
  }
  const nextLines = [...parsed.innerLines];
  nextLines.splice(
    existing.startLine,
    existing.endLine - existing.startLine + 1,
  );
  return rebuildWithFrontmatterLines(content, parsed, nextLines);
}

function stripInlineMarkdownForHeading(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__|~~|==)([^*_~=]+)\1/g, "$2")
    .replace(/(?<!\w)([*_])([^*_]+)\1(?!\w)/g, "$2")
    .trim();
}

/**
 * Extracts ATX headings (`#`..`######`) in document order while skipping YAML
 * frontmatter and fenced code blocks.
 */
export function extractMarkdownOutline(
  content: string,
  parsedFrontmatter?: ParsedFrontmatter,
): OutlineHeading[] {
  if (!content) {
    return [];
  }
  const fm = parsedFrontmatter ?? parseFrontmatter(content);
  const lines = content.split(/\r?\n/);
  const headings: OutlineHeading[] = [];

  let offset = 0;
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    offset += line.length;
    if (offset < content.length) {
      offset += content.startsWith("\r\n", offset) ? 2 : 1;
    }

    if (i < fm.blockLineCount) {
      continue;
    }

    if (activeFenceChar !== null) {
      const trimmed = line.trim();
      if (
        trimmed.length >= activeFenceLen &&
        trimmed.startsWith(activeFenceChar.repeat(activeFenceLen)) &&
        [...trimmed].every((ch) => ch === activeFenceChar)
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      activeFenceChar = marker[0] as "`" | "~";
      activeFenceLen = marker.length;
      continue;
    }

    const headingMatch = ATX_HEADING_RE.exec(line);
    if (!headingMatch) {
      continue;
    }
    const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
    const text = stripInlineMarkdownForHeading(headingMatch[2]);
    if (!text) {
      continue;
    }
    headings.push({
      level,
      text,
      lineNumber: i + 1,
      offset: lineStart,
    });
  }

  return headings;
}

/**
 * Computes live word/character/line/reading-time counts on the note body
 * (excluding YAML frontmatter metadata from word and character totals).
 */
export function computeNoteStats(
  content: string,
  parsedFrontmatter?: ParsedFrontmatter,
): NoteStats {
  const lines = content.length === 0 ? 0 : content.split(/\r?\n/).length;
  const fm = parsedFrontmatter ?? parseFrontmatter(content);
  const body = fm.hasFrontmatter
    ? content.slice(fm.blockEndOffset)
    : content;

  const trimmed = body.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
  const characters = body.length;
  const charactersNoSpaces = body.replace(/\s+/g, "").length;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));

  return {
    words,
    characters,
    charactersNoSpaces,
    lines,
    readingMinutes,
  };
}
