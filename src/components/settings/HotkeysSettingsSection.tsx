import { useEffect, useMemo, useState } from "react";
import {
  UNBOUND_SHORTCUT,
  captureShortcutFromKeyEvent,
  formatShortcutTokens,
  getModifierTokensFromEvent,
  type CommandDescriptor,
  type ShortcutConflict,
} from "../../core/commandRegistry";
import type { KeybindingsMap } from "../../types/vault";
import { CloseIcon, ResetIcon } from "../Icons";
import { ShortcutBadges } from "../ShortcutBadges";
import { rowHighlightClass } from "./SettingsPrimitives";

interface PendingConflictPrompt {
  commandId: string;
  canonicalShortcut: string;
  conflicts: CommandDescriptor[];
}

export interface HotkeysSettingsSectionProps {
  commands: CommandDescriptor[];
  userKeybindings: KeybindingsMap;
  shortcutConflicts: ShortcutConflict[];
  isMac: boolean;
  highlightedSettingId: string | null;
  getEffectiveShortcut: (commandId: string) => string | null;
  findConflictingCommands: (
    shortcut: string,
    excludeCommandId: string,
  ) => CommandDescriptor[];
  onSetCommandRoutingSuspended: (suspended: boolean) => void;
  onUpdateKeybinding: (
    commandId: string,
    shortcut: string | null,
    reassignConflictIds?: string[],
  ) => void;
}

