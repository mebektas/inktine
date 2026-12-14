import {
  type ComponentType,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CheckIcon, ChevronRightIcon } from "./Icons";

type ContextMenuIcon = ComponentType<{ className?: string }>;

export type ContextMenuEntry =
  | {
      kind: "item";
      id: string;
      label: string;
      icon?: ContextMenuIcon;
      shortcut?: string;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
      onSelect: () => void;
    }
  | {
      kind: "submenu";
      id: string;
      label: string;
      icon?: ContextMenuIcon;
      disabled?: boolean;
      items: ContextMenuEntry[];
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

interface SubmenuAnchor {
  id: string;
  label: string;
  items: ContextMenuEntry[];
  anchorRect: DOMRect;
}

const VIEWPORT_MARGIN = 8;
const SUBMENU_GAP = 4;

function isFocusableEntry(
  entry: ContextMenuEntry,
): entry is Exclude<ContextMenuEntry, { kind: "separator" }> {
  return entry.kind !== "separator" && !entry.disabled;
}

function SubmenuPanel({
  submenu,
  onCloseAll,
  onMouseEnterPanel,
  activeIndex,
  onHoverIndex,
}: {
  submenu: SubmenuAnchor;
  onCloseAll: () => void;
  onMouseEnterPanel: () => void;
  activeIndex: number;
  onHoverIndex: (index: number) => void;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const { anchorRect } = submenu;
    const fitsRight =
      anchorRect.right + SUBMENU_GAP + rect.width + VIEWPORT_MARGIN <=
      window.innerWidth;
    const desiredX = fitsRight
      ? anchorRect.right + SUBMENU_GAP
      : anchorRect.left - SUBMENU_GAP - rect.width;
    const maxX = Math.max(
      VIEWPORT_MARGIN,
      window.innerWidth - rect.width - VIEWPORT_MARGIN,
    );
    const maxY = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - rect.height - VIEWPORT_MARGIN,
    );
    const clampedX = Math.min(Math.max(VIEWPORT_MARGIN, desiredX), maxX);
    const clampedY = Math.min(Math.max(VIEWPORT_MARGIN, anchorRect.top - 5), maxY);

    el.style.setProperty("--menu-x", `${Math.round(clampedX)}px`);
    el.style.setProperty("--menu-y", `${Math.round(clampedY)}px`);
  }, [submenu]);

  const hasChecked = submenu.items.some(
    (entry) => entry.kind === "item" && entry.checked !== undefined,
  );
  const hasIcons = submenu.items.some(
    (entry) => entry.kind !== "separator" && entry.icon !== undefined,
  );

  return (
    <div
      ref={panelRef}
      className="context-menu context-menu-submenu"
      role="menu"
      aria-label={submenu.label}
      onMouseEnter={onMouseEnterPanel}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {submenu.items.map((entry, idx) => {
        if (entry.kind === "separator") {
          return (
            <div
              key={entry.id}
              className="context-menu-separator"
              role="separator"
            />
          );
        }
        if (entry.kind === "submenu") {
          return null;
        }
        const Icon = entry.icon;
        const isHighlighted = idx === activeIndex && !entry.disabled;
        return (
          <button
            key={entry.id}
            type="button"
            className={`context-menu-item${
              entry.danger ? " context-menu-item-danger" : ""
            }${isHighlighted ? " is-highlighted" : ""}`}
            role={entry.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            aria-checked={entry.checked}
            disabled={entry.disabled}
            onMouseEnter={() => onHoverIndex(idx)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onCloseAll();
              entry.onSelect();
            }}
          >
            {hasChecked && (
              <span className="context-menu-check" aria-hidden="true">
                {entry.checked ? <CheckIcon /> : null}
              </span>
            )}
            {hasIcons && (
              <span className="context-menu-icon" aria-hidden="true">
                {Icon ? <Icon /> : null}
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

export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeSubmenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [openSubmenu, setOpenSubmenu] = useState<SubmenuAnchor | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [subActiveIndex, setSubActiveIndex] = useState<number>(-1);

  const cancelPendingSubmenuClose = () => {
    if (closeSubmenuTimerRef.current !== null) {
      clearTimeout(closeSubmenuTimerRef.current);
      closeSubmenuTimerRef.current = null;
    }
  };

  const scheduleSubmenuClose = () => {
    cancelPendingSubmenuClose();
    closeSubmenuTimerRef.current = setTimeout(() => {
      closeSubmenuTimerRef.current = null;
      setOpenSubmenu(null);
      setSubActiveIndex(-1);
    }, 90);
  };

  useEffect(() => {
    cancelPendingSubmenuClose();
    setOpenSubmenu(null);
    setActiveIndex(-1);
    setSubActiveIndex(-1);
    return cancelPendingSubmenuClose;
  }, [menu]);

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
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    const moveIndex = (
      items: ContextMenuEntry[],
      current: number,
      delta: 1 | -1,
    ): number => {
      const len = items.length;
      if (len === 0) {
        return -1;
      }
      let next = current;
      for (let step = 0; step < len; step++) {
        next =
          next === -1
            ? delta === 1
              ? 0
              : len - 1
            : (next + delta + len) % len;
        if (isFocusableEntry(items[next])) {
          return next;
        }
      }
      return -1;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (openSubmenu) {
          setOpenSubmenu(null);
          setSubActiveIndex(-1);
        } else {
          onClose();
        }
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        if (openSubmenu) {
          setSubActiveIndex((prev) =>
            moveIndex(openSubmenu.items, prev, delta),
          );
        } else {
          setActiveIndex((prev) => moveIndex(menu.items, prev, delta));
        }
        return;
      }

      if (event.key === "ArrowRight" && !openSubmenu && activeIndex >= 0) {
        const entry = menu.items[activeIndex];
        if (entry?.kind === "submenu" && !entry.disabled) {
          event.preventDefault();
          const btn = menuRef.current?.querySelector<HTMLButtonElement>(
            `[data-menu-item-id="${entry.id}"]`,
          );
          if (btn) {
            setOpenSubmenu({
              id: entry.id,
              label: entry.label,
              items: entry.items,
              anchorRect: btn.getBoundingClientRect(),
            });
            setSubActiveIndex(moveIndex(entry.items, -1, 1));
          }
        }
        return;
      }

      if (event.key === "ArrowLeft" && openSubmenu) {
        event.preventDefault();
        setOpenSubmenu(null);
        setSubActiveIndex(-1);
        return;
      }

      if (event.key === "Enter") {
        if (openSubmenu && subActiveIndex >= 0) {
          const subEntry = openSubmenu.items[subActiveIndex];
          if (subEntry?.kind === "item" && !subEntry.disabled) {
            event.preventDefault();
            onClose();
            subEntry.onSelect();
          }
          return;
        }
        if (activeIndex >= 0) {
          const entry = menu.items[activeIndex];
          if (entry?.kind === "item" && !entry.disabled) {
            event.preventDefault();
            onClose();
            entry.onSelect();
          } else if (entry?.kind === "submenu" && !entry.disabled) {
            event.preventDefault();
            const btn = menuRef.current?.querySelector<HTMLButtonElement>(
              `[data-menu-item-id="${entry.id}"]`,
            );
            if (btn) {
              setOpenSubmenu({
                id: entry.id,
                label: entry.label,
                items: entry.items,
                anchorRect: btn.getBoundingClientRect(),
              });
              setSubActiveIndex(moveIndex(entry.items, -1, 1));
            }
          }
        }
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
  }, [activeIndex, menu, onClose, openSubmenu, subActiveIndex]);

  if (!menu) {
    return null;
  }

  const hasCheckedColumn = menu.items.some(
    (item) => item.kind === "item" && item.checked !== undefined,
  );
  const hasIconColumn = menu.items.some(
    (item) => item.kind !== "separator" && item.icon !== undefined,
  );

  return (
    <div ref={rootRef} className="context-menu-root">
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
        {menu.items.map((entry, idx) => {
          if (entry.kind === "separator") {
            return (
              <div
                key={entry.id}
                className="context-menu-separator"
                role="separator"
              />
            );
          }

          const Icon = entry.icon;
          const isHighlighted =
            (idx === activeIndex && !entry.disabled) ||
            (entry.kind === "submenu" && openSubmenu?.id === entry.id);

          if (entry.kind === "submenu") {
            return (
              <button
                key={entry.id}
                type="button"
                data-menu-item-id={entry.id}
                className={`context-menu-item context-menu-submenu-trigger${
                  isHighlighted ? " is-highlighted" : ""
                }`}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openSubmenu?.id === entry.id}
                disabled={entry.disabled}
                onMouseEnter={(e) => {
                  cancelPendingSubmenuClose();
                  setActiveIndex(idx);
                  if (entry.disabled) {
                    setOpenSubmenu(null);
                    return;
                  }
                  setOpenSubmenu({
                    id: entry.id,
                    label: entry.label,
                    items: entry.items,
                    anchorRect: e.currentTarget.getBoundingClientRect(),
                  });
                  setSubActiveIndex(-1);
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  if (entry.disabled) {
                    return;
                  }
                  setOpenSubmenu({
                    id: entry.id,
                    label: entry.label,
                    items: entry.items,
                    anchorRect: e.currentTarget.getBoundingClientRect(),
                  });
                }}
              >
                {hasCheckedColumn && (
                  <span className="context-menu-check" aria-hidden="true" />
                )}
                {hasIconColumn && (
                  <span className="context-menu-icon" aria-hidden="true">
                    {Icon ? <Icon /> : null}
                  </span>
                )}
                <span className="context-menu-item-label">{entry.label}</span>
                <span className="context-menu-submenu-arrow" aria-hidden="true">
                  <ChevronRightIcon />
                </span>
              </button>
            );
          }

          return (
            <button
              key={entry.id}
              type="button"
              data-menu-item-id={entry.id}
              className={`context-menu-item${
                entry.danger ? " context-menu-item-danger" : ""
              }${isHighlighted ? " is-highlighted" : ""}`}
              role={entry.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
              aria-checked={entry.checked}
              disabled={entry.disabled}
              onMouseEnter={() => {
                setActiveIndex(idx);
                if (openSubmenu) {
                  scheduleSubmenuClose();
                }
              }}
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
              {hasIconColumn && (
                <span className="context-menu-icon" aria-hidden="true">
                  {Icon ? <Icon /> : null}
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

      {openSubmenu && (
        <SubmenuPanel
          submenu={openSubmenu}
          onCloseAll={onClose}
          onMouseEnterPanel={cancelPendingSubmenuClose}
          activeIndex={subActiveIndex}
          onHoverIndex={setSubActiveIndex}
        />
      )}
    </div>
  );
}
