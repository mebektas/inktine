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
} from "../types/vault";

interface UseInksyncOptions {
  core: CoreRuntime;
  vault: VaultInfo | null;
  vaultRef: MutableRefObject<VaultInfo | null>;
  refreshSpotlightIndex: () => void;
  setBookmarks: Dispatch<SetStateAction<VaultBookmarks>>;
  setVaultSettings: Dispatch<SetStateAction<VaultSettings>>;
  handleReloadSnippets: () => Promise<void>;
  onOpenInksyncSettings: () => void;
}

export function computeCountdownMinutes(
  nextSyncAtMs: number | null,
  nowMs: number,
): number | null {
  if (nextSyncAtMs === null) {
    return null;
  }
  const remainingMs = nextSyncAtMs - nowMs;
  if (remainingMs <= 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(remainingMs / 60_000));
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
  const [hasPendingChanges, setHasPendingChanges] = useState(false);
  const [nextSyncAtMs, setNextSyncAtMs] = useState<number | null>(null);
  const [countdownMinutes, setCountdownMinutes] = useState<number | null>(null);

  const syncingRef = useRef(false);
  const suppressDirtyRef = useRef(false);
  const mutationEpochRef = useRef(0);
  const vaultSessionRef = useRef(0);
  const statusRef = useRef<InksyncStatus | null>(null);
  statusRef.current = inksyncStatus;
  const hasPendingRef = useRef(false);
  hasPendingRef.current = hasPendingChanges;
  const nextSyncAtRef = useRef<number | null>(null);
  nextSyncAtRef.current = nextSyncAtMs;

  const scheduleCountdownIfEligible = useCallback((reset = false) => {
    const status = statusRef.current;
    if (
      !status ||
      !status.gitAvailable ||
      !status.config.enabled ||
      !status.hasSavedPassphrase ||
      status.config.autoSyncIntervalMinutes <= 0
    ) {
      setNextSyncAtMs(null);
      setCountdownMinutes(null);
      return;
    }

    if (!reset && nextSyncAtRef.current !== null) {
      return;
    }

    const minutes = status.config.autoSyncIntervalMinutes;
    const target = Date.now() + minutes * 60_000;
    setNextSyncAtMs(target);
    setCountdownMinutes(minutes);
  }, []);

  const applyPostSyncRefresh = useCallback(
    async (result: InksyncRunResult) => {
      suppressDirtyRef.current = true;
      try {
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
      } finally {
        suppressDirtyRef.current = false;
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
    ],
  );

  const handleRefreshInksyncStatus = useCallback(async () => {
    if (!vaultRef.current) {
      setInksyncStatus(null);
      setInksyncError(null);
      setInksyncSummary(null);
      setHasPendingChanges(false);
      setNextSyncAtMs(null);
      setCountdownMinutes(null);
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
        suppressDirtyRef.current = true;
        try {
          await core.documentStore.flushAll();
        } finally {
          suppressDirtyRef.current = false;
        }
        const epochAfterFlush = mutationEpochRef.current;

        const result = await vaultFs.syncNowInksync({
          passphrase: options?.passphrase ?? null,
          rememberPassphrase: options?.rememberPassphrase ?? null,
        });

        if (vaultSessionRef.current !== sessionAtStart) {
          return null;
        }

        setInksyncStatus(result.status);
        statusRef.current = result.status;
        if (mutationEpochRef.current === epochAfterFlush) {
          setHasPendingChanges(false);
          setNextSyncAtMs(null);
          setCountdownMinutes(null);
        } else {
          // User edited again while sync was in-flight; keep pending state and start fresh timer.
          setHasPendingChanges(true);
          scheduleCountdownIfEligible(true);
        }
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
        setNextSyncAtMs(null);
        setCountdownMinutes(null);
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
      scheduleCountdownIfEligible,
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
        suppressDirtyRef.current = true;
        try {
          await core.documentStore.flushAll();
        } finally {
          suppressDirtyRef.current = false;
        }
        const epochAfterFlush = mutationEpochRef.current;
        const result = await vaultFs.setupAndSyncInksync(request);
        if (vaultSessionRef.current === sessionAtStart) {
          setInksyncStatus(result.status);
          statusRef.current = result.status;
          if (mutationEpochRef.current === epochAfterFlush) {
            setHasPendingChanges(false);
            setNextSyncAtMs(null);
            setCountdownMinutes(null);
          } else {
            setHasPendingChanges(true);
            scheduleCountdownIfEligible(true);
          }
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
    [
      applyPostSyncRefresh,
      core.documentStore,
      core.undoManager,
      scheduleCountdownIfEligible,
      vaultRef,
    ],
  );

  const handleUpdateInksyncPreferences = useCallback(
    async (patch: InksyncPreferencesPatch): Promise<InksyncStatus> => {
      const next = await vaultFs.updateInksyncPreferences(patch);
      setInksyncStatus(next);
      statusRef.current = next;
      if (hasPendingRef.current) {
        if (next.config.autoSyncIntervalMinutes > 0 && next.hasSavedPassphrase) {
          const mins = next.config.autoSyncIntervalMinutes;
          setNextSyncAtMs(Date.now() + mins * 60_000);
          setCountdownMinutes(mins);
        } else {
          setNextSyncAtMs(null);
          setCountdownMinutes(null);
        }
      }
      return next;
    },
    [],
  );

  const handleForgetInksyncPassphrase = useCallback(async () => {
    const next = await vaultFs.forgetInksyncPassphrase();
    setInksyncStatus(next);
    setNextSyncAtMs(null);
    setCountdownMinutes(null);
    core.undoManager.notify("Inksync passphrase removed from OS keyring");
    return next;
  }, [core.undoManager]);

  const handleDisconnectInksync = useCallback(async () => {
    const next = await vaultFs.disconnectInksync();
    setInksyncStatus(next);
    setInksyncError(null);
    setInksyncSummary(null);
    setHasPendingChanges(false);
    setNextSyncAtMs(null);
    setCountdownMinutes(null);
    core.undoManager.notify("Inksync disconnected (local vault untouched)");
    return next;
  }, [core.undoManager]);

  const markLocalVaultDirty = useCallback(() => {
    if (suppressDirtyRef.current) {
      return;
    }
    const status = statusRef.current;
    if (!status?.config.enabled) {
      return;
    }
    mutationEpochRef.current += 1;
    setHasPendingChanges(true);
    // Reset the countdown after every local save/mutation (idle debounce).
    if (!syncingRef.current) {
      scheduleCountdownIfEligible(true);
    }
  }, [scheduleCountdownIfEligible]);

  // Track local vault mutations to drive the countdown badge and synced checkmark.
  useEffect(() => {
    if (!vault) {
      return;
    }

    const unsubs = [
      core.eventBus.on("file:saved", markLocalVaultDirty),
      core.eventBus.on("file:created", markLocalVaultDirty),
      core.eventBus.on("file:moved", markLocalVaultDirty),
      core.eventBus.on("file:deleted", markLocalVaultDirty),
      core.eventBus.on("bookmarks:changed", markLocalVaultDirty),
      core.eventBus.on("settings:vault-changed", markLocalVaultDirty),
    ];

    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [core.eventBus, markLocalVaultDirty, vault]);

  // Load status and optionally trigger auto-sync when a vault opens.
  useEffect(() => {
    vaultSessionRef.current += 1;
    const session = vaultSessionRef.current;

    if (!vault) {
      setInksyncStatus(null);
      setInksyncError(null);
      setInksyncSummary(null);
      setHasPendingChanges(false);
      setNextSyncAtMs(null);
      setCountdownMinutes(null);
      return;
    }

    let cancelled = false;
    setHasPendingChanges(false);
    setNextSyncAtMs(null);
    setCountdownMinutes(null);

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

  // Countdown ticker for pending local changes -> auto-syncs cleanly when timer hits 0.
  useEffect(() => {
    if (nextSyncAtMs === null) {
      setCountdownMinutes(null);
      return;
    }

    const tick = () => {
      const remaining = computeCountdownMinutes(nextSyncAtMs, Date.now());
      if (remaining === null || remaining <= 0) {
        setNextSyncAtMs(null);
        setCountdownMinutes(null);
        void handleSyncNow({ silent: true });
        return;
      }
      setCountdownMinutes(remaining);
    };

    tick();
    const timer = setInterval(tick, 10_000);
    return () => clearInterval(timer);
  }, [handleSyncNow, nextSyncAtMs]);

  // Quiet background poll when idle (no pending local edits) to pull remote updates.
  const idlePollMinutes =
    vault &&
    !hasPendingChanges &&
    inksyncStatus?.gitAvailable &&
    inksyncStatus.config.enabled &&
    inksyncStatus.hasSavedPassphrase
      ? inksyncStatus.config.autoSyncIntervalMinutes
      : 0;

  useEffect(() => {
    if (idlePollMinutes <= 0) {
      return;
    }
    const timer = setInterval(
      () => {
        if (!hasPendingRef.current && !syncingRef.current) {
          void handleSyncNow({ silent: true });
        }
      },
      idlePollMinutes * 60_000,
    );
    return () => clearInterval(timer);
  }, [handleSyncNow, idlePollMinutes]);

  return {
    inksyncStatus,
    inksyncSyncing,
    inksyncError,
    inksyncSummary,
    inksyncHasPendingChanges: hasPendingChanges,
    inksyncCountdownMinutes: countdownMinutes,
    handleRefreshInksyncStatus,
    handleSetupInksync,
    handleSyncNow,
    handleUpdateInksyncPreferences,
    handleForgetInksyncPassphrase,
    handleDisconnectInksync,
    markInksyncDirty: markLocalVaultDirty,
  };
}
