import { describe, expect, it } from "vitest";
import {
  computeCountdownMinutes,
  formatInksyncSummary,
} from "../../hooks/useInksync";
import type { InksyncRunResult, InksyncStatus } from "../../types/vault";
import {
  SETTINGS_SECTIONS,
  filterSettingsCatalog,
  findSettingById,
} from "../settingsCatalog";

function makeBaseStatus(): InksyncStatus {
  return {
    gitAvailable: true,
    gitVersion: "git version 2.47.0",
    config: {
      enabled: true,
      remoteUrl: "https://github.com/example/vault.git",
      branch: "main",
      authMode: "system",
      autoSyncOnOpen: true,
      autoSyncIntervalMinutes: 5,
      deviceName: "workstation",
      rememberPassphrase: true,
      lastConflicts: [],
    },
    hasSavedPassphrase: true,
    hasSavedToken: false,
  };
}

function makeRunResult(overrides: Partial<InksyncRunResult> = {}): InksyncRunResult {
  return {
    status: makeBaseStatus(),
    pushed: false,
    pulledFiles: [],
    pushedFiles: [],
    deletedLocalFiles: [],
    deletedRemoteFiles: [],
    conflicts: [],
    bookmarksChanged: false,
    snippetsChanged: false,
    vaultSettingsChanged: false,
    totalSyncedFiles: 12,
    initializedRemote: false,
    ...overrides,
  };
}

describe("Inksync catalog and summary helpers", () => {
  it("registers Inksync in settings sections and searchable catalog", () => {
    expect(SETTINGS_SECTIONS.some((s) => s.id === "inksync")).toBe(true);
    expect(findSettingById("inksync.connection")?.section).toBe("inksync");
    expect(findSettingById("inksync.autoSync")?.section).toBe("inksync");
    expect(findSettingById("inksync.security")?.section).toBe("inksync");

    const hits = filterSettingsCatalog("inksync encrypted");
    expect(hits.some((item) => item.settingId === "inksync.connection")).toBe(
      true,
    );
  });

  it("formats concise summaries for init, up-to-date, transfers, and conflicts", () => {
    expect(
      formatInksyncSummary(
        makeRunResult({ initializedRemote: true, totalSyncedFiles: 7 }),
      ),
    ).toBe("Inksync initialized (7 encrypted files)");

    expect(formatInksyncSummary(makeRunResult())).toBe(
      "Inksync: already up to date",
    );

    expect(
      formatInksyncSummary(
        makeRunResult({
          pushed: true,
          pushedFiles: ["a.md", "b.md"],
          pulledFiles: ["c.md"],
          deletedLocalFiles: ["old.md"],
          conflicts: [
            {
              relativePath: "a.md",
              conflictCopyPath: "a (inksync conflict 2026-12-25 16-00-00).md",
              detectedAtMs: 1_766_678_400_000,
            },
          ],
        }),
      ),
    ).toBe("Inksync: 2 uploaded, 1 downloaded, 1 removed, 1 conflict copy saved");
  });

  it("computes remaining countdown minutes for auto-sync badge", () => {
    const base = 1_700_000_000_000;
    expect(computeCountdownMinutes(null, base)).toBeNull();
    expect(computeCountdownMinutes(base + 5 * 60_000, base)).toBe(5);
    expect(computeCountdownMinutes(base + 10 * 60_000, base)).toBe(10);
    expect(computeCountdownMinutes(base + 4 * 60_000 + 1_000, base)).toBe(5);
    expect(computeCountdownMinutes(base + 4 * 60_000, base)).toBe(4);
    expect(computeCountdownMinutes(base + 15_000, base)).toBe(1);
    expect(computeCountdownMinutes(base, base)).toBe(0);
    expect(computeCountdownMinutes(base - 1_000, base)).toBe(0);
  });
});
