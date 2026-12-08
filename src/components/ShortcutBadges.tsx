import { formatShortcutTokens } from "../core/commandRegistry";

interface ShortcutBadgesProps {
  shortcut: string | null;
  isMac: boolean;
  emptyLabel?: string | null;
  className?: string;
}

export function ShortcutBadges({
  shortcut,
  isMac,
  emptyLabel = "Unbound",
  className,
}: ShortcutBadgesProps) {
  const tokens = formatShortcutTokens(shortcut, isMac);
  if (tokens.length === 0) {
    return emptyLabel ? <span className="kbd-empty">{emptyLabel}</span> : null;
  }
  return (
    <span className={className ? `kbd-group ${className}` : "kbd-group"}>
      {tokens.map((token, idx) => (
        <span key={`${token}-${idx}`} className="kbd-part">
          {idx > 0 && <span className="kbd-plus">+</span>}
          <kbd className="kbd">{token}</kbd>
        </span>
      ))}
    </span>
  );
}
