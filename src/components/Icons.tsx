import inktineLogoUrl from "../assets/inktine-logo.png";

interface IconProps {
  className?: string;
}

export function InktineLogo({ className }: IconProps) {
  return (
    <img
      src={inktineLogoUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className}
    />
  );
}

export function ChevronRightIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 4L10 8L6 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronDownIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FolderIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 4.2C2 3.54 2.54 3 3.2 3H6.2L7.5 4.4H12.8C13.46 4.4 14 4.94 14 5.6V11.8C14 12.46 13.46 13 12.8 13H3.2C2.54 13 2 12.46 2 11.8V4.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FileIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4 2.5H9.5L12.5 5.5V13.5H4V2.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M9.5 2.5V5.5H12.5" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

export function NewFileIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4 2.5H9.5L12.5 5.5V13.5H4V2.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M8.25 7.5V11.5M6.25 9.5H10.25" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function NewFolderIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 4.2C2 3.54 2.54 3 3.2 3H6.2L7.5 4.4H12.8C13.46 4.4 14 4.94 14 5.6V11.8C14 12.46 13.46 13 12.8 13H3.2C2.54 13 2 12.46 2 11.8V4.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M8 7V10.5M6.25 8.75H9.75" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function EditIcon({ className }: IconProps) {
  return (
    <svg className={className} width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M11.3 2.7L13.3 4.7L5.5 12.5H3.5V10.5L11.3 2.7Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <svg className={className} width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 4.5H12.5M6 4.5V3H10V4.5M5 4.5L5.5 13H10.5L11 4.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function VaultIcon({ className }: IconProps) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="8" cy="8" r="2.3" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

export function SidebarLeftIcon({ className }: IconProps) {
  return (
    <svg className={className} width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.8" y="2.3" width="12.4" height="11.4" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M5.8 2.3V13.7" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

export function SidebarRightIcon({ className }: IconProps) {
  return (
    <svg className={className} width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.8" y="2.3" width="12.4" height="11.4" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M10.2 2.3V13.7" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

export function WindowMinimizeIcon({ className }: IconProps) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <line x1="1.5" y1="6" x2="10.5" y2="6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function WindowMaximizeIcon({ className }: IconProps) {
  return (
    <svg className={className} width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="1.75" y="1.75" width="8.5" height="8.5" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

export function WindowRestoreIcon({ className }: IconProps) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="1.8" y="3.6" width="6.6" height="6.6" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M3.8 3.6V2.5C3.8 2.1 4.1 1.8 4.5 1.8H9.5C9.9 1.8 10.2 2.1 10.2 2.5V7.5C10.2 7.9 9.9 8.2 9.5 8.2H8.4"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

export function WindowCloseIcon({ className }: IconProps) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 15.25A3.25 3.25 0 1 0 12 8.75A3.25 3.25 0 0 0 12 15.25Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M19.4 15A1.65 1.65 0 0 0 19.73 16.82L19.79 16.88A2 2 0 1 1 16.96 19.71L16.9 19.65A1.65 1.65 0 0 0 15.08 19.32A1.65 1.65 0 0 0 14.08 20.83V21A2 2 0 1 1 10.08 21V20.91A1.65 1.65 0 0 0 9 19.4A1.65 1.65 0 0 0 7.18 19.73L7.12 19.79A2 2 0 1 1 4.29 16.96L4.35 16.9A1.65 1.65 0 0 0 4.68 15.08A1.65 1.65 0 0 0 3.17 14.08H3A2 2 0 1 1 3 10.08H3.09A1.65 1.65 0 0 0 4.6 9A1.65 1.65 0 0 0 4.27 7.18L4.21 7.12A2 2 0 1 1 7.04 4.29L7.1 4.35A1.65 1.65 0 0 0 8.92 4.68H9A1.65 1.65 0 0 0 10 3.17V3A2 2 0 1 1 14 3V3.09A1.65 1.65 0 0 0 15 4.6A1.65 1.65 0 0 0 16.82 4.27L16.88 4.21A2 2 0 1 1 19.71 7.04L19.65 7.1A1.65 1.65 0 0 0 19.32 8.92V9A1.65 1.65 0 0 0 20.83 10H21A2 2 0 1 1 21 14H20.91A1.65 1.65 0 0 0 19.4 15Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SplitHorizontalIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 2.5V13.5" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

export function SplitVerticalIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M2 8H14" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

export function PinIcon({ className }: IconProps) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6 2.5H10L9.5 6.5L11.5 8.5V9.5H4.5V8.5L6.5 6.5L6 2.5ZM8 9.5V13.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ArrowLeftIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M10 3.5L5.5 8L10 12.5"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ArrowRightIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6 3.5L10.5 8L6 12.5"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SortIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 4.5H10M3 8H8.5M3 11.5H6.5M11.5 3.5V12.5M9.5 10.5L11.5 12.5L13.5 10.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CollapseAllIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 3.5L8 7L11.5 3.5M4.5 12.5L8 9L11.5 12.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ExpandAllIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 6.5L8 3L11.5 6.5M4.5 9.5L8 13L11.5 9.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function RevealFileIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="4.2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" />
      <path
        d="M8 2V3.8M8 12.2V14M2 8H3.8M12.2 8H14"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CheckIcon({ className }: IconProps) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8.5L6.5 11.5L12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BookmarkIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4 2.5H12V13.5L8 10.6L4 13.5V2.5Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function InspectorIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 7.2V11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="5.2" r="0.8" fill="currentColor" />
    </svg>
  );
}

export function ResetIcon({ className }: IconProps) {
  return (
    <svg className={className} width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 6.5A5 5 0 1 1 4.2 11.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M3.5 3.3V6.6H6.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M10.7 10.7L13.8 13.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TagIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.2 3L4.8 13M11.2 3L9.8 13M3 6H13M2.5 10H12.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TextCursorIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5.5 2.75H10.5M5.5 13.25H10.5M8 2.75V13.25"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SourceCodeIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5 4.5L2 8L5 11.5M11 4.5L14 8L11 11.5M9.2 3.5L6.8 12.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BookOpenIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.2 4.2C2.2 3.65 2.65 3.2 3.2 3.2H6.4C7.28 3.2 8 3.92 8 4.8V12.8C8 12.14 7.46 11.6 6.8 11.6H3.2C2.65 11.6 2.2 11.15 2.2 10.6V4.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M13.8 4.2C13.8 3.65 13.35 3.2 12.8 3.2H9.6C8.72 3.2 8 3.92 8 4.8V12.8C8 12.14 8.54 11.6 9.2 11.6H12.8C13.35 11.6 13.8 11.15 13.8 10.6V4.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FormatIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.2 12.5L6.8 3.5H8.2L11.8 12.5M4.5 9.6H10.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M2.5 14H13.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

export function BoldIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 3H8.6C10.1 3 11.1 3.9 11.1 5.25C11.1 6.4 10.3 7.2 9.2 7.5C10.6 7.8 11.6 8.8 11.6 10.2C11.6 11.8 10.4 13 8.7 13H4.5V3Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M4.5 7.7H8.8" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function ItalicIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.8 3H11.5M4.5 13H9.2M9.2 3L6.8 13"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function StrikethroughIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 8H13.5M10.6 4.8C10.3 3.7 9.3 3 7.9 3C6.3 3 5.2 3.9 5.2 5.1C5.2 5.9 5.7 6.5 6.8 6.9M10.8 10.4C10.8 11.9 9.5 13 7.8 13C6.2 13 5.1 12.1 4.8 11"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function HighlightIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.8 2.6L13.4 6.2L7.4 12.2H4.2L3.2 11.2V9.2L9.8 2.6Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M2.8 13.8H13.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function MathIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M11.8 3.2H4.4L8.6 8L4.4 12.8H11.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CommentIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.6 3.5H13.4V10.8H6.5L3.6 13.3V10.8H2.6V3.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M5.5 6.4H10.5M5.5 8.4H8.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function ClearFormatIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5 3.2H12.5M8.7 3.2L6.6 12.5M3 3L13 13"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ParagraphIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M11.5 3.2H7C5.4 3.2 4.2 4.4 4.2 6C4.2 7.6 5.4 8.8 7 8.8H8.4M8.4 3.2V13M10.8 3.2V13"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ListBulletIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="3.2" cy="4.2" r="1" fill="currentColor" />
      <circle cx="3.2" cy="8" r="1" fill="currentColor" />
      <circle cx="3.2" cy="11.8" r="1" fill="currentColor" />
      <path d="M6.2 4.2H13.2M6.2 8H13.2M6.2 11.8H13.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function ListOrderedIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.6 4.8H3.8M3.2 2.8V4.8M2.5 8.8H4.1L2.5 10.6H4.1M6.5 4.2H13.2M6.5 8H13.2M6.5 11.8H13.2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ListTaskIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.2" y="3" width="4" height="4" rx="1" stroke="currentColor" strokeWidth="1.25" />
      <rect x="2.2" y="9" width="4" height="4" rx="1" stroke="currentColor" strokeWidth="1.25" />
      <path d="M8.2 5H13.5M8.2 11H13.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function HeadingIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 3.2V12.8M10.5 3.2V12.8M3.5 8H10.5M12.8 7.5V12.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function QuoteIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.2 3.5V12.5M6.5 5H13M6.5 8H11.5M6.5 11H12.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function PlusSquareIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 5.2V10.8M5.2 8H10.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function FootnoteIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 12.5H13M4.5 9.5H9.5M4.5 6.8H8.2M10.8 4.8L12.1 3.5V7.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TableIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M2.2 6.2H13.8M2.2 9.6H13.8M6.2 6.2V13.2M10 6.2V13.2" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function CalloutIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.4" y="2.6" width="11.2" height="10.8" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5.2 2.6V13.4M7.4 6.2H11.2M7.4 9.2H10.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function HorizontalRuleIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.2 8H13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4.5 4.5H11.5M4.5 11.5H11.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" opacity="0.45" />
    </svg>
  );
}

export function LinkIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.4 9.6L9.6 6.4M7.2 4.8L8.6 3.4C9.7 2.3 11.5 2.3 12.6 3.4C13.7 4.5 13.7 6.3 12.6 7.4L11.2 8.8M8.8 11.2L7.4 12.6C6.3 13.7 4.5 13.7 3.4 12.6C2.3 11.5 2.3 9.7 3.4 8.6L4.8 7.2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ExternalLinkIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.5 2.8H13.2V6.5M13 3L7.6 8.4M11.8 9.2V12.2C11.8 12.75 11.35 13.2 10.8 13.2H3.8C3.25 13.2 2.8 12.75 2.8 12.2V5.2C2.8 4.65 3.25 4.2 3.8 4.2H6.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CutIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="4.6" cy="11.4" r="1.8" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="11.4" cy="11.4" r="1.8" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5.7 9.9L11.2 2.8M10.3 9.9L4.8 2.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function CopyIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.4" y="5.4" width="7.8" height="8" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M10.6 5.4V3.8C10.6 3.14 10.06 2.6 9.4 2.6H3.8C3.14 2.6 2.6 3.14 2.6 3.8V9.4C2.6 10.06 3.14 10.6 3.8 10.6H5.4"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

export function PasteIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5.8 3.2H4.2C3.54 3.2 3 3.74 3 4.4V12.6C3 13.26 3.54 13.8 4.2 13.8H11.8C12.46 13.8 13 13.26 13 12.6V4.4C13 3.74 12.46 3.2 11.8 3.2H10.2"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <rect x="5.8" y="2" width="4.4" height="2.4" rx="0.9" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function SelectAllIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 5V3.5C2.5 2.95 2.95 2.5 3.5 2.5H5M11 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V5M13.5 11V12.5C13.5 13.05 13.05 13.5 12.5 13.5H11M5 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V11"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <rect x="5.3" y="5.3" width="5.4" height="5.4" rx="0.9" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export function MoreVerticalIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="3.5" r="1.2" fill="currentColor" />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" />
      <circle cx="8" cy="12.5" r="1.2" fill="currentColor" />
    </svg>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 3.2V12.8M3.2 8H12.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ImageIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="5.8" cy="6.1" r="1.1" fill="currentColor" />
      <path
        d="M2.6 11.4L6.2 8.2L8.9 10.6L10.8 9L13.4 11.4"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PdfIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.8 2.4H9.4L12.4 5.4V13.6H3.8V2.4Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M9.4 2.4V5.4H12.4" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path
        d="M5.7 10.9V8.1H7.2C7.75 8.1 8.15 8.45 8.15 8.95C8.15 9.45 7.75 9.8 7.2 9.8H5.7M9.6 10.9V8.1H10.7"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ZoomInIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M10.6 10.6L13.5 13.5M7.2 5.2V9.2M5.2 7.2H9.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ZoomOutIcon({ className }: IconProps) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M10.6 10.6L13.5 13.5M5.2 7.2H9.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function GraphIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="5.5" cy="6.5" r="1.8" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="19" cy="7.5" r="1.8" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="6.5" cy="18" r="1.8" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="17.5" cy="18.5" r="1.8" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M10 10.2L7 7.7M14.2 10.6L17.4 8.5M10.2 13.9L7.8 16.5M13.8 14L16.2 17"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SyncIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M20 11A8 8 0 0 0 6.3 5.3L4 7.5M4 4v3.5h3.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4 13a8 8 0 0 0 13.7 5.7L20 16.5M20 20v-3.5h-3.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <svg className={className} width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="4.5"
        y="10.5"
        width="15"
        height="10"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M8 10.5V7.5a4 4 0 0 1 8 0v3"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}
