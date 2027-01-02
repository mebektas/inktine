import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Asterisk,
  Bold,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clipboard,
  Code2,
  Columns2,
  Copy,
  Crosshair,
  EllipsisVertical,
  Eraser,
  ExternalLink,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Hash,
  Heading,
  Highlighter,
  Info,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Lock,
  MessageSquareCode,
  Minus,
  PanelLeft,
  PanelRight,
  Pilcrow,
  Pin,
  Plus,
  PlusSquare,
  Quote,
  RefreshCw,
  RotateCcw,
  Rows2,
  Scissors,
  Search,
  Settings,
  Sigma,
  SlidersHorizontal,
  Square,
  SquareCheckBig,
  Strikethrough,
  Table2,
  TextCursor,
  Trash2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
  Pencil,
} from "lucide-react";
import inktineLogoUrl from "../assets/inktine-logo.png";

interface IconProps {
  className?: string;
}

const STROKE = 1.5;
const UI_SIZE = 15;
const COMPACT_SIZE = 14;
const WINDOW_STROKE = 2.1;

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
    <ChevronRight
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ChevronDownIcon({ className }: IconProps) {
  return (
    <ChevronDown
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function FolderIcon({ className }: IconProps) {
  return (
    <Folder
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function FileIcon({ className }: IconProps) {
  return (
    <FileText
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function NewFileIcon({ className }: IconProps) {
  return (
    <FilePlus
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function NewFolderIcon({ className }: IconProps) {
  return (
    <FolderPlus
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function EditIcon({ className }: IconProps) {
  return (
    <Pencil
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <Trash2
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <X
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function VaultIcon({ className }: IconProps) {
  return (
    <Archive
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SidebarLeftIcon({ className }: IconProps) {
  return (
    <PanelLeft
      className={className}
      size={16}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SidebarRightIcon({ className }: IconProps) {
  return (
    <PanelRight
      className={className}
      size={16}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function WindowMinimizeIcon({ className }: IconProps) {
  return (
    <Minus
      className={className}
      size={14}
      strokeWidth={WINDOW_STROKE}
      aria-hidden="true"
    />
  );
}

export function WindowMaximizeIcon({ className }: IconProps) {
  return (
    <Square
      className={className}
      size={12}
      strokeWidth={WINDOW_STROKE}
      aria-hidden="true"
    />
  );
}

export function WindowRestoreIcon({ className }: IconProps) {
  return (
    <Copy
      className={className}
      size={12}
      strokeWidth={WINDOW_STROKE}
      aria-hidden="true"
    />
  );
}

export function WindowCloseIcon({ className }: IconProps) {
  return (
    <X
      className={className}
      size={14}
      strokeWidth={WINDOW_STROKE}
      aria-hidden="true"
    />
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <Settings
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SplitHorizontalIcon({ className }: IconProps) {
  return (
    <Columns2
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SplitVerticalIcon({ className }: IconProps) {
  return (
    <Rows2
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function PinIcon({ className }: IconProps) {
  return (
    <Pin
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ArrowLeftIcon({ className }: IconProps) {
  return (
    <ArrowLeft
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ArrowRightIcon({ className }: IconProps) {
  return (
    <ArrowRight
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SortIcon({ className }: IconProps) {
  return (
    <ArrowUpDown
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CollapseAllIcon({ className }: IconProps) {
  return (
    <ChevronsDownUp
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ExpandAllIcon({ className }: IconProps) {
  return (
    <ChevronsUpDown
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function RevealFileIcon({ className }: IconProps) {
  return (
    <Crosshair
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CheckIcon({ className }: IconProps) {
  return (
    <Check
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={1.75}
      aria-hidden="true"
    />
  );
}

export function BookmarkIcon({ className }: IconProps) {
  return (
    <Bookmark
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function InspectorIcon({ className }: IconProps) {
  return (
    <SlidersHorizontal
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ResetIcon({ className }: IconProps) {
  return (
    <RotateCcw
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <Search
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function TagIcon({ className }: IconProps) {
  return (
    <Hash
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function TextCursorIcon({ className }: IconProps) {
  return (
    <TextCursor
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SourceCodeIcon({ className }: IconProps) {
  return (
    <Code2
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function BookOpenIcon({ className }: IconProps) {
  return (
    <BookOpen
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function FormatIcon({ className }: IconProps) {
  return (
    <Type
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function BoldIcon({ className }: IconProps) {
  return (
    <Bold
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ItalicIcon({ className }: IconProps) {
  return (
    <Italic
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function StrikethroughIcon({ className }: IconProps) {
  return (
    <Strikethrough
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function HighlightIcon({ className }: IconProps) {
  return (
    <Highlighter
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function MathIcon({ className }: IconProps) {
  return (
    <Sigma
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CommentIcon({ className }: IconProps) {
  return (
    <MessageSquareCode
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ClearFormatIcon({ className }: IconProps) {
  return (
    <Eraser
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ParagraphIcon({ className }: IconProps) {
  return (
    <Pilcrow
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ListBulletIcon({ className }: IconProps) {
  return (
    <List
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ListOrderedIcon({ className }: IconProps) {
  return (
    <ListOrdered
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ListTaskIcon({ className }: IconProps) {
  return (
    <ListTodo
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function HeadingIcon({ className }: IconProps) {
  return (
    <Heading
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function QuoteIcon({ className }: IconProps) {
  return (
    <Quote
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function PlusSquareIcon({ className }: IconProps) {
  return (
    <PlusSquare
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function FootnoteIcon({ className }: IconProps) {
  return (
    <Asterisk
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function TableIcon({ className }: IconProps) {
  return (
    <Table2
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CalloutIcon({ className }: IconProps) {
  return (
    <Info
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function HorizontalRuleIcon({ className }: IconProps) {
  return (
    <Minus
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function LinkIcon({ className }: IconProps) {
  return (
    <Link2
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ExternalLinkIcon({ className }: IconProps) {
  return (
    <ExternalLink
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CutIcon({ className }: IconProps) {
  return (
    <Scissors
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function CopyIcon({ className }: IconProps) {
  return (
    <Copy
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function PasteIcon({ className }: IconProps) {
  return (
    <Clipboard
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function SelectAllIcon({ className }: IconProps) {
  return (
    <SquareCheckBig
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function MoreVerticalIcon({ className }: IconProps) {
  return (
    <EllipsisVertical
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <Plus
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ImageIcon({ className }: IconProps) {
  return (
    <FileImage
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function PdfIcon({ className }: IconProps) {
  return (
    <FileText
      className={className}
      size={UI_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ZoomInIcon({ className }: IconProps) {
  return (
    <ZoomIn
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function ZoomOutIcon({ className }: IconProps) {
  return (
    <ZoomOut
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function GraphIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width={UI_SIZE}
      height={UI_SIZE}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="5.5" cy="6.5" r="1.8" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="19" cy="7.5" r="1.8" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="6.5" cy="18" r="1.8" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="17.5" cy="18.5" r="1.8" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M10 10.2L7 7.7M14.2 10.6L17.4 8.5M10.2 13.9L7.8 16.5M13.8 14L16.2 17"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SyncIcon({ className }: IconProps) {
  return (
    <RefreshCw
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <Lock
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function GlobeIcon({ className }: IconProps) {
  return (
    <Globe
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function AlignLeftIcon({ className }: IconProps) {
  return (
    <AlignLeft
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function AlignCenterIcon({ className }: IconProps) {
  return (
    <AlignCenter
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}

export function AlignRightIcon({ className }: IconProps) {
  return (
    <AlignRight
      className={className}
      size={COMPACT_SIZE}
      strokeWidth={STROKE}
      aria-hidden="true"
    />
  );
}
