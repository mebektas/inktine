import type { AppSettings } from "../types/vault";

export const DEFAULT_PANEL_WIDTH = 260;
export const MIN_PANEL_WIDTH = 180;
export const MAX_PANEL_WIDTH = 520;
export const KEYBOARD_RESIZE_STEP = 16;

export const DEFAULT_ZOOM = 1.0;
export const MIN_ZOOM = 0.75;
export const MAX_ZOOM = 1.5;
export const ZOOM_STEP = 0.1;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  zoomLevel: DEFAULT_ZOOM,
  swapSidebars: false,
  sidebarOpen: true,
  rightPanelOpen: false,
  leftSidebarWidth: DEFAULT_PANEL_WIDTH,
  rightPanelWidth: DEFAULT_PANEL_WIDTH,
};

export function clampPanelWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_PANEL_WIDTH;
  }
  return Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, Math.round(width)));
}

export function clampZoomLevel(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return DEFAULT_ZOOM;
  }
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  return Math.round(clamped * 100) / 100;
}

export function stepZoomLevel(
  current: number,
  action: "in" | "out" | "reset",
): number {
  if (action === "reset") {
    return DEFAULT_ZOOM;
  }
  const base = clampZoomLevel(current);
  const delta = action === "in" ? ZOOM_STEP : -ZOOM_STEP;
  return clampZoomLevel(base + delta);
}

export function formatZoomPercent(zoom: number): string {
  return `${Math.round(clampZoomLevel(zoom) * 100)}%`;
}

/**
 * Compute a panel's new width from a pointer drag delta.
 * A panel docked on the physical left grows rightward (`+deltaX`);
 * a panel docked on the physical right grows leftward (`-deltaX`).
 */
export function computeResizedWidth(
  startWidth: number,
  deltaX: number,
  physicalSide: "left" | "right",
): number {
  const signedDelta = physicalSide === "left" ? deltaX : -deltaX;
  return clampPanelWidth(startWidth + signedDelta);
}

export function applyPanelWidthCssVar(
  cssVarName: "--sidebar-width" | "--right-panel-width",
  width: number,
): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.style.setProperty(
    cssVarName,
    `${clampPanelWidth(width)}px`,
  );
}

export function applyAllPanelWidthCssVars(settings: AppSettings): void {
  applyPanelWidthCssVar("--sidebar-width", settings.leftSidebarWidth);
  applyPanelWidthCssVar("--right-panel-width", settings.rightPanelWidth);
}

export interface SettingsPersister {
  schedule: (settings: AppSettings) => void;
  flush: () => Promise<void>;
}

/**
 * Serializes `AppSettings` writes and coalesces rapid updates so only the latest
 * snapshot is persisted after an in-flight write completes.
 */
export function createSettingsPersister(
  write: (settings: AppSettings) => Promise<AppSettings>,
  onError: (err: unknown) => void,
): SettingsPersister {
  let inFlight: Promise<void> | null = null;
  let queued: AppSettings | null = null;

  const drain = async (): Promise<void> => {
    while (queued !== null) {
      const next = queued;
      queued = null;
      try {
        await write(next);
      } catch (err) {
        onError(err);
      }
    }
  };

  return {
    schedule(settings: AppSettings): void {
      queued = settings;
      if (inFlight !== null) {
        return;
      }
      inFlight = drain().finally(() => {
        inFlight = null;
        if (queued !== null) {
          this.schedule(queued);
        }
      });
    },
    async flush(): Promise<void> {
      while (inFlight !== null) {
        await inFlight;
      }
    },
  };
}
