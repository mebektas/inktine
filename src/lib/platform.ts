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

export function isModPressed(event: KeyboardEvent): boolean {
  return isMacOS()
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}
