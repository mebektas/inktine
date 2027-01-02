import { undoDepth } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatShortcutTokens,
  type CommandRegistry,
} from "../core/commandRegistry";
import type { EditorSessionStore } from "../core/editorSessionStore";
import {
  buildClipboardAttachmentName,
  formatAttachmentMarkdown,
  isPdfFile,
  MAX_ATTACHMENT_BYTES,
  type VaultMediaCache,
} from "../core/mediaFiles";
import type { UnifiedUndoManager } from "../core/unifiedUndoManager";
import type {
  ImageContextMenuRequest,
  InlineImagePreviewOptions,
} from "../editor/imageWidget";
import {
  findSearchMatches,
  setSearchHighlightEffect,
} from "../editor/inNoteSearch";
import {
  applyInlineFormat,
  applyInternalLink,
  applyLinkFormat,
  clampRange,
  clearFormatting,
  inspectParagraphState,
  insertCalloutTemplate,
  insertCodeBlock,
  insertFootnote,
  insertHorizontalRule,
  insertMathBlock,
  insertTableTemplate,
  setHeadingLevel,
  toggleListLine,
  toggleQuoteLine,
  type HeadingLevel,
  type ParagraphState,
} from "../editor/formatting";
import {
  classifyLinkTarget,
  extractLinkSpanAtPos,
  type ResolvedLinkTarget,
} from "../editor/linkNavigation";
import {
  createMarkdownModeExtension,
  type EditorMode,
} from "../editor/livePreview";
import {
  createEditorBehaviorExtensions,
  createMarkdownExtensionBundle,
  externalSyncAnnotation,
  type MarkdownExtensionBundle,
} from "../editor/markdownExtensions";
import {
  createInlineTagDecorationsExtension,
} from "../editor/inlineTags";
import {
  createWikilinkAutocompleteExtension,
  createWikilinkDecorationsExtension,
  extractWikilinkAtPos,
  isCaretStrictlyInsideRange,
  parseWikilinkInner,
} from "../editor/wikilinks";
import { t } from "../i18n";
import { isMacOS } from "../lib/platform";
import {
  baseNameFromRelativePath,
  composeRenamedNoteFileName,
  splitNoteTitleAndExtension,
} from "../lib/relativePath";
import { vaultFs } from "../lib/vaultFs";
import type { SplitDirection } from "../core/layoutTree";
import type {
  ConsumeDroppedAttachmentsResult,
  DocumentState,
  EditorSettings,
  WikilinkCandidate,
} from "../types/vault";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { isInktineTabDrag } from "./TabBar";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BoldIcon,
  BookmarkIcon,
  BookOpenIcon,
  CalloutIcon,
  ClearFormatIcon,
  CloseIcon,
  CommentIcon,
  CopyIcon,
  CutIcon,
  EditIcon,
  ExternalLinkIcon,
  FolderIcon,
  FootnoteIcon,
  FormatIcon,
  HeadingIcon,
  HighlightIcon,
  HorizontalRuleIcon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListBulletIcon,
  ListOrderedIcon,
  ListTaskIcon,
  MathIcon,
  MoreVerticalIcon,
  ParagraphIcon,
  PasteIcon,
  PlusSquareIcon,
  QuoteIcon,
  RevealFileIcon,
  SelectAllIcon,
  SourceCodeIcon,
  SplitHorizontalIcon,
  SplitVerticalIcon,
  StrikethroughIcon,
  TableIcon,
  TextCursorIcon,
  TrashIcon,
} from "./Icons";

interface EditorPaneProps {
  doc: DocumentState;
  editorSettings: EditorSettings;
  editorSessionStore: EditorSessionStore;
  mediaCache: VaultMediaCache;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  wikilinkCandidates: readonly WikilinkCandidate[];
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onSaveAttachment: (fileName: string, data: Uint8Array) => Promise<string>;
  onConsumeDroppedAttachments: (
    dropId: string,
  ) => Promise<ConsumeDroppedAttachmentsResult>;
  onImportClipboardFiles: () => Promise<ConsumeDroppedAttachmentsResult>;
  onRenameNote: (
    relativePath: string,
    newFileName: string,
  ) => Promise<string | null>;
  onOpenLink: (target: ResolvedLinkTarget) => void;
  isBookmarked: boolean;
  onToggleBookmark: (relativePath: string) => void;
  onSplitNote: (relativePath: string, direction: SplitDirection) => void;
  onDuplicateNote: (relativePath: string) => void;
  onRevealInExplorer: (relativePath: string) => void;
  onRevealInFileManager: (relativePath: string) => void;
  onGetFullPath: (relativePath: string) => Promise<string>;
  onStartRenameInExplorer: (relativePath: string) => void;
  onTrashNote: (relativePath: string) => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
}

interface EditorContextMenuState {
  x: number;
  y: number;
  from: number;
  to: number;
  paragraph: ParagraphState;
}

function eventTargetToElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) {
    return target;
  }
  if (target instanceof Node) {
    return target.parentElement;
  }
  return null;
}

function resolveEditorLinkAtPointer(
  event: MouseEvent,
  view: EditorView,
  relativePath: string,
): { target: ResolvedLinkTarget; pos: number; from: number; to: number } | null {
  const targetEl = eventTargetToElement(event.target);
  const linkEl = targetEl?.closest<HTMLElement>(".cm-lp-link");
  if (!linkEl) {
    return null;
  }
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos !== null) {
    const wiki = extractWikilinkAtPos(view.state, pos);
    if (wiki) {
      return {
        target: {
          kind: "wikilink",
          rawTarget: wiki.target,
          heading: wiki.heading,
          sourcePath: relativePath,
        },
        pos,
        from: wiki.from,
        to: wiki.to,
      };
    }
    const span = extractLinkSpanAtPos(view.state, pos);
    if (span) {
      const target = classifyLinkTarget(span.target, relativePath);
      if (target) {
        return { target, pos, from: span.from, to: span.to };
      }
    }
  }
  const attrTagName = linkEl.dataset.tagName;
  if (attrTagName) {
    const fallbackPos = pos ?? view.posAtDOM(linkEl);
    return {
      target: { kind: "tag", tag: attrTagName },
      pos: fallbackPos,
      from: fallbackPos,
      to: fallbackPos,
    };
  }
  const attrWikiRaw = linkEl.dataset.wikilinkRaw;
  if (attrWikiRaw && attrWikiRaw.startsWith("[[") && attrWikiRaw.endsWith("]]")) {
    const parsed = parseWikilinkInner(attrWikiRaw.slice(2, -2));
    if (parsed) {
      const fallbackPos = pos ?? view.posAtDOM(linkEl);
      return {
        target: {
          kind: "wikilink",
          rawTarget: parsed.target,
          heading: parsed.heading,
          sourcePath: relativePath,
        },
        pos: fallbackPos,
        from: fallbackPos,
        to: fallbackPos,
      };
    }
  }
  const attrHref = linkEl.dataset.linkHref;
  if (attrHref) {
    const target = classifyLinkTarget(attrHref, relativePath);
    if (target) {
      const fallbackPos = pos ?? view.posAtDOM(linkEl);
      return {
        target,
        pos: fallbackPos,
        from: fallbackPos,
        to: fallbackPos,
      };
    }
  }
  return null;
}

function matchHostDropPoint(
  host: HTMLElement,
  rawX: number,
  rawY: number,
): { x: number; y: number } | null {
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  if (
    rawX >= rect.left &&
    rawX <= rect.right &&
    rawY >= rect.top &&
    rawY <= rect.bottom
  ) {
    return { x: rawX, y: rawY };
  }
  const dpr = window.devicePixelRatio || 1;
  if (dpr > 1) {
    const lx = rawX / dpr;
    const ly = rawY / dpr;
    if (
      lx >= rect.left &&
      lx <= rect.right &&
      ly >= rect.top &&
      ly <= rect.bottom
    ) {
      return { x: lx, y: ly };
    }
  }
  return null;
}

