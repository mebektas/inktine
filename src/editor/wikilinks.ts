import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { parentRelativePath } from "../lib/relativePath";
import type { WikilinkCandidate } from "../types/vault";

export interface ParsedWikilinkMatch {
  raw: string;
  from: number;
  to: number;
  target: string;
  heading: string | null;
  alias: string | null;
  displayLabel: string;
}

export function stripMarkdownExt(pathOrName: string): string {
  const lower = pathOrName.toLowerCase();
  if (lower.endsWith(".markdown") && pathOrName.length > ".markdown".length) {
    return pathOrName.slice(0, -".markdown".length);
  }
  if (lower.endsWith(".md") && pathOrName.length > ".md".length) {
    return pathOrName.slice(0, -".md".length);
  }
  return pathOrName;
}

export function parseWikilinkInner(
  inner: string,
): { target: string; heading: string | null; alias: string | null } | null {
  const trimmed = inner.trim();
  if (!trimmed || trimmed.includes("\n") || trimmed.includes("\r")) {
    return null;
  }

  let beforeAlias = trimmed;
  let alias: string | null = null;
  const pipeIdx = trimmed.indexOf("|");
  if (pipeIdx !== -1) {
    beforeAlias = trimmed.slice(0, pipeIdx).trim();
    const rawAlias = trimmed.slice(pipeIdx + 1).trim();
    alias = rawAlias.length > 0 ? rawAlias : null;
  }

  let target = beforeAlias;
  let heading: string | null = null;
  const hashIdx = beforeAlias.indexOf("#");
  if (hashIdx !== -1) {
    target = beforeAlias.slice(0, hashIdx).trim();
    const rawHeading = beforeAlias.slice(hashIdx + 1).trim();
    heading = rawHeading.length > 0 ? rawHeading : null;
  }

  if (!target && !heading) {
    return null;
  }

  return { target, heading, alias };
}

export function formatWikilinkDisplayLabel(
  target: string,
  heading: string | null,
  alias: string | null,
): string {
  if (alias) {
    return alias;
  }
  if (target && heading) {
    return `${target} > ${heading}`;
  }
  if (heading) {
    return `#${heading}`;
  }
  return target;
}

export function findWikilinksInLine(
  lineText: string,
  lineFrom: number,
): ParsedWikilinkMatch[] {
  if (!lineText.includes("[[")) {
    return [];
  }
  const results: ParsedWikilinkMatch[] = [];
  const len = lineText.length;
  let i = 0;

  while (i < len) {
    // Skip inline code spans cleanly.
    if (lineText[i] === "`") {
      let ticks = 0;
      while (i + ticks < len && lineText[i + ticks] === "`") {
        ticks += 1;
      }
      i += ticks;
      let closed = false;
      while (i < len) {
        if (lineText[i] === "`") {
          let closeTicks = 0;
          while (i + closeTicks < len && lineText[i + closeTicks] === "`") {
            closeTicks += 1;
          }
          i += closeTicks;
          if (closeTicks === ticks) {
            closed = true;
            break;
          }
        } else {
          i += 1;
        }
      }
      if (!closed) {
        break;
      }
      continue;
    }

    if (lineText[i] === "[" && lineText[i + 1] === "[") {
      const escaped = i > 0 && lineText[i - 1] === "\\";
      const embedded = i > 0 && lineText[i - 1] === "!";
      if (!escaped && !embedded) {
        const innerStart = i + 2;
        const closeIdx = lineText.indexOf("]]", innerStart);
        if (closeIdx !== -1) {
          const inner = lineText.slice(innerStart, closeIdx);
          if (!inner.includes("[[")) {
            const parsed = parseWikilinkInner(inner);
            if (parsed) {
              const end = closeIdx + 2;
              results.push({
                raw: lineText.slice(i, end),
                from: lineFrom + i,
                to: lineFrom + end,
                target: parsed.target,
                heading: parsed.heading,
                alias: parsed.alias,
                displayLabel: formatWikilinkDisplayLabel(
                  parsed.target,
                  parsed.heading,
                  parsed.alias,
                ),
              });
              i = end;
              continue;
            }
          }
        }
      }
    }

    i += 1;
  }

  return results;
}

function isInsideCodeNode(state: EditorState, pos: number): boolean {
  const tree = syntaxTree(state);
  let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(
    pos,
    -1,
  );
  while (node) {
    if (node.name === "FencedCode" || node.name === "InlineCode") {
      return true;
    }
    node = node.parent;
  }
  return false;
}

export function extractWikilinkAtPos(
  state: EditorState,
  pos: number,
): ParsedWikilinkMatch | null {
  const clamped = Math.max(0, Math.min(pos, state.doc.length));
  if (isInsideCodeNode(state, clamped)) {
    return null;
  }
  const line = state.doc.lineAt(clamped);
  const matches = findWikilinksInLine(line.text, line.from);
  for (const m of matches) {
    if (clamped >= m.from && clamped <= m.to) {
      return m;
    }
  }
  return null;
}