export function HotkeysSettingsSection({
  commands,
  userKeybindings,
  shortcutConflicts,
  isMac,
  highlightedSettingId,
  getEffectiveShortcut,
  findConflictingCommands,
  onSetCommandRoutingSuspended,
  onUpdateKeybinding,
}: HotkeysSettingsSectionProps) {
  const [recordingCommandId, setRecordingCommandId] = useState<string | null>(
    null,
  );
  const [liveModifierTokens, setLiveModifierTokens] = useState<string[]>([]);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] =
    useState<PendingConflictPrompt | null>(null);
  const [hotkeyFilter, setHotkeyFilter] = useState("");

  const conflictedIds = new Set(
    shortcutConflicts.flatMap((conflict) => conflict.commandIds),
  );

  // Suspend global command shortcuts while recording a hotkey so pressed keys
  // never trigger unrelated actions.
  useEffect(() => {
    if (!recordingCommandId) {
      onSetCommandRoutingSuspended(false);
      return;
    }

    onSetCommandRoutingSuspended(true);
    setLiveModifierTokens([]);

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const captured = captureShortcutFromKeyEvent(event, isMac);
      if (captured.kind === "cancel") {
        setRecordingCommandId(null);
        setLiveModifierTokens([]);
        setShortcutError(null);
        setPendingConflict(null);
        return;
      }
      if (captured.kind === "modifiers") {
        setLiveModifierTokens(captured.tokens);
        return;
      }
      if (captured.kind === "invalid") {
        setLiveModifierTokens([]);
        setShortcutError(captured.message);
        return;
      }

      setLiveModifierTokens([]);
      setShortcutError(null);
      const conflicts = findConflictingCommands(
        captured.canonical,
        recordingCommandId,
      );
      if (conflicts.length > 0) {
        setPendingConflict({
          commandId: recordingCommandId,
          canonicalShortcut: captured.canonical,
          conflicts,
        });
        setRecordingCommandId(null);
        return;
      }

      setRecordingCommandId(null);
      setPendingConflict(null);
      onUpdateKeybinding(recordingCommandId, captured.canonical);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      setLiveModifierTokens(getModifierTokensFromEvent(event, isMac));
    };

    const onBlur = () => {
      setRecordingCommandId(null);
      setLiveModifierTokens([]);
    };

    const onMouseDownOutside = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(".hotkey-capture-btn")
      ) {
        return;
      }
      setRecordingCommandId(null);
      setLiveModifierTokens([]);
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("mousedown", onMouseDownOutside, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("mousedown", onMouseDownOutside, true);
      onSetCommandRoutingSuspended(false);
    };
  }, [
    findConflictingCommands,
    isMac,
    onSetCommandRoutingSuspended,
    onUpdateKeybinding,
    recordingCommandId,
  ]);

  const filteredCommands = useMemo(() => {
    const needle = hotkeyFilter.trim().toLowerCase();
    if (!needle) {
      return commands;
    }
    return commands.filter((cmd) => {
      const shortcutText = formatShortcutTokens(
        getEffectiveShortcut(cmd.id),
        isMac,
      )
        .join(" ")
        .toLowerCase();
      return (
        cmd.title.toLowerCase().includes(needle) ||
        cmd.category.toLowerCase().includes(needle) ||
        cmd.id.toLowerCase().includes(needle) ||
        shortcutText.includes(needle)
      );
    });
  }, [commands, getEffectiveShortcut, hotkeyFilter, isMac]);

  return (
    <section
      data-setting-id="hotkeys.bindings"
      className={`settings-panel${rowHighlightClass(highlightedSettingId, "hotkeys.bindings")}`}
      aria-labelledby="settings-hotkeys-title"
    >
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-hotkeys-title" className="settings-panel-title">
            Hotkeys
          </h2>
          <p className="settings-panel-desc">
            Click any shortcut badge to record a new key combination. Press{" "}
            <code>Esc</code> to cancel recording. Saved globally in{" "}
            <code>settings.json</code>.
          </p>
        </div>
        <div className="settings-panel-actions">
          <input
            type="text"
            className="settings-input"
            value={hotkeyFilter}
            placeholder="Filter commands..."
            aria-label="Filter hotkey commands"
            onChange={(e) => setHotkeyFilter(e.target.value)}
          />
        </div>
      </header>

      {shortcutConflicts.length > 0 && (
        <div className="settings-banner settings-banner-error" role="alert">
          <span>
            {shortcutConflicts.length} shortcut conflict
            {shortcutConflicts.length > 1 ? "s" : ""} active:{" "}
            {shortcutConflicts
              .map((c) => `${c.shortcut} (${c.commandIds.join(", ")})`)
              .join("; ")}
          </span>
        </div>
      )}

      {shortcutError && (
        <div className="settings-banner settings-banner-error" role="alert">
          <span>{shortcutError}</span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => setShortcutError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {pendingConflict && (
        <div className="settings-banner settings-banner-warning" role="alert">
          <span>
            <ShortcutBadges
              shortcut={pendingConflict.canonicalShortcut}
              isMac={isMac}
            />{" "}
            is already assigned to{" "}
            <strong>
              {pendingConflict.conflicts.map((c) => c.title).join(", ")}
            </strong>
            . Reassign it to this command?
          </span>
          <div className="settings-panel-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onUpdateKeybinding(
                  pendingConflict.commandId,
                  pendingConflict.canonicalShortcut,
                  pendingConflict.conflicts.map((c) => c.id),
                );
                setPendingConflict(null);
              }}
            >
              Reassign
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setPendingConflict(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="settings-keybindings-list">
        {filteredCommands.map((command) => {
          const effective = getEffectiveShortcut(command.id);
          const hasOverride = userKeybindings[command.id] !== undefined;
          const isRecording = recordingCommandId === command.id;
          const isConflicted = conflictedIds.has(command.id);

          return (
            <div key={command.id} className="settings-row">
              <div className="settings-row-info">
                <span className="settings-row-label">
                  {command.category}: {command.title}
                </span>
                <span className="settings-cmd-id">{command.id}</span>
              </div>

              <div className="settings-control">
                {isConflicted && (
                  <span className="settings-conflict-tag">Conflict</span>
                )}

                <button
                  type="button"
                  className={`hotkey-capture-btn${isRecording ? " is-recording" : ""}`}
                  aria-label={`Record shortcut for ${command.title}`}
                  title={
                    isRecording
                      ? "Press key combination (Esc to cancel)"
                      : "Click to record shortcut"
                  }
                  onClick={() => {
                    setPendingConflict(null);
                    setShortcutError(null);
                    setRecordingCommandId((prev) =>
                      prev === command.id ? null : command.id,
                    );
                  }}
                >
                  {isRecording ? (
                    liveModifierTokens.length > 0 ? (
                      <span className="kbd-group">
                        {liveModifierTokens.map((token, idx) => (
                          <span key={`${token}-${idx}`} className="kbd-part">
                            {idx > 0 && <span className="kbd-plus">+</span>}
                            <kbd className="kbd">{token}</kbd>
                          </span>
                        ))}
                        <span className="kbd-plus">+</span>
                        <span className="hotkey-recording-hint">...</span>
                      </span>
                    ) : (
                      <span className="hotkey-recording-hint">
                        Press keys...
                      </span>
                    )
                  ) : (
                    <ShortcutBadges shortcut={effective} isMac={isMac} />
                  )}
                </button>

                <button
                  type="button"
                  className="icon-btn settings-reset-btn"
                  disabled={!hasOverride}
                  title={
                    hasOverride
                      ? "Reset to default shortcut"
                      : "Using default shortcut"
                  }
                  aria-label={`Reset shortcut for ${command.title}`}
                  onClick={() => {
                    setPendingConflict(null);
                    setShortcutError(null);
                    onUpdateKeybinding(command.id, null);
                  }}
                >
                  <ResetIcon />
                </button>

                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  disabled={effective === null}
                  title="Remove shortcut"
                  aria-label={`Unbind shortcut for ${command.title}`}
                  onClick={() => {
                    setPendingConflict(null);
                    setShortcutError(null);
                    onUpdateKeybinding(command.id, UNBOUND_SHORTCUT);
                  }}
                >
                  <CloseIcon />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
