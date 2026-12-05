import { isMacOS } from "../lib/platform";
import {
  startWindowResizeDragging,
  type WindowResizeDirection,
} from "../lib/windowControls";

interface WindowResizeFrameProps {
  disabled: boolean;
}

const RESIZE_ZONES: { direction: WindowResizeDirection; className: string }[] = [
  { direction: "North", className: "window-resize-n" },
  { direction: "South", className: "window-resize-s" },
  { direction: "West", className: "window-resize-w" },
  { direction: "East", className: "window-resize-e" },
  { direction: "NorthWest", className: "window-resize-nw" },
  { direction: "NorthEast", className: "window-resize-ne" },
  { direction: "SouthWest", className: "window-resize-sw" },
  { direction: "SouthEast", className: "window-resize-se" },
];

/**
 * Ultra-thin outer edge and corner strips that invoke Tauri's native
 * `startResizeDragging` on Linux/Windows. Disabled on macOS and when maximized.
 */
export function WindowResizeFrame({ disabled }: WindowResizeFrameProps) {
  if (disabled || isMacOS()) {
    return null;
  }

  return (
    <>
      {RESIZE_ZONES.map(({ direction, className }) => (
        <div
          key={direction}
          className={`window-resize-zone ${className}`}
          aria-hidden="true"
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return;
            }
            event.preventDefault();
            void startWindowResizeDragging(direction).catch(() => {});
          }}
        />
      ))}
    </>
  );
}