export function resolveWikilinkTarget(
  rawTarget: string,
  sourcePath: string,
  candidates: readonly WikilinkCandidate[],
): string | null {
  const normalized = rawTarget.trim().replace(/\\/g, "/");
  const trimmed = normalized.replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    return sourcePath;
  }

  const targetLower = trimmed.toLowerCase();
  const targetNoExt = stripMarkdownExt(trimmed).toLowerCase();

  for (const candidate of candidates) {
    const pathLower = candidate.relativePath.toLowerCase();
    const pathNoExtLower = stripMarkdownExt(candidate.relativePath).toLowerCase();
    if (pathLower === targetLower || pathNoExtLower === targetNoExt) {
      return candidate.relativePath;
    }
  }

  const sourceParent = parentRelativePath(sourcePath) ?? "";
  if (sourceParent) {
    const siblingPath = `${sourceParent}/${targetNoExt}`.toLowerCase();
    for (const candidate of candidates) {
      if (stripMarkdownExt(candidate.relativePath).toLowerCase() === siblingPath) {
        return candidate.relativePath;
      }
    }
  }

  if (!trimmed.includes("/")) {
    const stemMatches = candidates.filter(
      (candidate) => candidate.stem.toLowerCase() === targetNoExt,
    );
    if (stemMatches.length === 0) {
      return null;
    }
    stemMatches.sort((a, b) => {
      const aSameDir = (parentRelativePath(a.relativePath) ?? "") === sourceParent;
      const bSameDir = (parentRelativePath(b.relativePath) ?? "") === sourceParent;
      if (aSameDir !== bSameDir) {
        return aSameDir ? -1 : 1;
      }
      if (a.relativePath.length !== b.relativePath.length) {
        return a.relativePath.length - b.relativePath.length;
      }
      return a.relativePath.localeCompare(b.relativePath);
    });
    return stemMatches[0].relativePath;
  }

  return null;
}

export function buildNewNotePathForWikilink(
  rawTarget: string,
  sourcePath: string,
  defaultExtension: string,
): string | null {
  const normalized = rawTarget
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized.includes("..")) {
    return null;
  }
  const hasKnownExt =
    normalized.toLowerCase().endsWith(".md") ||
    normalized.toLowerCase().endsWith(".markdown") ||
    normalized.toLowerCase().endsWith(".txt");
  const cleanExt = defaultExtension.replace(/^\./, "") || "md";
  const withExt = hasKnownExt ? normalized : `${normalized}.${cleanExt}`;

  if (withExt.includes("/")) {
    return withExt;
  }
  const sourceParent = parentRelativePath(sourcePath);
  return sourceParent ? `${sourceParent}/${withExt}` : withExt;
}

export function isCaretStrictlyInsideRange(
  selFrom: number,
  selTo: number,
  from: number,
  to: number,
): boolean {
  if (selFrom === selTo) {
    return selFrom > from && selFrom < to;
  }
  return selFrom < to && selTo > from;
}

function isSelectionInsideRange(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  for (const range of state.selection.ranges) {
    if (isCaretStrictlyInsideRange(range.from, range.to, from, to)) {
      return true;
    }
  }
  return false;
}

const hiddenWikiMark = Decoration.replace({});
const wikiSyntaxMark = Decoration.mark({ class: "cm-lp-wikilink-syntax" });

export interface WikilinkExtensionOptions {
  sourcePath: string;
  getCandidates: () => readonly WikilinkCandidate[];
  hideSyntax?: boolean;
}

function buildWikilinkDecorations(
  view: EditorView,
  options: WikilinkExtensionOptions,
): DecorationSet {
  const { state } = view;
  const candidates = options.getCandidates();
  const hideSyntax = options.hideSyntax ?? true;
  const isReading = state.readOnly;
  const builder: Range<Decoration>[] = [];

  for (const { from, to } of view.visibleRanges) {
    const startLine = state.doc.lineAt(from).number;
    const endLine = state.doc.lineAt(to).number;

    for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
      const line = state.doc.line(lineNo);
      if (!line.text.includes("[[")) {
        continue;
      }
      if (isInsideCodeNode(state, line.from)) {
        continue;
      }
      const matches = findWikilinksInLine(line.text, line.from);
      for (const m of matches) {
        if (isInsideCodeNode(state, m.from)) {
          continue;
        }
        const resolved = resolveWikilinkTarget(
          m.target,
          options.sourcePath,
          candidates,
        );
        const isUnresolved = m.target.length > 0 && resolved === null;
        const linkClass = `cm-lp-link cm-lp-wikilink${isUnresolved ? " is-unresolved" : ""}`;
        const linkDecoration = Decoration.mark({
          class: linkClass,
          attributes: {
            "data-wikilink-raw": m.raw,
            title: resolved
              ? m.heading
                ? `${resolved}#${m.heading}`
                : resolved
              : `Create "${m.target}"`,
          },
        });

        const revealRaw =
          !hideSyntax ||
          (!isReading && isSelectionInsideRange(state, m.from, m.to));

        if (revealRaw) {
          builder.push(wikiSyntaxMark.range(m.from, m.from + 2));
          builder.push(linkDecoration.range(m.from + 2, m.to - 2));
          builder.push(wikiSyntaxMark.range(m.to - 2, m.to));
        } else {
          // Hide `[[`
          builder.push(hiddenWikiMark.range(m.from, m.from + 2));
          const inner = m.raw.slice(2, -2);
          const pipeIdx = inner.indexOf("|");
          if (pipeIdx !== -1 && m.alias) {
            // Hide `Target#Heading|` and display only the alias.
            const aliasStart = m.from + 2 + pipeIdx + 1;
            builder.push(hiddenWikiMark.range(m.from + 2, aliasStart));
            builder.push(linkDecoration.range(aliasStart, m.to - 2));
          } else {
            builder.push(linkDecoration.range(m.from + 2, m.to - 2));
          }
          // Hide `]]`
          builder.push(hiddenWikiMark.range(m.to - 2, m.to));
        }
      }
    }
  }

  return Decoration.set(builder, true);
}

