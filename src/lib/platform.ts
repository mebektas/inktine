export type WindowCornerMode = "rounded" | "square";

interface HighEntropyUserAgentValues {
  platformVersion?: string;
}

interface NavigatorUserAgentData {
  platform?: string;
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<HighEntropyUserAgentValues>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isMacOS(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const platform = navigator.platform || navigator.userAgent;
  return /mac/i.test(platform);
}

export function isWindows(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUserAgentData })
    .userAgentData;
  if (uaData?.platform) {
    return /win/i.test(uaData.platform);
  }
  const platform = navigator.platform || navigator.userAgent;
  return /win/i.test(platform);
}

export function modKeyLabel(): string {
  return isMacOS() ? "Cmd" : "Ctrl";
}

/**
 * Windows 11 reports platformVersion major >= 13 via User-Agent Client Hints;
 * Windows 10 reports 1..12 (and draws square DWM frames around frameless windows).
 */
export function resolveWindowsCornerMode(
  platformVersion: string | null | undefined,
): WindowCornerMode {
  if (!platformVersion) {
    return "square";
  }
  const major = Number.parseInt(platformVersion.split(".")[0] ?? "", 10);
  if (!Number.isFinite(major)) {
    return "square";
  }
  return major >= 13 ? "rounded" : "square";
}

export function applyWindowCornerMode(): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  if (!isWindows()) {
    root.dataset.windowCorners = "rounded";
    return;
  }

  // Start square synchronously on Windows to avoid a corner-gap flash on Windows 10.
  root.dataset.windowCorners = "square";

  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUserAgentData })
    .userAgentData;
  if (!uaData?.getHighEntropyValues) {
    return;
  }

  void uaData
    .getHighEntropyValues(["platformVersion"])
    .then((values) => {
      root.dataset.windowCorners = resolveWindowsCornerMode(
        values.platformVersion,
      );
    })
    .catch(() => {
      root.dataset.windowCorners = "square";
    });
}
