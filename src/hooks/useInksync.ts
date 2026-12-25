import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { CoreRuntime } from "../core/appRuntime";
import { formatError } from "../lib/errors";
import { vaultFs } from "../lib/vaultFs";
import type {
  InksyncPreferencesPatch,
  InksyncRunResult,
  InksyncSetupRequest,
  InksyncStatus,
  VaultBookmarks,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "../types/vault";

interface UseInksyncOptions {
  core: CoreRuntime;
  vault: VaultInfo | null;
  vaultRef: MutableRefObject<VaultInfo | null>;
  refreshSpotlightIndex: () => void;
  setBookmarks: Dispatch<SetStateAction<VaultBookmarks>>;
  setVaultTheme: Dispatch<SetStateAction<VaultTheme>>;
  setVaultSettings: Dispatch<SetStateAction<VaultSettings>>;
  handleReloadSnippets: () => Promise<void>;
  onOpenInksyncSettings: () => void;
}

export function formatInksyncSummary(result: InksyncRunResult): string {
  if (result.initializedRemote) {
    return `Inksync initialized (${result.totalSyncedFiles} encrypted files)`;
  }
  const parts: string[] = [];
  if (result.pushedFiles.length > 0) {
    parts.push(`${result.pushedFiles.length} uploaded`);
  }
  if (result.pulledFiles.length > 0) {
    parts.push(`${result.pulledFiles.length} downloaded`);
  }
  const deleted =
    result.deletedLocalFiles.length + result.deletedRemoteFiles.length;
  if (deleted > 0) {
    parts.push(`${deleted} removed`);
  }
  if (result.conflicts.length > 0) {
    parts.push(
      `${result.conflicts.length} conflict ${
        result.conflicts.length === 1 ? "copy" : "copies"
      } saved`,
    );
  }
  if (parts.length === 0) {
    return "Inksync: already up to date";
  }
  return `Inksync: ${parts.join(", ")}`;
}

export function useInksync({
  core,
  vault,
  vaultRef,
  refreshSpotlightIndex,
  setBookmarks,
  setVaultTheme,
  setVaultSettings,
  handleReloadSnippets,
  onOpenInksyncSettings,
}: UseInksyncOptions) {
  const [inksyncStatus, setInksyncStatus] = useState<InksyncStatus | null>(
    null,
  );
  const [inksyncSyncing, setInksyncSyncing] = useState(false);
  const [inksyncError, setInksyncError] = useState<string | null>(null);
  const [inksyncSummary, setInksyncSummary] = useState<string | null>(null);

  const syncingRef = useRef(false);
  const vaultSessionRef = useRef(0);
  const statusRef = useRef<InksyncStatus | null>(null);
  statusRef.current = inksyncStatus;

  const applyPostSyncRefresh = useCallback(
    async (result: InksyncRunResult) => {
      const hasFileChanges =
        result.pulledFiles.length > 0 || result.deletedLocalFiles.length > 0;

      if (hasFileChanges) {
        await core.vaultService.refreshTree().catch(() => {});
        refreshSpotlightIndex();

        for (const pulled of result.pulledFiles) {
          if (pulled.startsWith("attachments/")) {
            core.mediaCache.invalidate(pulled);
          } else if (!pulled.startsWith(".inktine/")) {
            await core.documentStore
              .handleExternalModified(pulled)
              .catch(() => {});
          }
        }
        for (const deleted of result.deletedLocalFiles) {
          if (deleted.startsWith("attachments/")) {
            core.mediaCache.invalidate(deleted);
          } else if (!deleted.startsWith(".inktine/")) {
            core.documentStore.handleExternalDeleted(deleted);
          }
        }
      }

      if (result.bookmarksChanged) {
        const nextBookmarks = await vaultFs.loadBookmarks().catch(() => null);
        if (nextBookmarks) {
          setBookmarks(nextBookmarks);
        }
      }
      if (result.themeChanged) {
        const nextTheme = await vaultFs.readVaultTheme().catch(() => null);
        if (nextTheme) {
          setVaultTheme(nextTheme);
        }
      }
      if (result.vaultSettingsChanged) {
        const nextSettings = await vaultFs
          .readVaultSettings()
          .catch(() => null);
        if (nextSettings) {
          setVaultSettings(nextSettings);
        }
      }
      if (result.snippetsChanged) {
        await handleReloadSnippets().catch(() => {});
      }
    },
    [
      core.documentStore,
      core.mediaCache,
      core.vaultService,
      handleReloadSnippets,
      refreshSpotlightIndex,
      setBookmarks,
      setVaultSettings,
      setVaultTheme,
    ],
  );

  const handleRefreshInksyncStatus = useCallback(async () => {
    if (!vaultRef.current) {
      setInksyncStatus(null);
      setInksyncError(null);
      setInksyncSummary(null);
      return null;
    }
    try {
      const next = await vaultFs.getInksyncStatus();
      setInksyncStatus(next);
      return next;
    } catch (err) {
      setInksyncError(formatError(err));
      return null;
    }
  }, [vaultRef]);

  const handleSyncNow = useCallback(
    async (options?: {
      passphrase?: string | null;
      rememberPassphrase?: boolean | null;
      silent?: boolean;
    }): Promise<InksyncRunResult | null> => {
      if (!vaultRef.current || syncingRef.current) {
        return null;
      }

      const currentStatus = statusRef.current;
      const hasPassphraseOverride = Boolean(options?.passphrase?.trim());
      if (
        !options?.silent &&
        currentStatus?.config.enabled &&
        !currentStatus.hasSavedPassphrase &&
        !hasPassphraseOverride
      ) {
        onOpenInksyncSettings();
        return null;
      }

      syncingRef.current = true;
      setInksyncSyncing(true);
      setInksyncError(null);
      const sessionAtStart = vaultSessionRef.current;

      try {
        // Flush pending 350ms autosaves so remote snapshots always capture the latest edits.
        await core.documentStore.flushAll();
        const result = await vaultFs.syncNowInksync({
          passphrase: options?.passphrase ?? null,
          rememberPassphrase: options?.rememberPassphrase ?? null,
        });

        if (vaultSessionRef.current !== sessionAtStart) {
          return null;
        }

        setInksyncStatus(result.status);
        await applyPostSyncRefresh(result);

        const summary = formatInksyncSummary(result);
        setInksyncSummary(summary);
        if (result.conflicts.length > 0) {
          core.undoManager.notify(summary, "error");
        } else if (
          !options?.silent ||
          result.pulledFiles.length > 0 ||
          result.deletedLocalFiles.length > 0
        ) {
          core.undoManager.notify(summary);
        }
        return result;
      } catch (err) {
        if (vaultSessionRef.current !== sessionAtStart) {
          return null;
        }
        const message = formatError(err);
        setInksyncError(message);
        void vaultFs
          .getInksyncStatus()
          .then((fresh) => {
            if (vaultSessionRef.current === sessionAtStart) {
              setInksyncStatus(fresh);
            }
          })
          .catch(() => {});
        if (!options?.silent) {
          core.undoManager.notify(`Inksync failed: ${message}`, "error");
        }
        return null;
      } finally {
        syncingRef.current = false;
        setInksyncSyncing(false);
      }
    },
    [
      applyPostSyncRefresh,
      core.documentStore,
      core.undoManager,
      onOpenInksyncSettings,
      vaultRef,
    ],
  );

  const handleSetupInksync = useCallback(
    async (request: InksyncSetupRequest): Promise<InksyncRunResult> => {
      if (!vaultRef.current) {
        throw new Error("Open a vault before configuring Inksync");
      }
      if (syncingRef.current) {
        throw new Error("Inksync is already running");
      }

      syncingRef.current = true;
      setInksyncSyncing(true);
      setInksyncError(null);
      const sessionAtStart = vaultSessionRef.current;

      try {
        await core.documentStore.flushAll();
        const result = await vaultFs.setupAndSyncInksync(request);
        if (vaultSessionRef.current === sessionAtStart) {
          setInksyncStatus(result.status);
          await applyPostSyncRefresh(result);
          const summary = formatInksyncSummary(result);
          setInksyncSummary(summary);
          core.undoManager.notify(summary);
        }
        return result;
      } catch (err) {
        const message = formatError(err);
        if (vaultSessionRef.current === sessionAtStart) {
          setInksyncError(message);
        }
        throw err;
      } finally {
        syncingRef.current = false;
        setInksyncSyncing(false);
      }
    },
    [applyPostSyncRefresh, core.documentStore, core.undoManager, vaultRef],
  );

  const handleUpdateInksyncPreferences = useCallback(
    async (patch: InksyncPreferencesPatch): Promise<InksyncStatus> => {
      const next = await vaultFs.updateInksyncPreferences(patch);
      setInksyncStatus(next);
      return next;
    },
    [],
  );

  const handleForgetInksyncPassphrase = useCallback(async () => {
    const next = await vaultFs.forgetInksyncPassphrase();
    setInksyncStatus(next);
    core.undoManager.notify("Inksync passphrase removed from OS keyring");
    return next;
  }, [core.undoManager]);

  const handleDisconnectInksync = useCallback(async () => {
    const next = await vaultFs.disconnectInksync();
    setInksyncStatus(next);
    setInksyncError(null);
    setInksyncSummary(null);
    core.undoManager.notify("Inksync disconnected (local vault untouched)");
    return next;
  }, [core.undoManager]);

  // Load status and optionally trigger auto-sync when a vault opens.
  useEffect(() => {
    vaultSessionRef.current += 1;
    const session = vaultSessionRef.current;

    if (!vault) {
      setInksyncStatus(null);
      setInksyncError(null);
      setInksyncSummary(null);
      return;
    }

    let cancelled = false;
    void vaultFs
      .getInksyncStatus()
      .then((loaded) => {
        if (cancelled || vaultSessionRef.current !== session) {
          return;
        }
        setInksyncStatus(loaded);
        setInksyncError(loaded.config.lastError ?? null);
        if (
          loaded.gitAvailable &&
          loaded.config.enabled &&
          loaded.config.autoSyncOnOpen &&
          loaded.hasSavedPassphrase
        ) {
          void handleSyncNow({ silent: true });
        }
      })
      .catch(() => {
        if (!cancelled && vaultSessionRef.current === session) {
          setInksyncStatus(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [handleSyncNow, vault]);

  // Background periodic auto-sync when enabled and unlocked.
  const intervalMinutes =
    vault &&
    inksyncStatus?.gitAvailable &&
    inksyncStatus.config.enabled &&
    inksyncStatus.hasSavedPassphrase
      ? inksyncStatus.config.autoSyncIntervalMinutes
      : 0;

  useEffect(() => {
    if (intervalMinutes <= 0) {
      return;
    }
    const timer = setInterval(
      () => {
        void handleSyncNow({ silent: true });
      },
      intervalMinutes * 60_000,
    );
    return () => clearInterval(timer);
  }, [handleSyncNow, intervalMinutes]);

  return {
    inksyncStatus,
    inksyncSyncing,
    inksyncError,
    inksyncSummary,
    handleRefreshInksyncStatus,
    handleSetupInksync,
    handleSyncNow,
    handleUpdateInksyncPreferences,
    handleForgetInksyncPassphrase,
    handleDisconnectInksync,
  };
}