export function createWikilinkDecorationsExtension(
  options: WikilinkExtensionOptions,
): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildWikilinkDecorations(view, options);
      }
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.selectionSet
        ) {
          this.decorations = buildWikilinkDecorations(update.view, options);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );
}

export function createWikilinkCompletionSource(
  sourcePath: string,
  getCandidates: () => readonly WikilinkCandidate[],
) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const beforeCursor = line.text.slice(0, context.pos - line.from);
    const openIdx = beforeCursor.lastIndexOf("[[");
    if (openIdx === -1) {
      return null;
    }
    // Ignore `![[` embeds and already-closed `[[...]]`.
    if (openIdx > 0 && beforeCursor[openIdx - 1] === "!") {
      return null;
    }
    const typed = beforeCursor.slice(openIdx + 2);
    if (typed.includes("]") || typed.includes("|")) {
      return null;
    }

    const candidates = getCandidates();
    const afterCursor = line.text.slice(context.pos - line.from);
    const hasAutoClose = afterCursor.startsWith("]]");
    const closingSuffix = hasAutoClose ? "" : "]]";

    const hashIdx = typed.indexOf("#");
    if (hashIdx !== -1) {
      const notePart = typed.slice(0, hashIdx).trim();
      const headingQuery = typed.slice(hashIdx + 1).toLowerCase();
      const resolvedPath = resolveWikilinkTarget(
        notePart,
        sourcePath,
        candidates,
      );
      const targetDoc = resolvedPath
        ? candidates.find((c) => c.relativePath === resolvedPath)
        : undefined;
      if (!targetDoc || targetDoc.headings.length === 0) {
        return null;
      }

      const from = line.from + openIdx + 2 + hashIdx + 1;
      const options: Completion[] = targetDoc.headings
        .filter((h) => h.toLowerCase().includes(headingQuery))
        .map((heading) => ({
          label: heading,
          detail: targetDoc.stem,
          type: "keyword",
          apply: (view, _completion, applyFrom, applyTo) => {
            const insert = `${heading}${closingSuffix}`;
            const caret = applyFrom + insert.length + (hasAutoClose ? 2 : 0);
            view.dispatch({
              changes: { from: applyFrom, to: applyTo, insert },
              selection: { anchor: caret },
            });
          },
        }));

      return { from, options, filter: false };
    }

    const needle = typed.toLowerCase();
    const stemCounts = new Map<string, number>();
    for (const c of candidates) {
      const key = c.stem.toLowerCase();
      stemCounts.set(key, (stemCounts.get(key) ?? 0) + 1);
    }

    const from = line.from + openIdx + 2;
    const options: Completion[] = candidates
      .filter(
        (c) =>
          !needle ||
          c.stem.toLowerCase().includes(needle) ||
          c.relativePath.toLowerCase().includes(needle),
      )
      .slice(0, 60)
      .map((candidate) => {
        const isDuplicateStem =
          (stemCounts.get(candidate.stem.toLowerCase()) ?? 0) > 1;
        const insertTarget = isDuplicateStem
          ? stripMarkdownExt(candidate.relativePath)
          : candidate.stem;
        return {
          label: candidate.stem,
          detail:
            candidate.relativePath !== `${candidate.stem}.md`
              ? candidate.relativePath
              : undefined,
          type: "text",
          apply: (view, _completion, applyFrom, applyTo) => {
            const insert = `${insertTarget}${closingSuffix}`;
            const caret = applyFrom + insert.length + (hasAutoClose ? 2 : 0);
            view.dispatch({
              changes: { from: applyFrom, to: applyTo, insert },
              selection: { anchor: caret },
            });
          },
        };
      });

    return {
      from,
      options,
      filter: false,
    };
  };
}

export function createWikilinkAutocompleteExtension(
  sourcePath: string,
  getCandidates: () => readonly WikilinkCandidate[],
): Extension {
  return autocompletion({
    override: [createWikilinkCompletionSource(sourcePath, getCandidates)],
    activateOnTyping: true,
    icons: false,
    maxRenderedOptions: 40,
  });
}
