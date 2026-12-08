import { useEffect, useRef } from "react";

export function useEscapeKey(
  active: boolean,
  onEscape: () => void,
  options?: { stopPropagation?: boolean },
): void {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const stopPropagation = options?.stopPropagation ?? false;

  useEffect(() => {
    if (!active) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (stopPropagation) {
          event.stopPropagation();
        }
        onEscapeRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, stopPropagation]);
}
