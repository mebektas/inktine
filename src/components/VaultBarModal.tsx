import { useEffect, useMemo, useRef, useState } from "react";
import type { CommandDescriptor } from "../core/commandRegistry";
import {
  filterSettingsCatalog,
  type SettingCatalogEntry,
} from "../core/settingsCatalog";
import {
  filterFilesByTag,
  fuzzyScore,
  listVaultTags,
  parseVaultBarInput,
  searchVaultBarEntries,
  type VaultBarEntryHit,
  type VaultBarTagHit,
} from "../core/vaultBarIndex";
import { formatError } from "../lib/errors";
import { useI18n } from "../i18n";
import { isMacOS } from "../lib/platform";
import { parentRelativePath } from "../lib/relativePath";
import { useEscapeKey } from "../lib/useEscapeKey";
import { vaultFs } from "../lib/vaultFs";
import type {
  SearchLineMatch,
  SpotlightFileEntry,
  VaultInfo,
  VaultSpotlightIndex,
} from "../types/vault";
import type { OpenFileOptions } from "./FileTree";
import {
  CloseIcon,
  FileIcon,
  FolderIcon,
  SearchIcon,
  SettingsIcon,
  TagIcon,
} from "./Icons";
import { ShortcutBadges } from "./ShortcutBadges";

interface VaultBarModalProps {
  open: boolean;
  initialInput?: string;
  initialTag?: string | null;
  vault: VaultInfo | null;
  index: VaultSpotlightIndex;
  commands: CommandDescriptor[];
  undoLabel: string | null;
  redoLabel: string | null;
  getEffectiveShortcut: (commandId: string) => string | null;
  onOpenFile: (relativePath: string, options?: OpenFileOptions) => void;
  onOpenSearchMatch: (
    relativePath: string,
    reveal: { lineNumber: number; column: number; offset: number },
    options?: OpenFileOptions,
  ) => void;
  onRevealFolder: (folderPath: string) => void;
  onExecuteCommand: (commandId: string) => void;
  onNavigateToSetting: (settingId: string) => void;
  onClose: () => void;
}

interface FullTextMatchHit {
  relativePath: string;
  fileName: string;
  match: SearchLineMatch;
}

type VaultBarResultItem =
  | { kind: "entry"; entry: VaultBarEntryHit }
  | { kind: "fulltext"; hit: FullTextMatchHit }
  | { kind: "command"; command: CommandDescriptor; displayTitle: string }
  | { kind: "setting"; setting: SettingCatalogEntry }
  | { kind: "tag"; tagHit: VaultBarTagHit }
  | { kind: "tagged-file"; file: SpotlightFileEntry };

function renderHighlightedSnippet(match: SearchLineMatch) {
  const { lineText, matchStart, matchEnd } = match;
  if (matchEnd <= matchStart || matchStart >= lineText.length) {
    return <span className="vaultbar-fulltext-snippet">{lineText.trim() || " "}</span>;
  }
  const safeStart = Math.max(0, Math.min(matchStart, lineText.length));
  const safeEnd = Math.max(safeStart, Math.min(matchEnd, lineText.length));
  const clipStart = safeStart > 32 ? safeStart - 32 : 0;
  const clipEnd =
    lineText.length - safeEnd > 72 ? safeEnd + 72 : lineText.length;

  const prefix =
    (clipStart > 0 ? "..." : "") + lineText.slice(clipStart, safeStart);
  const hit = lineText.slice(safeStart, safeEnd);
  const suffix =
    lineText.slice(safeEnd, clipEnd) + (clipEnd < lineText.length ? "..." : "");

  return (
    <span className="vaultbar-fulltext-snippet">
      {prefix}
      <mark className="search-match-mark">{hit}</mark>
      {suffix}
    </span>
  );
}

