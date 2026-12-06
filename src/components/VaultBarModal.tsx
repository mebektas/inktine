import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatShortcutTokens,
  type CommandDescriptor,
} from "../core/commandRegistry";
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
import { isMacOS } from "../lib/platform";
import { parentRelativePath } from "../lib/relativePath";
import type {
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

interface VaultBarModalProps {
  open: boolean;
  vault: VaultInfo | null;
  index: VaultSpotlightIndex;
  commands: CommandDescriptor[];
  undoLabel: string | null;
  redoLabel: string | null;
  getEffectiveShortcut: (commandId: string) => string | null;
  onOpenFile: (relativePath: string, options?: OpenFileOptions) => void;
  onRevealFolder: (folderPath: string) => void;
  onExecuteCommand: (commandId: string) => void;
  onNavigateToSetting: (settingId: string) => void;
  onClose: () => void;
}

type VaultBarResultItem =
  | { kind: "entry"; entry: VaultBarEntryHit }
  | { kind: "command"; command: CommandDescriptor; displayTitle: string }
  | { kind: "setting"; setting: SettingCatalogEntry }
  | { kind: "tag"; tagHit: VaultBarTagHit }
  | { kind: "tagged-file"; file: SpotlightFileEntry };

export function VaultBarModal({
  open,
  vault,
  index,
  commands,
  undoLabel,
  redoLabel,
  getEffectiveShortcut,
  onOpenFile,
  onRevealFolder,
  onExecuteCommand,
  onNavigateToSetting,
  onClose,
}: VaultBarModalProps) {
  const [rawInput, setRawInput] = useState("");
  const [folderScope, setFolderScope] = useState<string | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isMac = isMacOS();

  useEffect(() => {
    if (!open) {
      return;
    }
    setRawInput("");
    setFolderScope(null);
    setActiveTag(null);
    setSelectedIndex(0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [open]);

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

  const items = useMemo<VaultBarResultItem[]>(() => {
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
        .sort((a, b) => b.score - a.score || a.displayTitle.localeCompare(b.displayTitle));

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

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  const activateItem = (item: VaultBarResultItem) => {
    switch (item.kind) {
      case "entry":
        if (item.entry.kind === "folder") {
          onRevealFolder(item.entry.relativePath);
        } else {
          onOpenFile(item.entry.relativePath);
        }
        onClose();
        break;
      case "command":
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
        onOpenFile(item.file.relativePath);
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
      if (selected && selected.kind === "entry" && selected.entry.kind === "folder") {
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
      activateItem(items[selectedIndex]);
    }
  };

  const modeBadgeLabel =
    parsed.mode === "commands"
      ? "Commands"
      : parsed.mode === "settings"
        ? "Settings"
        : parsed.mode === "tags"
          ? "Tags"
          : "Files";

  const emptyMessage =
    parsed.mode === "files" && !vault
      ? "Open a vault to search files and folders, or type > for commands and , for settings."
      : parsed.mode === "tags" && !vault
        ? "Open a vault to browse tags."
        : parsed.mode === "tags" && !activeTag && index.files.length > 0
          ? "No #tags found in this vault."
          : "No matching results.";

  return (
    <div
      className="modal-backdrop vaultbar-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Vaultbar"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card vaultbar-card">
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
                  : "Search files, > commands, , settings, / tags..."
            }
            aria-label="Vaultbar query"
            onChange={(e) => {
              setRawInput(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          <span className="vaultbar-mode-pill">{modeBadgeLabel}</span>
        </div>

        <div
          ref={listRef}
          className="vaultbar-results"
          role="listbox"
          aria-label="Vaultbar results"
        >
          {items.length === 0 ? (
            <div className="modal-picker-empty">{emptyMessage}</div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;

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
                    onClick={() => activateItem(item)}
                  >
                    <span className="vaultbar-item-icon">
                      {isFolder ? <FolderIcon /> : <FileIcon />}
                    </span>
                    <span className="vaultbar-item-main">
                      <span className="vaultbar-item-title">{item.entry.name}</span>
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
                const tokens = formatShortcutTokens(
                  getEffectiveShortcut(item.command.id),
                  isMac,
                );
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
                    {tokens.length > 0 && (
                      <span className="kbd-group vaultbar-item-kbd">
                        {tokens.map((token, tIdx) => (
                          <span key={`${token}-${tIdx}`} className="kbd-part">
                            {tIdx > 0 && <span className="kbd-plus">+</span>}
                            <kbd className="kbd">{token}</kbd>
                          </span>
                        ))}
                      </span>
                    )}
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
                      {item.tagHit.count} note{item.tagHit.count === 1 ? "" : "s"}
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
                  onClick={() => activateItem(item)}
                >
                  <span className="vaultbar-item-icon">
                    <FileIcon />
                  </span>
                  <span className="vaultbar-item-main">
                    <span className="vaultbar-item-title">{item.file.name}</span>
                    {parent && <span className="vaultbar-item-sub">{parent}</span>}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
