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

export function modKeyLabel(): string {
  return isMacOS() ? "Cmd" : "Ctrl";
}