export function VaultBarModal({
  open,
  initialInput = "",
  initialTag = null,
  vault,
  index,
  commands,
  undoLabel,
  redoLabel,
  getEffectiveShortcut,
  onOpenFile,
  onOpenSearchMatch,
  onRevealFolder,
  onExecuteCommand,
  onNavigateToSetting,
  onClose,
}: VaultBarModalProps) {
  const { t } = useI18n();
  const [rawInput, setRawInput] = useState("");
  const [folderScope, setFolderScope] = useState<string | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [fullTextHits, setFullTextHits] = useState<FullTextMatchHit[]>([]);
  const [fullTextLoading, setFullTextLoading] = useState(false);
  const [fullTextError, setFullTextError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fullTextSeqRef = useRef(0);
  const isMac = isMacOS();

  useEffect(() => {
    if (!open) {
      return;
    }
    setRawInput(initialTag ? "/" : initialInput);
    setFolderScope(null);
    setActiveTag(initialTag ?? null);
    setSelectedIndex(0);
    setFullTextHits([]);
    setFullTextError(null);
    setFullTextLoading(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }, [initialInput, initialTag, open]);

  const parsed = useMemo(() => parseVaultBarInput(rawInput), [rawInput]);

  // Clear folder/tag chips automatically if user switches to a different prefix mode.
  useEffect(() => {
    if (parsed.mode !== "files" && folderScope !== null) {
      setFolderScope(null);
    }
    if (parsed.mode !== "tags" && activeTag !== null) {
      setActiveTag(null);
    }
  }, [activeTag, folderScope, parsed.mode]);

  // Query incremental Rust full-text search index when in `?` mode.
  useEffect(() => {
    if (!open || parsed.mode !== "fulltext" || !vault) {
      fullTextSeqRef.current += 1;
      setFullTextHits([]);
      setFullTextError(null);
      setFullTextLoading(false);
      return;
    }
    if (!parsed.query) {
      fullTextSeqRef.current += 1;
      setFullTextHits([]);
      setFullTextError(null);
      setFullTextLoading(false);
      return;
    }

    const seq = ++fullTextSeqRef.current;
    setFullTextLoading(true);
    const timer = setTimeout(() => {
      void vaultFs
        .searchVault({
          query: parsed.query,
          caseSensitive,
          useRegex,
          maxResults: 80,
        })
        .then((res) => {
          if (fullTextSeqRef.current !== seq) {
            return;
          }
          const flat: FullTextMatchHit[] = [];
          for (const file of res.files) {
            for (const match of file.matches) {
              flat.push({
                relativePath: file.relativePath,
                fileName: file.name,
                match,
              });
              if (flat.length >= 100) {
                break;
              }
            }
            if (flat.length >= 100) {
              break;
            }
          }
          setFullTextHits(flat);
          setFullTextError(null);
          setFullTextLoading(false);
        })
        .catch((err) => {
          if (fullTextSeqRef.current !== seq) {
            return;
          }
          setFullTextHits([]);
          setFullTextError(formatError(err));
          setFullTextLoading(false);
        });
    }, 110);

    return () => clearTimeout(timer);
  }, [caseSensitive, open, parsed.mode, parsed.query, useRegex, vault]);

  const items = useMemo<VaultBarResultItem[]>(() => {
    if (parsed.mode === "fulltext") {
      return fullTextHits.map((hit) => ({ kind: "fulltext", hit }));
    }

    if (parsed.mode === "commands") {
      const scored = commands
        .map((command) => {
          let displayTitle = command.title;
          if (command.id === "edit.undo" && undoLabel) {
            displayTitle = `Undo: ${undoLabel}`;
          } else if (command.id === "edit.redo" && redoLabel) {
            displayTitle = `Redo: ${redoLabel}`;
          }
          const haystack = `${command.category} ${displayTitle} ${command.id}`;
          const score = fuzzyScore(parsed.query, haystack);
          return score !== null ? { command, displayTitle, score } : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort(
          (a, b) =>
            b.score - a.score || a.displayTitle.localeCompare(b.displayTitle),
        );

      return scored.map(({ command, displayTitle }) => ({
        kind: "command",
        command,
        displayTitle,
      }));
    }

    if (parsed.mode === "settings") {
      return filterSettingsCatalog(parsed.query).map((setting) => ({
        kind: "setting",
        setting,
      }));
    }

    if (parsed.mode === "tags") {
      if (!vault) {
        return [];
      }
      if (activeTag) {
        return filterFilesByTag(index, activeTag, parsed.query).map((file) => ({
          kind: "tagged-file",
          file,
        }));
      }
      return listVaultTags(index, parsed.query).map((tagHit) => ({
        kind: "tag",
        tagHit,
      }));
    }

    if (!vault) {
      return [];
    }
    return searchVaultBarEntries(index, parsed.query, folderScope).map(
      (entry) => ({
        kind: "entry",
        entry,
      }),
    );
  }, [
    activeTag,
    commands,
    folderScope,
    fullTextHits,
    index,
    parsed.mode,
    parsed.query,
    redoLabel,
    undoLabel,
    vault,
  ]);

  useEffect(() => {
    setSelectedIndex((prev) => {
      if (items.length === 0) {
        return 0;
      }
      return Math.min(prev, items.length - 1);
    });
  }, [items.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex]);

  useEscapeKey(open, onClose, { stopPropagation: true });

  if (!open) {
    return null;
  }

  const activateItem = (item: VaultBarResultItem, openInNewTab = false) => {
    switch (item.kind) {
      case "entry":
        if (item.entry.kind === "folder") {
          onRevealFolder(item.entry.relativePath);
        } else {
          onOpenFile(item.entry.relativePath, { openInNewTab });
        }
        onClose();
        break;
      case "fulltext":
        onOpenSearchMatch(
          item.hit.relativePath,
          {
            lineNumber: item.hit.match.lineNumber,
            column: item.hit.match.matchStart,
            offset: item.hit.match.offset,
          },
          { openInNewTab },
        );
        onClose();
        break;
      case "command":
        inputRef.current?.blur();
        onClose();
        onExecuteCommand(item.command.id);
        break;
      case "setting":
        onClose();
        onNavigateToSetting(item.setting.settingId);
        break;
      case "tag":
        setActiveTag(item.tagHit.tag);
        setRawInput("/");
        setSelectedIndex(0);
        requestAnimationFrame(() => inputRef.current?.focus());
        break;
      case "tagged-file":
        onOpenFile(item.file.relativePath, { openInNewTab });
        onClose();
        break;
    }
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((prev) =>
        items.length === 0 ? 0 : (prev + 1) % items.length,
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((prev) =>
        items.length === 0 ? 0 : (prev - 1 + items.length) % items.length,
      );
      return;
    }
    if (event.key === "Tab") {
      const selected = items[selectedIndex];
      if (
        selected &&
        selected.kind === "entry" &&
        selected.entry.kind === "folder"
      ) {
        event.preventDefault();
        setFolderScope(selected.entry.relativePath);
        setRawInput("");
        setSelectedIndex(0);
      } else if (selected && selected.kind === "tag") {
        event.preventDefault();
        setActiveTag(selected.tagHit.tag);
        setRawInput("/");
        setSelectedIndex(0);
      }
      return;
    }
    if (event.key === "Backspace") {
      if (parsed.mode === "files" && rawInput === "" && folderScope !== null) {
        event.preventDefault();
        setFolderScope(null);
        setSelectedIndex(0);
        return;
      }
      if (parsed.mode === "tags" && rawInput === "/" && activeTag !== null) {
        event.preventDefault();
        setActiveTag(null);
        setSelectedIndex(0);
        return;
      }
    }
    if (event.key === "Enter" && items[selectedIndex]) {
      event.preventDefault();
      activateItem(items[selectedIndex], event.metaKey || event.ctrlKey);
    }
  };

  const modeBadgeLabel =
    parsed.mode === "fulltext"
      ? "Content"
      : parsed.mode === "commands"
        ? "Commands"
        : parsed.mode === "settings"
          ? "Settings"
          : parsed.mode === "tags"
            ? "Tags"
            : "Files";

  const emptyMessage =
    parsed.mode === "fulltext"
      ? !vault
        ? "Open a vault to search note contents."
        : fullTextError
          ? fullTextError
          : fullTextLoading
            ? "Searching..."
            : !parsed.query ||
                parsed.query.toLowerCase() === "tag:" ||
                parsed.query.toLowerCase() === "prop:" ||
                parsed.query.toLowerCase() === "property:"
              ? "Type after ? to search contents, ?tag:name, ?path:folder, or ?prop:key=value."
              : `No content matches for "${parsed.query}".`
      : parsed.mode === "files" && !vault
        ? "Open a vault to search files and folders, or type > for commands and , for settings."
        : parsed.mode === "tags" && !vault
          ? "Open a vault to browse tags."
          : parsed.mode === "tags" && !activeTag && index.files.length > 0
            ? "No #tags found in this vault."
            : "No matching results.";

  const switchVaultBarMode = (targetPrefix: "" | "?" | ">" | "/" | ",") => {
    const body = parsed.query;
    setFolderScope(null);
    setActiveTag(null);
    setRawInput(`${targetPrefix}${body}`);
    setSelectedIndex(0);
    inputRef.current?.focus();
  };

  return (
    <div
      className="modal-backdrop vaultbar-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Inkbar"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card vaultbar-card">
        <div className="vaultbar-modes-bar" role="tablist" aria-label="Inkbar modes">
          <div className="vaultbar-modes-group">
            <button
              type="button"
              role="tab"
              aria-selected={parsed.mode === "files"}
              className={`vaultbar-mode-tab${parsed.mode === "files" ? " is-active" : ""}`}
              onClick={() => switchVaultBarMode("")}
            >
              {t("inkbar.tab.files")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={parsed.mode === "fulltext"}
              className={`vaultbar-mode-tab${parsed.mode === "fulltext" ? " is-active" : ""}`}
              onClick={() => switchVaultBarMode("?")}
            >
              ? {t("inkbar.tab.search")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={parsed.mode === "commands"}
              className={`vaultbar-mode-tab${parsed.mode === "commands" ? " is-active" : ""}`}
              onClick={() => switchVaultBarMode(">")}
            >
              &gt; {t("inkbar.tab.commands")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={parsed.mode === "tags"}
              className={`vaultbar-mode-tab${parsed.mode === "tags" ? " is-active" : ""}`}
              onClick={() => switchVaultBarMode("/")}
            >
              / {t("inkbar.tab.tags")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={parsed.mode === "settings"}
              className={`vaultbar-mode-tab${parsed.mode === "settings" ? " is-active" : ""}`}
              onClick={() => switchVaultBarMode(",")}
            >
              , {t("inkbar.tab.settings")}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close Inkbar"
            title="Close (Esc)"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="vaultbar-input-row">
          <SearchIcon className="vaultbar-search-icon" />
          {folderScope && (
            <span className="vaultbar-scope-chip">
              <FolderIcon className="vaultbar-chip-icon" />
              <span>{folderScope}/</span>
              <button
                type="button"
                className="vaultbar-chip-remove"
                aria-label="Clear folder scope"
                onClick={() => {
                  setFolderScope(null);
                  inputRef.current?.focus();
                }}
              >
                <CloseIcon />
              </button>
            </span>
          )}
          {activeTag && (
            <span className="vaultbar-scope-chip">
              <TagIcon className="vaultbar-chip-icon" />
              <span>#{activeTag}</span>
              <button
                type="button"
                className="vaultbar-chip-remove"
                aria-label="Clear tag filter"
                onClick={() => {
                  setActiveTag(null);
                  inputRef.current?.focus();
                }}
              >
                <CloseIcon />
              </button>
            </span>
          )}
          <input
            ref={inputRef}
            type="text"
            className="vaultbar-input"
            value={rawInput}
            placeholder={
              folderScope
                ? `Search inside ${folderScope}...`
                : activeTag
                  ? `Filter notes tagged #${activeTag}...`
                  : parsed.mode === "fulltext"
                    ? t("inkbar.placeholder.fulltext")
                    : parsed.mode === "commands"
                      ? t("inkbar.placeholder.commands")
                      : parsed.mode === "settings"
                        ? t("inkbar.placeholder.settings")
                        : parsed.mode === "tags"
                          ? t("inkbar.placeholder.tags")
                          : t("inkbar.placeholder.files")
            }
            aria-label="Inkbar query"
            onChange={(e) => {
              setRawInput(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          {parsed.mode === "fulltext" && (
            <div className="vaultbar-search-flags">
              <button
                type="button"
                className={`search-flag-btn${caseSensitive ? " is-active" : ""}`}
                aria-pressed={caseSensitive}
                title="Match case"
                onClick={() => {
                  setCaseSensitive((prev) => !prev);
                  inputRef.current?.focus();
                }}
              >
                Aa
              </button>
              <button
                type="button"
                className={`search-flag-btn${useRegex ? " is-active" : ""}`}
                aria-pressed={useRegex}
                title="Use regular expression"
                onClick={() => {
                  setUseRegex((prev) => !prev);
                  inputRef.current?.focus();
                }}
              >
                .*
              </button>
            </div>
          )}
          <span className="sr-only">{modeBadgeLabel}</span>
        </div>

        <div
          ref={listRef}
          className="vaultbar-results"
          role="listbox"
          aria-label="Inkbar results"
        >
          {items.length === 0 ? (
            <div
              className={`modal-picker-empty${fullTextError ? " is-error" : ""}`}
            >
              {emptyMessage}
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;

              if (item.kind === "fulltext") {
                return (
                  <button
                    key={`ft:${item.hit.relativePath}:${item.hit.match.lineNumber}:${item.hit.match.matchStart}:${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`vaultbar-item${isSelected ? " is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={(e) =>
                      activateItem(item, e.metaKey || e.ctrlKey)
                    }
                  >
                    <span className="vaultbar-item-icon">
                      <FileIcon />
                    </span>
                    <span className="vaultbar-item-main">
                      <span className="vaultbar-item-title">
                        {item.hit.fileName}
                        <span className="vaultbar-fulltext-line">
                          L{item.hit.match.lineNumber}
                        </span>
                      </span>
                      {renderHighlightedSnippet(item.hit.match)}
                    </span>
                  </button>
                );
              }

              if (item.kind === "entry") {
                const parent = parentRelativePath(item.entry.relativePath);
                const isFolder = item.entry.kind === "folder";
                return (
                  <button
                    key={`entry:${item.entry.kind}:${item.entry.relativePath}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`vaultbar-item${isSelected ? " is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={(e) =>
                      activateItem(item, e.metaKey || e.ctrlKey)
                    }
                  >
                    <span className="vaultbar-item-icon">
                      {isFolder ? <FolderIcon /> : <FileIcon />}
                    </span>
                    <span className="vaultbar-item-main">
                      <span className="vaultbar-item-title">
                        {item.entry.name}
                      </span>
                      {parent && (
                        <span className="vaultbar-item-sub">{parent}</span>
                      )}
                    </span>
                    {isFolder ? (
                      <span className="vaultbar-item-hint">Tab to scope</span>
                    ) : (
                      item.entry.tags.length > 0 && (
                        <span className="vaultbar-item-tags">
                          #{item.entry.tags.slice(0, 2).join(" #")}
                        </span>
                      )
                    )}
                  </button>
                );
              }

              if (item.kind === "command") {
                return (
                  <button
                    key={`cmd:${item.command.id}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`vaultbar-item${isSelected ? " is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                  >
                    <span className="vaultbar-item-category">
                      {item.command.category}
                    </span>
                    <span className="vaultbar-item-title">
                      {item.displayTitle}
                    </span>
                    <ShortcutBadges
                      shortcut={getEffectiveShortcut(item.command.id)}
                      isMac={isMac}
                      emptyLabel={null}
                      className="vaultbar-item-kbd"
                    />
                  </button>
                );
              }

              if (item.kind === "setting") {
                return (
                  <button
                    key={`setting:${item.setting.settingId}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`vaultbar-item${isSelected ? " is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                  >
                    <span className="vaultbar-item-icon">
                      <SettingsIcon />
                    </span>
                    <span className="vaultbar-item-main">
                      <span className="vaultbar-item-title">
                        {item.setting.title}
                      </span>
                      <span className="vaultbar-item-sub">
                        {item.setting.description}
                      </span>
                    </span>
                    <span className="settings-section-pill">
                      {item.setting.sectionLabel}
                    </span>
                  </button>
                );
              }

              if (item.kind === "tag") {
                return (
                  <button
                    key={`tag:${item.tagHit.tag}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`vaultbar-item${isSelected ? " is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                  >
                    <span className="vaultbar-item-icon">
                      <TagIcon />
                    </span>
                    <span className="vaultbar-item-title">
                      #{item.tagHit.tag}
                    </span>
                    <span className="vaultbar-item-count">
                      {item.tagHit.count} note
                      {item.tagHit.count === 1 ? "" : "s"}
                    </span>
                  </button>
                );
              }

              const parent = parentRelativePath(item.file.relativePath);
              return (
                <button
                  key={`tagged:${item.file.relativePath}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`vaultbar-item${isSelected ? " is-selected" : ""}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={(e) => activateItem(item, e.metaKey || e.ctrlKey)}
                >
                  <span className="vaultbar-item-icon">
                    <FileIcon />
                  </span>
                  <span className="vaultbar-item-main">
                    <span className="vaultbar-item-title">
                      {item.file.name}
                    </span>
                    {parent && (
                      <span className="vaultbar-item-sub">{parent}</span>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="vaultbar-footer">
          <div className="vaultbar-footer-hints">
            <span>
              <span className="kbd">↵</span> Open
            </span>
            <span>
              <span className="kbd">Tab</span> Scope folder
            </span>
            <span>
              <span className="kbd">Esc</span> Close
            </span>
          </div>
          <span>Local index</span>
        </div>
      </div>
    </div>
  );
}
