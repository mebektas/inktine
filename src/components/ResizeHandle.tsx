import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_PANEL_WIDTH,
  KEYBOARD_RESIZE_STEP,
  MAX_PANEL_WIDTH,
  MIN_PANEL_WIDTH,
  applyPanelWidthCssVar,
  computeResizedWidth,
} from "../core/layoutSettings";

interface ResizeHandleProps {
  label: string;
  physicalSide: "left" | "right";
  cssVarName: "--sidebar-width" | "--right-panel-width";
  currentWidth: number;
  onCommitWidth: (width: number) => void;
}

export function ResizeHandle({
  label,
  physicalSide,
  cssVarName,
  currentWidth,
  onCommitWidth,
}: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    latestWidth: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      document.body.classList.remove("is-resizing-col");
    };
  }, []);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: currentWidth,
      latestWidth: currentWidth,
    };
    setDragging(true);
    document.body.classList.add("is-resizing-col");
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const nextWidth = computeResizedWidth(
      drag.startWidth,
      event.clientX - drag.startX,
      physicalSide,
    );
    drag.latestWidth = nextWidth;
    applyPanelWidthCssVar(cssVarName, nextWidth);
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragStateRef.current = null;
    setDragging(false);
    document.body.classList.remove("is-resizing-col");

    if (drag.latestWidth !== drag.startWidth) {
      onCommitWidth(drag.latestWidth);
    }
  };

  const handleDoubleClick = () => {
    applyPanelWidthCssVar(cssVarName, DEFAULT_PANEL_WIDTH);
    if (currentWidth !== DEFAULT_PANEL_WIDTH) {
      onCommitWidth(DEFAULT_PANEL_WIDTH);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta =
        event.key === "ArrowRight" ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP;
      const nextWidth = computeResizedWidth(currentWidth, delta, physicalSide);
      if (nextWidth !== currentWidth) {
        applyPanelWidthCssVar(cssVarName, nextWidth);
        onCommitWidth(nextWidth);
      }
    } else if (event.key === "Home") {
      event.preventDefault();
      handleDoubleClick();
    }
  };

  return (
    <div
      className={`resize-handle${dragging ? " is-dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={MIN_PANEL_WIDTH}
      aria-valuemax={MAX_PANEL_WIDTH}
      aria-valuenow={currentWidth}
      tabIndex={0}
      title={`${label} (double-click to reset)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
    />
  );
}