async function copyTextWithFallback(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand inside WebKitGTK when clipboard API rejects.
    }
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.className = "sr-only";
  document.body.appendChild(helper);
  helper.select();
  document.execCommand("copy");
  document.body.removeChild(helper);
}

export function EditorPane({
  doc,
  editorSettings,
  editorSessionStore,
  mediaCache,
  commandRegistry,
  undoManager,
  wikilinkCandidates,
  onChangeContent,
  onSaveAttachment,
  onConsumeDroppedAttachments,
  onImportClipboardFiles,
  onRenameNote,
  onOpenLink,
  isBookmarked,
  onToggleBookmark,
  onSplitNote,
  onDuplicateNote,
  onRevealInExplorer,
  onRevealInFileManager,
  onGetFullPath,
  onStartRenameInExplorer,
  onTrashNote,
  onNotify,
  onReloadFromDisk,
  onKeepMine,
  onCloseExternallyDeleted,
}: EditorPaneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const bundleRef = useRef<MarkdownExtensionBundle | null>(null);
  const committingTitleRef = useRef(false);
  const appliedConfigRef = useRef<{
    relativePath: string;
    mode: EditorMode;
    loadFailed: boolean;
  } | null>(null);
  const appliedBehaviorRef = useRef<{
    relativePath: string;
    tabSize: number;
    autoPairBrackets: boolean;
    wrapSelection: boolean;
  } | null>(null);

  const onChangeContentRef = useRef(onChangeContent);
  onChangeContentRef.current = onChangeContent;
  const onSaveAttachmentRef = useRef(onSaveAttachment);
  onSaveAttachmentRef.current = onSaveAttachment;
  const onConsumeDroppedAttachmentsRef = useRef(onConsumeDroppedAttachments);
  onConsumeDroppedAttachmentsRef.current = onConsumeDroppedAttachments;
  const onImportClipboardFilesRef = useRef(onImportClipboardFiles);
  onImportClipboardFilesRef.current = onImportClipboardFiles;
  const lastOsDragPointRef = useRef<{ x: number; y: number } | null>(null);
  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;
  const mediaCacheRef = useRef(mediaCache);
  mediaCacheRef.current = mediaCache;
  const wikilinkCandidatesRef = useRef(wikilinkCandidates);
  wikilinkCandidatesRef.current = wikilinkCandidates;
  const docContentRef = useRef(doc.content);
  docContentRef.current = doc.content;
  const loadFailedRef = useRef(doc.loadFailed);
  loadFailedRef.current = doc.loadFailed;
  const editorSettingsRef = useRef(editorSettings);
  editorSettingsRef.current = editorSettings;

  const [editorMode, setEditorModeState] = useState<EditorMode>(() =>
    editorSessionStore.getMode(doc.relativePath),
  );
  const editorModeRef = useRef<EditorMode>(editorMode);
  editorModeRef.current = editorMode;
  const [titleDraft, setTitleDraft] = useState<string>(
    () => splitNoteTitleAndExtension(doc.relativePath).title,
  );
  const [titleError, setTitleError] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [menuState, setMenuState] = useState<EditorContextMenuState | null>(null);
  const [imageMenuState, setImageMenuState] =
    useState<ImageContextMenuRequest | null>(null);
  const [moreMenuPos, setMoreMenuPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchUseRegex, setSearchUseRegex] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingLinkClickRef = useRef<{
    target: ResolvedLinkTarget;
    x: number;
    y: number;
  } | null>(null);

  const setEditorMode = useCallback(
    (nextMode: EditorMode) => {
      editorSessionStore.setMode(doc.relativePath, nextMode);
      setEditorModeState(nextMode);
    },
    [doc.relativePath, editorSessionStore],
  );

  useEffect(() => {
    setMenuState(null);
    setImageMenuState(null);
    setMoreMenuPos(null);
    setTitleError(null);
    setAttachmentError(null);
    setIsFileDragOver(false);
    setSearchOpen(false);
    setReplaceOpen(false);
    setActiveMatchIdx(0);
    setTitleDraft(splitNoteTitleAndExtension(doc.relativePath).title);
    setEditorModeState(editorSessionStore.getMode(doc.relativePath));
  }, [doc.relativePath, editorSessionStore]);

  const buildImagePreviewOptions = useCallback(
    (notePath: string): InlineImagePreviewOptions => ({
      noteRelativePath: notePath,
      peekImage: (relPath) => mediaCacheRef.current.peek(relPath)?.blobUrl,
      loadImage: (relPath) =>
        mediaCacheRef.current.getBlobEntry(relPath).then((entry) => entry.blobUrl),
      onOpenImage: (relPath) => {
        onOpenLinkRef.current({ kind: "relative", relativePath: relPath });
      },
      onContextMenuImage: (info) => {
        setMenuState(null);
        setMoreMenuPos(null);
        setImageMenuState(info);
      },
    }),
    [],
  );

  const insertAttachmentFiles = useCallback(
    async (
      view: EditorView,
      notePath: string,
      files: readonly File[],
      dropOffset?: number,
    ) => {
      if (loadFailedRef.current || editorModeRef.current === "reading") {
        return;
      }
      setAttachmentError(null);

      const snippets: string[] = [];
      const errors: string[] = [];

      for (const file of files) {
        const targetName = buildClipboardAttachmentName(file);
        if (!targetName) {
          errors.push(`Unsupported attachment type: ${file.name || file.type || "unknown"}`);
          continue;
        }
        if (file.size <= 0) {
          errors.push(`Attachment is empty: ${file.name || targetName}`);
          continue;
        }
        if (file.size > MAX_ATTACHMENT_BYTES) {
          errors.push(
            `${file.name || targetName} exceeds the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit.`,
          );
          continue;
        }

        try {
          const buffer = await file.arrayBuffer();
          const savedPath = await onSaveAttachmentRef.current(
            targetName,
            new Uint8Array(buffer),
          );
          snippets.push(formatAttachmentMarkdown(notePath, savedPath));
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      if (errors.length > 0) {
        setAttachmentError(errors[0]);
      }

      if (snippets.length === 0) {
        return;
      }

      // Ensure view is still mounted for the same document before dispatching.
      if (viewRef.current !== view) {
        return;
      }

      const insertText = snippets.join("\n");
      const sel = view.state.selection.main;
      const from =
        dropOffset !== undefined
          ? Math.max(0, Math.min(dropOffset, view.state.doc.length))
          : sel.from;
      const to = dropOffset !== undefined ? from : sel.to;

      view.dispatch({
        changes: { from, to, insert: insertText },
        selection: { anchor: from + insertText.length },
        scrollIntoView: true,
      });
      view.focus();
    },
    [],
  );

  useEffect(() => {
    let active = true;
    let unlistenDragState: (() => void) | null = null;
    let unlistenFileDrop: (() => void) | null = null;
    const notePath = doc.relativePath;

    void vaultFs
      .subscribeOsDragState((payload) => {
        if (!active) return;
        const host = hostRef.current;
        if (
          !payload.active ||
          !host ||
          loadFailedRef.current ||
          editorModeRef.current === "reading"
        ) {
          lastOsDragPointRef.current = null;
          setIsFileDragOver(false);
          return;
        }
        const hit = matchHostDropPoint(host, payload.x, payload.y);
        if (hit) {
          lastOsDragPointRef.current = hit;
          setIsFileDragOver(true);
        } else {
          lastOsDragPointRef.current = null;
          setIsFileDragOver(false);
        }
      })
      .then((unlisten) => {
        if (active) {
          unlistenDragState = unlisten;
        } else {
          unlisten();
        }
      });

    void vaultFs
      .subscribeOsFileDrop((payload) => {
        if (!active) return;
        const prevPoint = lastOsDragPointRef.current;
        lastOsDragPointRef.current = null;
        setIsFileDragOver(false);

        const host = hostRef.current;
        const view = viewRef.current;
        if (
          !host ||
          !view ||
          loadFailedRef.current ||
          editorModeRef.current === "reading"
        ) {
          return;
        }

        const directHit = matchHostDropPoint(host, payload.x, payload.y);
        const isZeroCoordFallback =
          payload.x === 0 &&
          payload.y === 0 &&
          document.querySelectorAll(".editor-cm-host").length === 1;
        const dropPoint =
          directHit ??
          (payload.x === 0 && payload.y === 0 ? prevPoint : null);
        if (!dropPoint && !isZeroCoordFallback) {
          return;
        }

        const dropOffset = dropPoint
          ? (view.posAtCoords({ x: dropPoint.x, y: dropPoint.y }) ??
              view.state.selection.main.from)
          : view.state.selection.main.from;

        setAttachmentError(null);
        void onConsumeDroppedAttachmentsRef
          .current(payload.dropId)
          .then((result) => {
            if (!active || viewRef.current !== view) {
              return;
            }
            if (result.errors.length > 0) {
              setAttachmentError(result.errors[0]);
            }
            if (result.savedPaths.length === 0) {
              return;
            }
            const insertText = result.savedPaths
              .map((savedPath) => formatAttachmentMarkdown(notePath, savedPath))
              .join("\n");
            const safeFrom = Math.max(
              0,
              Math.min(dropOffset, view.state.doc.length),
            );
            view.dispatch({
              changes: { from: safeFrom, to: safeFrom, insert: insertText },
              selection: { anchor: safeFrom + insertText.length },
              scrollIntoView: true,
            });
            view.focus();
          })
          .catch((err) => {
            if (!active) return;
            setAttachmentError(err instanceof Error ? err.message : String(err));
          });
      })
      .then((unlisten) => {
        if (active) {
          unlistenFileDrop = unlisten;
        } else {
          unlisten();
        }
      });

    return () => {
      active = false;
      lastOsDragPointRef.current = null;
      unlistenDragState?.();
      unlistenFileDrop?.();
    };
  }, [doc.relativePath]);

  const commitInlineTitle = useCallback(
    async (focusEditorAfter: boolean) => {
      if (committingTitleRef.current) {
        return;
      }
      const currentTitle = splitNoteTitleAndExtension(doc.relativePath).title;
      const trimmed = titleDraft.trim();
      if (!trimmed || trimmed === currentTitle) {
        setTitleDraft(currentTitle);
        setTitleError(null);
        if (focusEditorAfter) {
          viewRef.current?.focus();
        }
        return;
      }

      const nextFileName = composeRenamedNoteFileName(
        doc.relativePath,
        titleDraft,
      );
      if (!nextFileName) {
        setTitleDraft(currentTitle);
        setTitleError("Name cannot be empty or contain '/' or '\\'.");
        return;
      }

      committingTitleRef.current = true;
      try {
        const error = await onRenameNote(doc.relativePath, nextFileName);
        if (error) {
          setTitleDraft(currentTitle);
          setTitleError(error);
          return;
        }
        setTitleError(null);
        if (focusEditorAfter) {
          requestAnimationFrame(() => {
            viewRef.current?.focus();
          });
        }
      } finally {
        committingTitleRef.current = false;
      }
    },
    [doc.relativePath, onRenameNote, titleDraft],
  );

  useEffect(() => {
    if (doc.isLoading) {
      return;
    }
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const relativePath = doc.relativePath;
    const noteLabel = baseNameFromRelativePath(relativePath);
    const initialMode = editorSessionStore.getMode(relativePath);
    const initialLoadFailed = loadFailedRef.current;

    const updateListener = EditorView.updateListener.of((update) => {
      const isExternal =
        editorSessionStore.isReplaying(relativePath) ||
        update.transactions.some((tr) => tr.annotation(externalSyncAnnotation));

      editorSessionStore.saveViewState(
        relativePath,
        update.view,
        update.state,
        isExternal,
      );

      if (!update.docChanged || isExternal) {
        return;
      }

      const nextContent = update.state.doc.toString();
      onChangeContentRef.current(relativePath, nextContent);

      const prevDepth = undoDepth(update.startState);
      const nextDepth = undoDepth(update.state);
      if (nextDepth > prevDepth) {
        undoManager.pushExternalStep({
          scope: "vault",
          label: `Edit ${noteLabel}`,
          revealResourcePath: relativePath,
          undo: (resolvedPath) => {
            const targetPath = resolvedPath ?? relativePath;
            editorSessionStore.undoDocument(targetPath, (path, content) => {
              onChangeContentRef.current(path, content);
            });
          },
          redo: (resolvedPath) => {
            const targetPath = resolvedPath ?? relativePath;
            editorSessionStore.redoDocument(targetPath, (path, content) => {
              onChangeContentRef.current(path, content);
            });
          },
        });
      }
    });

    const linkDomHandlers = EditorView.domEventHandlers({
      mousedown: (event, view) => {
        pendingLinkClickRef.current = null;
        if (event.button !== 0 || editorModeRef.current === "reading") {
          return false;
        }
        const hit = resolveEditorLinkAtPointer(event, view, relativePath);
        if (!hit) {
          return false;
        }

        // Ctrl/Cmd+Click enters link editing right at the clicked position.
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          view.dispatch({
            selection: { anchor: hit.pos },
            scrollIntoView: true,
          });
          view.focus();
          return true;
        }

        // If cursor is already strictly inside this link, allow normal clicking to edit it.
        // Caret sitting at the outer boundary (e.g. right after typing `]]`) still opens on click.
        const sel = view.state.selection.main;
        if (
          view.hasFocus &&
          isCaretStrictlyInsideRange(sel.from, sel.to, hit.from, hit.to)
        ) {
          return false;
        }

        // Plain click on a collapsed/unfocused link opens it without expanding syntax.
        event.preventDefault();
        pendingLinkClickRef.current = {
          target: hit.target,
          x: event.clientX,
          y: event.clientY,
        };
        return true;
      },
      click: (event, view) => {
        if (event.button !== 0) {
          return false;
        }
        if (editorModeRef.current === "reading") {
          const domSelection = window.getSelection();
          if (domSelection && !domSelection.isCollapsed) {
            return false;
          }
          const hit = resolveEditorLinkAtPointer(event, view, relativePath);
          if (!hit) {
            return false;
          }
          event.preventDefault();
          onOpenLinkRef.current(hit.target);
          return true;
        }

        const pending = pendingLinkClickRef.current;
        pendingLinkClickRef.current = null;
        if (!pending || event.ctrlKey || event.metaKey) {
          return false;
        }
        if (
          Math.abs(event.clientX - pending.x) > 5 ||
          Math.abs(event.clientY - pending.y) > 5
        ) {
          return false;
        }
        event.preventDefault();
        onOpenLinkRef.current(pending.target);
        return true;
      },
      paste: (event, view) => {
        if (loadFailedRef.current || editorModeRef.current === "reading") {
          return false;
        }
        const clipboard = event.clipboardData;
        if (!clipboard) {
          return false;
        }
        const pastedFiles: File[] = [];
        if (clipboard.files && clipboard.files.length > 0) {
          for (const file of Array.from(clipboard.files)) {
            if (buildClipboardAttachmentName(file)) {
              pastedFiles.push(file);
            }
          }
        } else if (clipboard.items && clipboard.items.length > 0) {
          for (const item of Array.from(clipboard.items)) {
            if (item.kind !== "file") continue;
            const file = item.getAsFile();
            if (file && buildClipboardAttachmentName(file)) {
              pastedFiles.push(file);
            }
          }
        }
        if (pastedFiles.length > 0) {
          event.preventDefault();
          void insertAttachmentFiles(view, relativePath, pastedFiles);
          return true;
        }

        const types = Array.from(clipboard.types ?? []);
        const plainText = clipboard.getData("text/plain") ?? "";
        const trimmedPlain = plainText.trim();
        const hasFileUriType =
          types.includes("text/uri-list") ||
          types.includes("x-special/gnome-copied-files");
        const looksLikeFilePathPaste =
          trimmedPlain === "" ||
          /^file:\/\//i.test(trimmedPlain) ||
          /^(?:\/|[a-zA-Z]:\\).+\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif|pdf)$/i.test(
            trimmedPlain,
          );

        if (!hasFileUriType && !looksLikeFilePathPaste) {
          return false;
        }

        event.preventDefault();
        setAttachmentError(null);
        void onImportClipboardFilesRef
          .current()
          .then((result) => {
            if (viewRef.current !== view) {
              return;
            }
            if (result.errors.length > 0) {
              setAttachmentError(result.errors[0]);
            }
            if (result.savedPaths.length > 0) {
              const insertText = result.savedPaths
                .map((savedPath) =>
                  formatAttachmentMarkdown(relativePath, savedPath),
                )
                .join("\n");
              const sel = view.state.selection.main;
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: insertText },
                selection: { anchor: sel.from + insertText.length },
                scrollIntoView: true,
              });
              view.focus();
              return;
            }
            if (result.errors.length === 0 && plainText.length > 0) {
              const sel = view.state.selection.main;
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: plainText },
                selection: { anchor: sel.from + plainText.length },
                scrollIntoView: true,
              });
              view.focus();
            }
          })
          .catch(() => {
            if (viewRef.current === view && plainText.length > 0) {
              const sel = view.state.selection.main;
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: plainText },
                selection: { anchor: sel.from + plainText.length },
                scrollIntoView: true,
              });
            }
          });
        return true;
      },
    });

    const initialSettings = editorSettingsRef.current;
    const bundle = createMarkdownExtensionBundle({
      readOnly: initialLoadFailed,
      mode: initialMode,
      editorSettings: initialSettings,
      imagePreview: buildImagePreviewOptions(relativePath),
      extraExtensions: [
        updateListener,
        linkDomHandlers,
        createInlineTagDecorationsExtension(),
        createWikilinkAutocompleteExtension(
          relativePath,
          () => wikilinkCandidatesRef.current,
        ),
        EditorView.contentAttributes.of({
          "aria-label": `Editor for ${relativePath}`,
          spellcheck: "false",
          "data-cm-editor": "true",
        }),
      ],
    });
    bundleRef.current = bundle;
    appliedConfigRef.current = {
      relativePath,
      mode: initialMode,
      loadFailed: initialLoadFailed,
    };
    appliedBehaviorRef.current = {
      relativePath,
      tabSize: initialSettings.tabSize,
      autoPairBrackets: initialSettings.autoPairBrackets,
      wrapSelection: initialSettings.wrapSelection,
    };

    const initialState = editorSessionStore.getOrCreateState(
      relativePath,
      docContentRef.current,
      bundle.extensions,
    );

    const view = new EditorView({
      state: initialState,
      parent: host,
    });
    view.dispatch({
      effects: bundle.modeCompartment.reconfigure([
        createMarkdownModeExtension(
          initialMode,
          buildImagePreviewOptions(relativePath),
        ),
        createWikilinkDecorationsExtension({
          sourcePath: relativePath,
          getCandidates: () => wikilinkCandidatesRef.current,
          hideSyntax: initialMode !== "source",
        }),
      ]),
    });
    viewRef.current = view;
    const unregisterView = editorSessionStore.registerView(relativePath, view);

    return () => {
      pendingLinkClickRef.current = null;
      unregisterView();
      editorSessionStore.saveViewState(relativePath, view, view.state, false);
      view.destroy();
      if (viewRef.current === view) {
        viewRef.current = null;
      }
      if (bundleRef.current === bundle) {
        bundleRef.current = null;
      }
      if (appliedConfigRef.current?.relativePath === relativePath) {
        appliedConfigRef.current = null;
      }
      if (appliedBehaviorRef.current?.relativePath === relativePath) {
        appliedBehaviorRef.current = null;
      }
    };
  }, [
    buildImagePreviewOptions,
    doc.relativePath,
    doc.isLoading,
    editorSessionStore,
    insertAttachmentFiles,
    undoManager,
  ]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || doc.isLoading) {
      return;
    }
    if (view.state.doc.toString() === doc.content) {
      return;
    }
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: doc.content },
      annotations: [
        Transaction.addToHistory.of(false),
        externalSyncAnnotation.of(true),
      ],
    });
  }, [doc.content, doc.isLoading, doc.relativePath]);

  useEffect(() => {
    const view = viewRef.current;
    const bundle = bundleRef.current;
    if (!view || !bundle) {
      return;
    }
    const prev = appliedConfigRef.current;
    if (
      prev &&
      prev.relativePath === doc.relativePath &&
      prev.mode === editorMode &&
      prev.loadFailed === doc.loadFailed
    ) {
      return;
    }
    appliedConfigRef.current = {
      relativePath: doc.relativePath,
      mode: editorMode,
      loadFailed: doc.loadFailed,
    };
    const isReadOnly = doc.loadFailed || editorMode === "reading";
    view.dispatch({
      effects: [
        bundle.modeCompartment.reconfigure([
          createMarkdownModeExtension(
            editorMode,
            buildImagePreviewOptions(doc.relativePath),
          ),
          createWikilinkDecorationsExtension({
            sourcePath: doc.relativePath,
            getCandidates: () => wikilinkCandidatesRef.current,
            hideSyntax: editorMode !== "source",
          }),
        ]),
        bundle.readOnlyCompartment.reconfigure([
          EditorState.readOnly.of(isReadOnly),
          EditorView.editable.of(!isReadOnly),
        ]),
      ],
    });
  }, [buildImagePreviewOptions, doc.loadFailed, doc.relativePath, editorMode]);

  useEffect(() => {
    const view = viewRef.current;
    const bundle = bundleRef.current;
    if (!view || !bundle || doc.isLoading) {
      return;
    }
    view.dispatch({
      effects: bundle.modeCompartment.reconfigure([
        createMarkdownModeExtension(
          editorMode,
          buildImagePreviewOptions(doc.relativePath),
        ),
        createWikilinkDecorationsExtension({
          sourcePath: doc.relativePath,
          getCandidates: () => wikilinkCandidatesRef.current,
          hideSyntax: editorMode !== "source",
        }),
      ]),
    });
  }, [
    buildImagePreviewOptions,
    doc.isLoading,
    doc.relativePath,
    editorMode,
    wikilinkCandidates,
  ]);

  useEffect(() => {
    const view = viewRef.current;
    const bundle = bundleRef.current;
    if (!view || !bundle) {
      return;
    }
    const prev = appliedBehaviorRef.current;
    if (
      prev &&
      prev.relativePath === doc.relativePath &&
      prev.tabSize === editorSettings.tabSize &&
      prev.autoPairBrackets === editorSettings.autoPairBrackets &&
      prev.wrapSelection === editorSettings.wrapSelection
    ) {
      return;
    }
    appliedBehaviorRef.current = {
      relativePath: doc.relativePath,
      tabSize: editorSettings.tabSize,
      autoPairBrackets: editorSettings.autoPairBrackets,
      wrapSelection: editorSettings.wrapSelection,
    };
    view.dispatch({
      effects: bundle.configCompartment.reconfigure(
        createEditorBehaviorExtensions(editorSettings),
      ),
    });
  }, [
    doc.relativePath,
    editorSettings,
    editorSettings.tabSize,
    editorSettings.autoPairBrackets,
    editorSettings.wrapSelection,
  ]);

  const closeMenu = useCallback(() => setMenuState(null), []);

  const handleCut = useCallback(
    async (from: number, to: number) => {
      const view = viewRef.current;
      if (
        !view ||
        doc.loadFailed ||
        editorModeRef.current === "reading" ||
        to <= from
      ) {
        return;
      }
      const range = clampRange(from, to, view.state.doc.length);
      if (range.to <= range.from) {
        return;
      }
      await copyTextWithFallback(view.state.sliceDoc(range.from, range.to));
      if (viewRef.current !== view) {
        return;
      }
      const liveRange = clampRange(range.from, range.to, view.state.doc.length);
      view.dispatch({
        changes: { from: liveRange.from, to: liveRange.to, insert: "" },
        selection: { anchor: liveRange.from },
        userEvent: "delete.cut",
      });
      view.focus();
    },
    [doc.loadFailed],
  );

  const handleCopy = useCallback(async (from: number, to: number) => {
    const view = viewRef.current;
    if (!view || to <= from) {
      return;
    }
    const range = clampRange(from, to, view.state.doc.length);
    if (range.to <= range.from) {
      return;
    }
    await copyTextWithFallback(view.state.sliceDoc(range.from, range.to));
    if (viewRef.current === view) {
      view.focus();
    }
  }, []);

  const handlePaste = useCallback(
    async (from: number, to: number) => {
      const view = viewRef.current;
      if (!view || doc.loadFailed || editorModeRef.current === "reading") {
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
        try {
          const clipText = await navigator.clipboard.readText();
          if (viewRef.current !== view) {
            return;
          }
          const liveRange = clampRange(from, to, view.state.doc.length);
          view.dispatch({
            changes: {
              from: liveRange.from,
              to: liveRange.to,
              insert: clipText,
            },
            selection: { anchor: liveRange.from + clipText.length },
            userEvent: "input.paste",
          });
          view.focus();
          return;
        } catch {
          // Fall back to execCommand when clipboard read permission is blocked.
        }
      }
      if (viewRef.current === view) {
        view.focus();
        document.execCommand("paste");
      }
    },
    [doc.loadFailed],
  );

  const handleSelectAll = useCallback(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      selection: { anchor: 0, head: view.state.doc.length },
    });
    view.focus();
  }, []);

  const runEditableAction = useCallback(
    (action: (view: EditorView) => void) => {
      const view = viewRef.current;
      if (!view || doc.loadFailed || editorModeRef.current === "reading") {
        return;
      }
      action(view);
    },
    [doc.loadFailed],
  );

  const searchResult = useMemo(() => {
    if (!searchOpen || !searchQuery) {
      return { matches: [], error: null as string | null };
    }
    return findSearchMatches(doc.content, searchQuery, {
      caseSensitive: searchCaseSensitive,
      useRegex: searchUseRegex,
    });
  }, [doc.content, searchCaseSensitive, searchOpen, searchQuery, searchUseRegex]);

  const safeMatchIndex =
    searchResult.matches.length > 0
      ? ((activeMatchIdx % searchResult.matches.length) +
          searchResult.matches.length) %
        searchResult.matches.length
      : -1;

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      effects: setSearchHighlightEffect.of({
        matches: searchOpen ? searchResult.matches : [],
        activeIndex: searchOpen ? safeMatchIndex : -1,
      }),
    });
  }, [safeMatchIndex, searchOpen, searchResult.matches]);

  const openSearchBar = useCallback((withReplace: boolean) => {
    const view = viewRef.current;
    if (view) {
      const sel = view.state.selection.main;
      if (!sel.empty && sel.to - sel.from <= 120) {
        const selectedText = view.state.doc.sliceString(sel.from, sel.to);
        if (!selectedText.includes("\n")) {
          setSearchQuery(selectedText);
          setActiveMatchIdx(0);
        }
      }
    }
    setSearchOpen(true);
    setReplaceOpen(withReplace && editorModeRef.current !== "reading");
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, []);

  const closeSearchBar = useCallback(() => {
    setSearchOpen(false);
    setReplaceOpen(false);
    viewRef.current?.focus();
  }, []);

  const jumpToSearchMatch = useCallback(
    (delta: 1 | -1) => {
      const count = searchResult.matches.length;
      if (count === 0) return;
      const nextIdx = (((safeMatchIndex < 0 ? 0 : safeMatchIndex) + delta) % count + count) % count;
      setActiveMatchIdx(nextIdx);
      const match = searchResult.matches[nextIdx];
      const view = viewRef.current;
      if (view && match) {
        view.dispatch({
          effects: EditorView.scrollIntoView(match.from, { y: "center" }),
        });
      }
    },
    [safeMatchIndex, searchResult.matches],
  );

  const handleReplaceCurrent = useCallback(() => {
    const view = viewRef.current;
    if (!view || view.state.readOnly || safeMatchIndex < 0) return;
    const match = searchResult.matches[safeMatchIndex];
    if (!match) return;
    view.dispatch({
      changes: { from: match.from, to: match.to, insert: replaceText },
      selection: { anchor: match.from + replaceText.length },
      scrollIntoView: true,
    });
  }, [replaceText, safeMatchIndex, searchResult.matches]);

  const handleReplaceAll = useCallback(() => {
    const view = viewRef.current;
    if (!view || view.state.readOnly || searchResult.matches.length === 0) return;
    view.dispatch({
      changes: searchResult.matches.map((m) => ({
        from: m.from,
        to: m.to,
        insert: replaceText,
      })),
    });
    setActiveMatchIdx(0);
    onNotify(
      `Replaced ${searchResult.matches.length} match${searchResult.matches.length === 1 ? "" : "es"}`,
    );
  }, [onNotify, replaceText, searchResult.matches]);

  const closeMoreMenu = useCallback(() => {
    setMoreMenuPos(null);
  }, []);

  const closeImageMenu = useCallback(() => {
    setImageMenuState(null);
  }, []);

  const removeImageLineFromNote = useCallback((lineFrom: number, lineTo: number) => {
    const view = viewRef.current;
    if (!view || view.state.readOnly) {
      return;
    }
    const safeFrom = Math.max(0, Math.min(lineFrom, view.state.doc.length));
    const safeTo = Math.max(safeFrom, Math.min(lineTo, view.state.doc.length));
    const line = view.state.doc.lineAt(safeFrom);
    const deleteTo =
      line.number < view.state.doc.lines && safeTo === line.to
        ? line.to + 1
        : safeTo;
    view.dispatch({
      changes: { from: safeFrom, to: deleteTo, insert: "" },
      selection: { anchor: safeFrom },
      scrollIntoView: true,
    });
    view.focus();
  }, []);

  if (doc.isLoading) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {doc.relativePath}...</div>
      </div>
    );
  }

  const isReadOnlyMode = doc.loadFailed || editorMode === "reading";
  const showError = doc.saveStatus === "error";
  const hasSelection = menuState !== null && menuState.to > menuState.from;

  let menuItems: ContextMenuEntry[] = [];
  if (menuState) {
    const mac = isMacOS();
    const modPrefix = mac ? "⌘" : "Ctrl+";
    const shortcutHint = (commandId: string): string | undefined => {
      const effective = commandRegistry.getShortcut(commandId);
      if (!effective) {
        return undefined;
      }
      const tokens = formatShortcutTokens(effective, mac);
      return tokens.length > 0 ? tokens.join(mac ? "" : "+") : undefined;
    };

    const range = { from: menuState.from, to: menuState.to };
    const { paragraph } = menuState;
    const headingLevels: HeadingLevel[] = [1, 2, 3, 4, 5, 6];

    menuItems = [
      {
        kind: "submenu",
        id: "menu-format",
        label: "Format",
        icon: FormatIcon,
        disabled: isReadOnlyMode,
        items: [
          {
            kind: "item",
            id: "format-bold",
            label: "Bold",
            icon: BoldIcon,
            shortcut: shortcutHint("editor.bold"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "bold", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-italic",
            label: "Italic",
            icon: ItalicIcon,
            shortcut: shortcutHint("editor.italic"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "italic", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-strikethrough",
            label: "Strikethrough",
            icon: StrikethroughIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "strikethrough", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-highlight",
            label: "Highlight",
            icon: HighlightIcon,
            shortcut: shortcutHint("editor.highlight"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "highlight", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-code",
            label: "Inline Code",
            icon: SourceCodeIcon,
            shortcut: shortcutHint("editor.inlineCode"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "code", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-math",
            label: "Math",
            icon: MathIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "math", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-comment",
            label: "Comment",
            icon: CommentIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "comment", range),
              );
            },
          },
          { kind: "separator", id: "sep-clear-format" },
          {
            kind: "item",
            id: "format-clear",
            label: "Clear Formatting",
            icon: ClearFormatIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => clearFormatting(view, range));
            },
          },
        ],
      },
      {
        kind: "submenu",
        id: "menu-paragraph",
        label: "Paragraph",
        icon: ParagraphIcon,
        disabled: isReadOnlyMode,
        items: [
          {
            kind: "item",
            id: "para-bullet",
            label: "Bulleted List",
            icon: ListBulletIcon,
            checked: paragraph.listKind === "bullet",
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                toggleListLine(view, "bullet", range),
              );
            },
          },
          {
            kind: "item",
            id: "para-numbered",
            label: "Numbered List",
            icon: ListOrderedIcon,
            checked: paragraph.listKind === "numbered",
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                toggleListLine(view, "numbered", range),
              );
            },
          },
          {
            kind: "item",
            id: "para-task",
            label: "Task List",
            icon: ListTaskIcon,
            checked: paragraph.listKind === "task",
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => toggleListLine(view, "task", range));
            },
          },
          { kind: "separator", id: "sep-headings" },
          ...headingLevels.map<ContextMenuEntry>((level) => ({
            kind: "item",
            id: `para-h${level}`,
            label: `Heading ${level}`,
            icon: HeadingIcon,
            checked: paragraph.headingLevel === level,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => setHeadingLevel(view, level, range));
            },
          })),
          {
            kind: "item",
            id: "para-no-heading",
            label: "No Heading",
            icon: TextCursorIcon,
            checked: paragraph.headingLevel === 0,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => setHeadingLevel(view, 0, range));
            },
          },
          { kind: "separator", id: "sep-quote" },
          {
            kind: "item",
            id: "para-quote",
            label: "Quote",
            icon: QuoteIcon,
            checked: paragraph.isQuote,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => toggleQuoteLine(view, range));
            },
          },
        ],
      },
      {
        kind: "submenu",
        id: "menu-insert",
        label: "Insert",
        icon: PlusSquareIcon,
        disabled: isReadOnlyMode,
        items: [
          {
            kind: "item",
            id: "insert-footnote",
            label: "Footnote",
            icon: FootnoteIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => insertFootnote(view, menuState.to));
            },
          },
          {
            kind: "item",
            id: "insert-table",
            label: "Table",
            icon: TableIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                insertTableTemplate(view, menuState.to),
              );
            },
          },
          {
            kind: "item",
            id: "insert-callout",
            label: "Callout",
            icon: CalloutIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                insertCalloutTemplate(view, menuState.to),
              );
            },
          },
          {
            kind: "item",
            id: "insert-hr",
            label: "Horizontal Rule",
            icon: HorizontalRuleIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                insertHorizontalRule(view, menuState.to),
              );
            },
          },
          {
            kind: "item",
            id: "insert-codeblock",
            label: "Code Block",
            icon: SourceCodeIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => insertCodeBlock(view, menuState.to));
            },
          },
          {
            kind: "item",
            id: "insert-mathblock",
            label: "Math Block",
            icon: MathIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => insertMathBlock(view, menuState.to));
            },
          },
        ],
      },
      { kind: "separator", id: "sep-links" },
      {
        kind: "item",
        id: "add-internal-link",
        label: "Add Link",
        icon: LinkIcon,
        disabled: isReadOnlyMode,
        onSelect: () => {
          runEditableAction((view) => applyInternalLink(view, range));
        },
      },
      {
        kind: "item",
        id: "add-external-link",
        label: "Add External Link",
        icon: ExternalLinkIcon,
        shortcut: shortcutHint("editor.link"),
        disabled: isReadOnlyMode,
        onSelect: () => {
          runEditableAction((view) => applyLinkFormat(view, range));
        },
      },
      { kind: "separator", id: "sep-clipboard" },
      {
        kind: "item",
        id: "cut",
        label: "Cut",
        icon: CutIcon,
        shortcut: `${modPrefix}X`,
        disabled: !hasSelection || isReadOnlyMode,
        onSelect: () => {
          void handleCut(menuState.from, menuState.to);
        },
      },
      {
        kind: "item",
        id: "copy",
        label: "Copy",
        icon: CopyIcon,
        shortcut: `${modPrefix}C`,
        disabled: !hasSelection,
        onSelect: () => {
          void handleCopy(menuState.from, menuState.to);
        },
      },
      {
        kind: "item",
        id: "paste",
        label: "Paste",
        icon: PasteIcon,
        shortcut: `${modPrefix}V`,
        disabled: isReadOnlyMode,
        onSelect: () => {
          void handlePaste(menuState.from, menuState.to);
        },
      },
      { kind: "separator", id: "sep-select" },
      {
        kind: "item",
        id: "select-all",
        label: "Select All",
        icon: SelectAllIcon,
        shortcut: `${modPrefix}A`,
        disabled: doc.content.length === 0,
        onSelect: handleSelectAll,
      },
    ];
  }

  const moreMenuItems: ContextMenuEntry[] = moreMenuPos
    ? [
        {
          kind: "item",
          id: "note-rename",
          label: t("menu.renameNote"),
          icon: EditIcon,
          onSelect: () => onStartRenameInExplorer(doc.relativePath),
        },
        {
          kind: "item",
          id: "note-bookmark",
          label: isBookmarked ? "Remove Bookmark" : t("menu.bookmarkNote"),
          icon: BookmarkIcon,
          onSelect: () => onToggleBookmark(doc.relativePath),
        },
        { kind: "separator", id: "more-sep-split" },
        {
          kind: "item",
          id: "note-split-right",
          label: t("menu.splitRight"),
          icon: SplitHorizontalIcon,
          onSelect: () => onSplitNote(doc.relativePath, "horizontal"),
        },
        {
          kind: "item",
          id: "note-split-down",
          label: t("menu.splitDown"),
          icon: SplitVerticalIcon,
          onSelect: () => onSplitNote(doc.relativePath, "vertical"),
        },
        { kind: "separator", id: "more-sep-file" },
        {
          kind: "item",
          id: "note-duplicate",
          label: t("menu.duplicateNote"),
          icon: CopyIcon,
          onSelect: () => onDuplicateNote(doc.relativePath),
        },
        {
          kind: "item",
          id: "note-copy-path",
          label: t("menu.copyRelativePath"),
          icon: LinkIcon,
          onSelect: () => {
            void copyTextWithFallback(doc.relativePath).then(() => {
              onNotify("Copied relative path");
            });
          },
        },
        {
          kind: "item",
          id: "note-copy-full-path",
          label: t("menu.copyFullPath"),
          icon: CopyIcon,
          onSelect: () => {
            void onGetFullPath(doc.relativePath)
              .then((fullPath) => copyTextWithFallback(fullPath))
              .then(() => {
                onNotify("Copied full path");
              })
              .catch(() => copyTextWithFallback(doc.relativePath));
          },
        },
        {
          kind: "item",
          id: "note-reveal-explorer",
          label: t("menu.revealInExplorer"),
          icon: FolderIcon,
          onSelect: () => onRevealInExplorer(doc.relativePath),
        },
        {
          kind: "item",
          id: "note-reveal-os",
          label: t("menu.revealInFileManager"),
          icon: RevealFileIcon,
          onSelect: () => onRevealInFileManager(doc.relativePath),
        },
        { kind: "separator", id: "more-sep-danger" },
        {
          kind: "item",
          id: "note-delete",
          label: t("menu.deleteNote"),
          icon: TrashIcon,
          danger: true,
          onSelect: () => onTrashNote(doc.relativePath),
        },
      ]
    : [];

  const imageMenuItems: ContextMenuEntry[] = imageMenuState
    ? [
        {
          kind: "item",
          id: "img-open",
          label: isPdfFile(imageMenuState.relativePath) ? "Open PDF" : "Open Image",
          icon: ImageIcon,
          onSelect: () => {
            onOpenLink({
              kind: "relative",
              relativePath: imageMenuState.relativePath,
            });
          },
        },
        ...(editorMode === "live"
          ? [
              {
                kind: "item" as const,
                id: "img-edit-md",
                label: "Edit Markdown",
                icon: EditIcon,
                onSelect: () => {
                  const view = viewRef.current;
                  if (!view) return;
                  const pos = Math.max(
                    0,
                    Math.min(imageMenuState.lineFrom, view.state.doc.length),
                  );
                  view.dispatch({
                    selection: { anchor: pos },
                    scrollIntoView: true,
                  });
                  view.focus();
                },
              },
            ]
          : []),
        { kind: "separator", id: "img-sep-path" },
        {
          kind: "item",
          id: "img-copy-rel",
          label: "Copy Relative Path",
          icon: CopyIcon,
          onSelect: () => {
            void copyTextWithFallback(imageMenuState.relativePath).then(() => {
              onNotify("Copied relative path");
            });
          },
        },
        {
          kind: "item",
          id: "img-copy-full",
          label: "Copy Full Path",
          icon: CopyIcon,
          onSelect: () => {
            void onGetFullPath(imageMenuState.relativePath)
              .then((fullPath) => copyTextWithFallback(fullPath))
              .then(() => {
                onNotify("Copied full path");
              })
              .catch(() => copyTextWithFallback(imageMenuState.relativePath));
          },
        },
        {
          kind: "item",
          id: "img-reveal-explorer",
          label: t("menu.revealInExplorer"),
          icon: FolderIcon,
          onSelect: () => onRevealInExplorer(imageMenuState.relativePath),
        },
        {
          kind: "item",
          id: "img-reveal-fm",
          label: t("menu.revealInFileManager"),
          icon: RevealFileIcon,
          onSelect: () => onRevealInFileManager(imageMenuState.relativePath),
        },
        ...(!isReadOnlyMode
          ? [
              { kind: "separator" as const, id: "img-sep-delete" },
              {
                kind: "item" as const,
                id: "img-remove-note",
                label: "Remove from Note",
                icon: TrashIcon,
                onSelect: () =>
                  removeImageLineFromNote(
                    imageMenuState.lineFrom,
                    imageMenuState.lineTo,
                  ),
              },
              {
                kind: "item" as const,
                id: "img-remove-and-trash",
                label: "Remove & Move File to Trash",
                icon: TrashIcon,
                danger: true,
                onSelect: () => {
                  removeImageLineFromNote(
                    imageMenuState.lineFrom,
                    imageMenuState.lineTo,
                  );
                  onTrashNote(imageMenuState.relativePath);
                },
              },
            ]
          : []),
      ]
    : [];

  return (
    <div
      className="pane-host"
      onKeyDown={(e) => {
        const mod = isMacOS() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
        if (mod && !e.altKey && !e.shiftKey && e.code === "KeyF") {
          e.preventDefault();
          e.stopPropagation();
          openSearchBar(false);
          return;
        }
        if (mod && !e.altKey && !e.shiftKey && e.code === "KeyH") {
          e.preventDefault();
          e.stopPropagation();
          openSearchBar(true);
        }
      }}
    >
      {searchOpen && (
        <div
          className="editor-search-card"
          role="search"
          aria-label="Find in note"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeSearchBar();
            }
          }}
        >
          <div className="editor-search-row">
            <input
              ref={searchInputRef}
              type="text"
              className="editor-search-input"
              placeholder="Find in note..."
              value={searchQuery}
              aria-label="Find query"
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setActiveMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  jumpToSearchMatch(e.shiftKey ? -1 : 1);
                }
              }}
            />
            <span className="editor-search-count">
              {searchResult.error
                ? "Regex err"
                : !searchQuery
                  ? ""
                  : searchResult.matches.length === 0
                    ? "0 / 0"
                    : `${safeMatchIndex + 1} / ${searchResult.matches.length}`}
            </span>
            <button
              type="button"
              className={`editor-search-toggle${searchCaseSensitive ? " is-active" : ""}`}
              title="Match Case"
              aria-pressed={searchCaseSensitive}
              onClick={() => setSearchCaseSensitive((v) => !v)}
            >
              Aa
            </button>
            <button
              type="button"
              className={`editor-search-toggle${searchUseRegex ? " is-active" : ""}`}
              title="Use Regular Expression"
              aria-pressed={searchUseRegex}
              onClick={() => setSearchUseRegex((v) => !v)}
            >
              .*
            </button>
            <button
              type="button"
              className="editor-search-btn"
              title="Previous Match (Shift+Enter)"
              aria-label="Previous Match"
              disabled={searchResult.matches.length === 0}
              onClick={() => jumpToSearchMatch(-1)}
            >
              <ArrowLeftIcon />
            </button>
            <button
              type="button"
              className="editor-search-btn"
              title="Next Match (Enter)"
              aria-label="Next Match"
              disabled={searchResult.matches.length === 0}
              onClick={() => jumpToSearchMatch(1)}
            >
              <ArrowRightIcon />
            </button>
            {!isReadOnlyMode && (
              <button
                type="button"
                className={`editor-search-toggle${replaceOpen ? " is-active" : ""}`}
                title="Toggle Replace (Ctrl+H)"
                aria-pressed={replaceOpen}
                onClick={() => setReplaceOpen((v) => !v)}
              >
                Rep
              </button>
            )}
            <button
              type="button"
              className="editor-search-btn"
              title="Close (Esc)"
              aria-label="Close Search"
              onClick={closeSearchBar}
            >
              <CloseIcon />
            </button>
          </div>

          {replaceOpen && !isReadOnlyMode && (
            <div className="editor-search-row">
              <input
                type="text"
                className="editor-search-input"
                placeholder="Replace with..."
                value={replaceText}
                aria-label="Replace text"
                onChange={(e) => setReplaceText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleReplaceCurrent();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-xs"
                disabled={searchResult.matches.length === 0}
                onClick={handleReplaceCurrent}
              >
                Replace
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={searchResult.matches.length === 0}
                onClick={handleReplaceAll}
              >
                All
              </button>
            </div>
          )}
        </div>
      )}

      <div className="editor-floating-controls">
        {showError && (
          <span
            className="editor-error-badge"
            role="alert"
            title={doc.errorMessage ?? "Save error"}
          >
            {doc.errorMessage ?? "Save error"}
          </span>
        )}

        <div
          className="editor-mode-switch"
          role="group"
          aria-label="Editor mode"
        >
          <button
            type="button"
            className={`editor-mode-btn${editorMode === "live" ? " is-active" : ""}`}
            aria-pressed={editorMode === "live"}
            aria-label="Live Preview"
            onClick={() => setEditorMode("live")}
            title="Live Preview"
          >
            <TextCursorIcon />
          </button>
          <button
            type="button"
            className={`editor-mode-btn${editorMode === "source" ? " is-active" : ""}`}
            aria-pressed={editorMode === "source"}
            aria-label="Source Mode"
            onClick={() => setEditorMode("source")}
            title="Source Mode"
          >
            <SourceCodeIcon />
          </button>
          <button
            type="button"
            className={`editor-mode-btn${editorMode === "reading" ? " is-active" : ""}`}
            aria-pressed={editorMode === "reading"}
            aria-label="Reading Mode"
            onClick={() => setEditorMode("reading")}
            title="Reading Mode"
          >
            <BookOpenIcon />
          </button>
        </div>

        <button
          type="button"
          className={`editor-more-btn${moreMenuPos ? " is-active" : ""}`}
          aria-label="More options"
          aria-haspopup="menu"
          aria-expanded={moreMenuPos !== null}
          title="More options"
          onClick={(e) => {
            e.stopPropagation();
            if (moreMenuPos) {
              setMoreMenuPos(null);
              return;
            }
            setMenuState(null);
            const rect = e.currentTarget.getBoundingClientRect();
            setMoreMenuPos({
              x: Math.max(8, rect.right - 220),
              y: rect.bottom + 4,
            });
          }}
        >
          <MoreVerticalIcon />
        </button>
      </div>

      {doc.externalConflict === "modified" && (
        <div className="editor-conflict-bar" role="alert">
          <span className="editor-conflict-text">
            File changed on disk. Autosave is paused.
          </span>
          <div className="editor-conflict-actions">
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => onReloadFromDisk(doc.relativePath)}
            >
              Reload from Disk
            </button>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => onKeepMine(doc.relativePath)}
            >
              Keep Mine
            </button>
          </div>
        </div>
      )}

      {doc.externalConflict === "deleted" && (
        <div className="editor-conflict-bar is-deleted" role="alert">
          <span className="editor-conflict-text">
            File was removed on disk. Autosave is paused.
          </span>
          <div className="editor-conflict-actions">
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => onCloseExternallyDeleted(doc.relativePath)}
            >
              Close Tab
            </button>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => onKeepMine(doc.relativePath)}
            >
              Keep Mine
            </button>
          </div>
        </div>
      )}

      {attachmentError && (
        <div className="editor-conflict-bar is-deleted" role="alert">
          <span className="editor-conflict-text">{attachmentError}</span>
          <div className="editor-conflict-actions">
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => setAttachmentError(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="editor-scroll-canvas">
      {editorSettings.showInlineTitle && (
        <div className="editor-inline-title-wrap">
          <input
            type="text"
            className="editor-inline-title"
            value={titleDraft}
            readOnly={isReadOnlyMode}
            aria-label="Note title"
            placeholder="Untitled"
            spellCheck={false}
            onChange={(e) => {
              setTitleDraft(e.target.value);
              if (titleError) {
                setTitleError(null);
              }
            }}
            onBlur={() => {
              if (!isReadOnlyMode) {
                void commitInlineTitle(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!isReadOnlyMode) {
                  void commitInlineTitle(true);
                } else {
                  viewRef.current?.focus();
                }
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setTitleDraft(
                  splitNoteTitleAndExtension(doc.relativePath).title,
                );
                setTitleError(null);
                viewRef.current?.focus();
                return;
              }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (!isReadOnlyMode) {
                  void commitInlineTitle(true);
                } else {
                  viewRef.current?.focus();
                }
              }
            }}
          />
          {titleError && (
            <div className="editor-title-error" role="alert">
              {titleError}
            </div>
          )}
        </div>
      )}

      <div
        ref={hostRef}
        className={`editor-cm-host${editorSettings.showInlineTitle ? "" : " is-no-inline-title"}${isFileDragOver ? " is-file-drag-over" : ""}`}
        onDragOver={(e) => {
          if (isReadOnlyMode || isInktineTabDrag(e.dataTransfer)) {
            return;
          }
          if (!Array.from(e.dataTransfer.types).includes("Files")) {
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!isFileDragOver) {
            setIsFileDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsFileDragOver(false);
          }
        }}
        onDrop={(e) => {
          setIsFileDragOver(false);
          if (isReadOnlyMode || isInktineTabDrag(e.dataTransfer)) {
            return;
          }
          const droppedFiles = Array.from(e.dataTransfer.files);
          if (droppedFiles.length === 0) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          const view = viewRef.current;
          if (!view) {
            return;
          }
          const dropPos =
            view.posAtCoords({ x: e.clientX, y: e.clientY }) ??
            view.state.selection.main.from;
          void insertAttachmentFiles(view, doc.relativePath, droppedFiles, dropPos);
        }}
        onClick={(e) => {
          if (e.button !== 0 || e.ctrlKey || e.metaKey) {
            return;
          }
          const targetEl = eventTargetToElement(e.target);
          const tableLink = targetEl?.closest<HTMLElement>("[data-link-href]");
          const rawHref = tableLink?.dataset.linkHref;
          if (!rawHref) {
            return;
          }
          if (editorMode === "reading") {
            const domSelection = window.getSelection();
            if (domSelection && !domSelection.isCollapsed) {
              return;
            }
          }
          const resolved = classifyLinkTarget(rawHref, doc.relativePath);
          if (!resolved) {
            return;
          }
          e.preventDefault();
          onOpenLink(resolved);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const view = viewRef.current;
          const mainSel = view?.state.selection.main;
          const from = mainSel?.from ?? 0;
          const to = mainSel?.to ?? 0;
          const paragraph: ParagraphState = view
            ? inspectParagraphState(view.state, from)
            : { listKind: null, headingLevel: 0, isQuote: false };
          setMenuState({
            x: e.clientX,
            y: e.clientY,
            from,
            to,
            paragraph,
          });
        }}
      />
      </div>

      <ContextMenu
        menu={
          menuState
            ? {
                x: menuState.x,
                y: menuState.y,
                label: "Editor actions",
                items: menuItems,
              }
            : null
        }
        onClose={closeMenu}
      />

      <ContextMenu
        menu={
          moreMenuPos
            ? {
                x: moreMenuPos.x,
                y: moreMenuPos.y,
                label: "Note options",
                items: moreMenuItems,
              }
            : null
        }
        onClose={closeMoreMenu}
      />

      <ContextMenu
        menu={
          imageMenuState
            ? {
                x: imageMenuState.x,
                y: imageMenuState.y,
                label: "Image actions",
                items: imageMenuItems,
              }
            : null
        }
        onClose={closeImageMenu}
      />
    </div>
  );
}
