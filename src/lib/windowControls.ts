import { getCurrentWindow } from "@tauri-apps/api/window";

function hasTauriInternals(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!hasTauriInternals()) {
    return false;
  }
  try {
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

export async function subscribeWindowMaximized(
  onChange: (maximized: boolean) => void,
): Promise<() => void> {
  if (!hasTauriInternals()) {
    return () => {};
  }
  try {
    const appWindow = getCurrentWindow();
    const unlisten = await appWindow.onResized(() => {
      void appWindow.isMaximized().then(onChange).catch(() => {});
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function minimizeWindow(): Promise<void> {
  if (!hasTauriInternals()) {
    return;
  }
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  if (!hasTauriInternals()) {
    return;
  }
  await getCurrentWindow().toggleMaximize();
}

export async function closeWindow(): Promise<void> {
  if (!hasTauriInternals()) {
    return;
  }
  await getCurrentWindow().close();
}

/**
 * Intercepts native and programmatic close requests, flushes pending work, and
 * finalizes with `destroy()` so `onCloseRequested` never re-enters recursively.
 */
export async function subscribeWindowCloseRequested(
  onBeforeClose: () => Promise<void>,
): Promise<() => void> {
  if (!hasTauriInternals()) {
    return () => {};
  }
  try {
    const appWindow = getCurrentWindow();
    let closing = false;
    const unlisten = await appWindow.onCloseRequested(async (event) => {
      event.preventDefault();
      if (closing) {
        return;
      }
      closing = true;
      try {
        await onBeforeClose();
      } finally {
        await appWindow.destroy().catch(() => {});
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export type WindowResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

export async function startWindowDragging(): Promise<void> {
  if (!hasTauriInternals()) {
    return;
  }
  await getCurrentWindow().startDragging();
}

export async function startWindowResizeDragging(
  direction: WindowResizeDirection,
): Promise<void> {
  if (!hasTauriInternals()) {
    return;
  }
  await getCurrentWindow().startResizeDragging(direction);
}
