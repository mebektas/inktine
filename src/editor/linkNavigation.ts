import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { parentRelativePath } from "../lib/relativePath";

export type ResolvedLinkTarget =
  | { kind: "external"; url: string }
  | { kind: "relative"; relativePath: string }
  | { kind: "tag"; tag: string }
  | {
      kind: "wikilink";
      rawTarget: string;
      heading: string | null;
      sourcePath: string;
    };

export const BARE_URL_RE = /\b(?:https?:\/\/|mailto:)[^\s<>]+/g;

const TRAILING_PUNCT_RE = /[.,;:!?]+$/;
const SAFE_EXTERNAL_RE = /^(?:https?:\/\/[^/\s][^\s]*|mailto:[^\s]+)$/i;
const WWW_EXTERNAL_RE = /^www\.[^\s]+\.[^\s]+$/i;
const ANY_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function trimBareUrlMatch(raw: string): string {
  let clean = raw.replace(TRAILING_PUNCT_RE, "");
  // Trim unbalanced trailing closing delimiters when URLs sit inside `(...)` or `[...]`.
  while (clean.endsWith(")") || clean.endsWith("]") || clean.endsWith("}")) {
    const close = clean[clean.length - 1];
    const open = close === ")" ? "(" : close === "]" ? "[" : "{";
    const opens = clean.split(open).length - 1;
    const closes = clean.split(close).length - 1;
    if (closes > opens) {
      clean = clean.slice(0, -1).replace(TRAILING_PUNCT_RE, "");
    } else {
      break;
    }
  }
  return clean;
}

function parseDestinationFromLinkParens(rawInsideParens: string): string | null {
  const trimmed = rawInsideParens.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith("<")) {
    const closeAngle = trimmed.indexOf(">");
    if (closeAngle > 1) {
      return trimmed.slice(1, closeAngle).trim();
    }
    return null;
  }
  const spaceIdx = trimmed.search(/\s/);
  return spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
}

interface ExtractedLinkSpan {
  target: string;
  from: number;
  to: number;
}

/**
 * Resolves a Markdown link target and its document span (`[label](url)`,
 * `<autolink>`, or bare `https://...` / `mailto:...` URL) at offset `pos`.
 */
export function extractLinkSpanAtPos(
  state: EditorState,
  pos: number,
): ExtractedLinkSpan | null {
  const doc = state.doc;
  const clamped = Math.max(0, Math.min(pos, doc.length));
  const tree = syntaxTree(state);

  const candidates = [
    tree.resolveInner(clamped, -1),
    tree.resolveInner(clamped, 1),
  ];

  for (const leaf of candidates) {
    let cur: typeof leaf | null = leaf;
    while (cur) {
      if (cur.name === "FencedCode" || cur.name === "InlineCode") {
        return null;
      }
      if (cur.name === "Link") {
        const marks = cur.getChildren("LinkMark");
        if (marks.length === 4) {
          const openBracket = marks[0];
          const closeBracket = marks[1];
          const openParen = marks[2];
          const closeParen = marks[3];
          const isInlineLink =
            doc.sliceString(openBracket.from, openBracket.to) === "[" &&
            doc.sliceString(closeBracket.from, closeBracket.to) === "]" &&
            doc.sliceString(openParen.from, openParen.to) === "(" &&
            doc.sliceString(closeParen.from, closeParen.to) === ")";
          if (isInlineLink) {
            const urlNode = cur.getChild("URL");
            let target: string | null = null;
            if (urlNode) {
              const urlText = doc.sliceString(urlNode.from, urlNode.to).trim();
              target =
                urlText.startsWith("<") && urlText.endsWith(">")
                  ? urlText.slice(1, -1).trim() || null
                  : urlText || null;
            } else {
              target = parseDestinationFromLinkParens(
                doc.sliceString(openParen.to, closeParen.from),
              );
            }
            if (target) {
              return { target, from: cur.from, to: cur.to };
            }
          }
        }
      }
      if (cur.name === "Autolink" || cur.name === "URL") {
        // If this `URL` sits inside a `Link` or `Autolink`, defer to the parent
        // so the returned span covers the full `[label](url)` or `<url>` token.
        if (
          cur.name === "URL" &&
          (cur.parent?.name === "Link" || cur.parent?.name === "Autolink")
        ) {
          cur = cur.parent;
          continue;
        }
        const raw = doc.sliceString(cur.from, cur.to).trim();
        const target =
          raw.startsWith("<") && raw.endsWith(">")
            ? raw.slice(1, -1).trim() || null
            : raw || null;
        if (target) {
          return { target, from: cur.from, to: cur.to };
        }
      }
      cur = cur.parent;
    }
  }

  // Fallback: detect bare `https://...`, `http://...`, or `mailto:...` on the line
  const line = doc.lineAt(clamped);
  const col = clamped - line.from;
  BARE_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BARE_URL_RE.exec(line.text)) !== null) {
    const clean = trimBareUrlMatch(match[0]);
    const start = match.index;
    const end = start + clean.length;
    if (clean.length > 0 && col >= start && col <= end) {
      return {
        target: clean,
        from: line.from + start,
        to: line.from + end,
      };
    }
  }

  return null;
}

export function extractLinkTargetAtPos(
  state: EditorState,
  pos: number,
): string | null {
  return extractLinkSpanAtPos(state, pos)?.target ?? null;
}

export function resolveRelativeVaultLink(
  rawPath: string,
  currentNotePath: string,
): string | null {
  const withoutFragment = rawPath.split("#")[0]?.split("?")[0]?.trim() ?? "";
  if (!withoutFragment) {
    return null;
  }

  let decoded = withoutFragment;
  try {
    decoded = decodeURIComponent(withoutFragment);
  } catch {
    decoded = withoutFragment;
  }

  const normalized = decoded.replace(/\\/g, "/");
  if (
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    return null;
  }

  const baseDir = parentRelativePath(currentNotePath);
  const stack = baseDir ? baseDir.split("/").filter(Boolean) : [];

  for (const segment of normalized.split("/")) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length === 0) {
        return null;
      }
      stack.pop();
      continue;
    }
    stack.push(segment);
  }

  if (stack.length === 0 || stack[0] === ".scription") {
    return null;
  }

  return stack.join("/");
}

export function classifyLinkTarget(
  rawTarget: string,
  currentNotePath: string,
): ResolvedLinkTarget | null {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.startsWith("-")) {
    return null;
  }
  if (SAFE_EXTERNAL_RE.test(trimmed)) {
    return { kind: "external", url: trimmed };
  }
  if (WWW_EXTERNAL_RE.test(trimmed)) {
    return { kind: "external", url: `https://${trimmed}` };
  }
  if (ANY_SCHEME_RE.test(trimmed)) {
    // Reject unsafe URI schemes (`javascript:`, `file:`, `data:`, etc.)
    return null;
  }
  const relativePath = resolveRelativeVaultLink(trimmed, currentNotePath);
  if (!relativePath) {
    return null;
  }
  return { kind: "relative", relativePath };
}
