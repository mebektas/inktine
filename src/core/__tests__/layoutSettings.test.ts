import { describe, expect, it, vi } from "vitest";
import type { AppSettings } from "../../types/vault";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_WIDTH,
  DEFAULT_ZOOM,
  MAX_PANEL_WIDTH,
  MAX_ZOOM,
  MIN_PANEL_WIDTH,
  MIN_ZOOM,
  clampPanelWidth,
  clampZoomLevel,
  computeResizedWidth,
  formatZoomPercent,
  stepZoomLevel,
} from "../layoutSettings";
import { createAsyncPersister } from "../themeEngine";

describe("layoutSettings helpers", () => {
  it("clamps panel widths cleanly and handles non-finite inputs", () => {
    expect(clampPanelWidth(100)).toBe(MIN_PANEL_WIDTH);
    expect(clampPanelWidth(900)).toBe(MAX_PANEL_WIDTH);
    expect(clampPanelWidth(275.6)).toBe(276);
    expect(clampPanelWidth(Number.NaN)).toBe(DEFAULT_PANEL_WIDTH);
    expect(clampPanelWidth(Number.POSITIVE_INFINITY)).toBe(DEFAULT_PANEL_WIDTH);
  });

  it("computes resize widths accurately for both physical sides (including swapped panels)", () => {
    // Physical left panel grows when dragged right (+deltaX).
    expect(computeResizedWidth(260, 40, "left")).toBe(300);
    expect(computeResizedWidth(260, -200, "left")).toBe(MIN_PANEL_WIDTH);

    // Physical right panel grows when dragged left (-deltaX).
    expect(computeResizedWidth(260, -40, "right")).toBe(300);
    expect(computeResizedWidth(260, 200, "right")).toBe(MIN_PANEL_WIDTH);
    expect(computeResizedWidth(260, -400, "right")).toBe(MAX_PANEL_WIDTH);
  });

  it("steps zoom levels cleanly without floating-point drift and respects bounds", () => {
    expect(stepZoomLevel(1.0, "in")).toBe(1.1);
    expect(stepZoomLevel(1.1, "in")).toBe(1.2);
    expect(stepZoomLevel(1.45, "in")).toBe(MAX_ZOOM);
    expect(stepZoomLevel(0.8, "out")).toBe(MIN_ZOOM);
    expect(stepZoomLevel(1.3, "reset")).toBe(DEFAULT_ZOOM);
    expect(clampZoomLevel(Number.NaN)).toBe(DEFAULT_ZOOM);
    expect(formatZoomPercent(1.2)).toBe("120%");
    expect(formatZoomPercent(0.75)).toBe("75%");
  });

  it("serializes and coalesces rapid AppSettings writes in order", async () => {
    let releaseFirst!: () => void;
    const written: AppSettings[] = [];
    const write = vi.fn().mockImplementation((settings: AppSettings) => {
      written.push(settings);
      if (written.length === 1) {
        return new Promise<AppSettings>((resolve) => {
          releaseFirst = () => resolve(settings);
        });
      }
      return Promise.resolve(settings);
    });
    const onError = vi.fn();

    const persister = createAsyncPersister(write, onError);

    const s1: AppSettings = { ...DEFAULT_APP_SETTINGS, leftSidebarWidth: 280 };
    const s2: AppSettings = { ...DEFAULT_APP_SETTINGS, leftSidebarWidth: 320 };
    const s3: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      leftSidebarWidth: 360,
      swapSidebars: true,
    };

    persister.schedule(s1);
    persister.schedule(s2);
    persister.schedule(s3);

    expect(write).toHaveBeenCalledTimes(1);
    releaseFirst();
    await persister.flush();

    // s2 was coalesced away; only s1 (started immediately) and latest s3 were persisted.
    expect(written).toEqual([s1, s3]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("forwards write errors and continues persisting subsequent updates", async () => {
    const write = vi
      .fn()
      .mockRejectedValueOnce(new Error("disk busy"))
      .mockResolvedValueOnce(DEFAULT_APP_SETTINGS);
    const onError = vi.fn();
    const persister = createAsyncPersister(write, onError);

    persister.schedule({ ...DEFAULT_APP_SETTINGS, zoomLevel: 1.1 });
    await persister.flush();
    expect(onError).toHaveBeenCalledTimes(1);

    persister.schedule({ ...DEFAULT_APP_SETTINGS, zoomLevel: 1.2 });
    await persister.flush();
    expect(write).toHaveBeenCalledTimes(2);
  });
});
