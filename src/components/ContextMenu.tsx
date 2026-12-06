import { useEffect, useLayoutEffect, useRef } from "react";
import { CheckIcon } from "./Icons";

export type ContextMenuEntry =
  | {
      kind: "item";
      id: string;
      label: string;
      shortcut?: string;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
      onSelect: () => void;
    }
  | {
      kind: "separator";
      id: string;
    };

export interface ContextMenuState {
  id?: string;
  x: number;
  y: number;
  placement?: "below" | "above";
  label: string;
  items: ContextMenuEntry[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 8;

export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(
      VIEWPORT_MARGIN,
      window.innerWidth - rect.width - VIEWPORT_MARGIN,
    );
    const maxY = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - rect.height - VIEWPORT_MARGIN,
    );
    const desiredY = menu.placement === "above" ? menu.y - rect.height : menu.y;
    const clampedX = Math.min(Math.max(VIEWPORT_MARGIN, menu.x), maxX);
    const clampedY = Math.min(Math.max(VIEWPORT_MARGIN, desiredY), maxY);

    el.style.setProperty("--menu-x", `${Math.round(clampedX)}px`);
    el.style.setProperty("--menu-y", `${Math.round(clampedY)}px`);
  }, [menu]);

  useEffect(() => {
    if (!menu) {
      return;
    }
    const onMouseDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onBlur = () => onClose();

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu, onClose]);

  if (!menu) {
    return null;
  }

  const hasCheckedColumn = menu.items.some(
    (item) => item.kind === "item" && item.checked !== undefined,
  );

  return (
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      aria-label={menu.label}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {menu.items.map((entry) => {
        if (entry.kind === "separator") {
          return (
            <div
              key={entry.id}
              className="context-menu-separator"
              role="separator"
            />
          );
        }

        return (
          <button
            key={entry.id}
            type="button"
            className={`context-menu-item${entry.danger ? " context-menu-item-danger" : ""}`}
            role={entry.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            aria-checked={entry.checked}
            disabled={entry.disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
          >
            {hasCheckedColumn && (
              <span className="context-menu-check" aria-hidden="true">
                {entry.checked ? <CheckIcon /> : null}
              </span>
            )}
            <span className="context-menu-item-label">{entry.label}</span>
            {entry.shortcut && (
              <span className="context-menu-shortcut">{entry.shortcut}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
