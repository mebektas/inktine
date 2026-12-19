import {
  StateEffect,
  StateField,
  type Extension,
  type Range,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchOptions {
  caseSensitive: boolean;
  useRegex: boolean;
}

export interface SearchHighlightPayload {
  matches: readonly SearchMatch[];
  activeIndex: number;
}

const MAX_SEARCH_MATCHES = 2000;

export const setSearchHighlightEffect =
  StateEffect.define<SearchHighlightPayload>();

const matchMark = Decoration.mark({ class: "cm-search-match" });
const activeMatchMark = Decoration.mark({
  class: "cm-search-match cm-search-match-active",
});

/**
 * Finds all non-overlapping matches in `docText` up to `MAX_SEARCH_MATCHES`.
 * Guards against invalid or zero-width regular expressions.
 */
export function findSearchMatches(
  docText: string,
  query: string,
  options: SearchOptions,
): { matches: SearchMatch[]; error: string | null } {
  if (!query) {
    return { matches: [], error: null };
  }

  const matches: SearchMatch[] = [];

  if (options.useRegex) {
    let regex: RegExp;
    try {
      regex = new RegExp(query, options.caseSensitive ? "g" : "gi");
    } catch (err) {
      return {
        matches: [],
        error: err instanceof Error ? err.message : "Invalid regular expression",
      };
    }

    let match: RegExpExecArray | null;
    while ((match = regex.exec(docText)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        if (regex.lastIndex > docText.length) break;
        continue;
      }
      matches.push({ from: match.index, to: match.index + match[0].length });
      if (matches.length >= MAX_SEARCH_MATCHES) break;
    }
    return { matches, error: null };
  }

  const haystack = options.caseSensitive ? docText : docText.toLowerCase();
  const needle = options.caseSensitive ? query : query.toLowerCase();
  let start = 0;

  while (start <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, start);
    if (idx === -1) break;
    matches.push({ from: idx, to: idx + needle.length });
    start = idx + needle.length;
    if (matches.length >= MAX_SEARCH_MATCHES) break;
  }

  return { matches, error: null };
}

function buildSearchDecorations(
  docLength: number,
  payload: SearchHighlightPayload,
): DecorationSet {
  if (payload.matches.length === 0) {
    return Decoration.none;
  }
  const decos: Range<Decoration>[] = [];
  for (let i = 0; i < payload.matches.length; i += 1) {
    const m = payload.matches[i];
    if (m.from < 0 || m.to > docLength || m.to <= m.from) continue;
    const mark = i === payload.activeIndex ? activeMatchMark : matchMark;
    decos.push(mark.range(m.from, m.to));
  }
  return Decoration.set(decos, true);
}

export function createSearchHighlightExtension(): Extension {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(decos, tr) {
      let next = tr.docChanged ? decos.map(tr.changes) : decos;
      for (const effect of tr.effects) {
        if (effect.is(setSearchHighlightEffect)) {
          next = buildSearchDecorations(tr.state.doc.length, effect.value);
        }
      }
      return next;
    },
    provide(field) {
      return EditorView.decorations.from(field);
    },
  });
}
