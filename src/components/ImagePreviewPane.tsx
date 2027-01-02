import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SplitDirection } from "../core/layoutTree";
import {
  formatByteSize,
  type MediaBlobEntry,
  type VaultMediaCache,
} from "../core/mediaFiles";
import { t } from "../i18n";
import { baseNameFromRelativePath } from "../lib/relativePath";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import {
  BookmarkIcon,
  CopyIcon,
  FolderIcon,
  MoreVerticalIcon,
  RevealFileIcon,
  SplitHorizontalIcon,
  SplitVerticalIcon,
  TrashIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "./Icons";

export interface ImagePreviewPaneProps {
  relativePath: string;
  mediaCache: VaultMediaCache;
  isBookmarked: boolean;
  onToggleBookmark: (relativePath: string) => void;
  onSplitFile: (relativePath: string, direction: SplitDirection) => void;
  onRevealInExplorer: (relativePath: string) => void;
  onRevealInFileManager: (relativePath: string) => void;
  onGetFullPath: (relativePath: string) => Promise<string>;
  onTrashFile: (relativePath: string) => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.25;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(value.toFixed(2))));
}

export function ImagePreviewPane({
  relativePath,
  mediaCache,
  isBookmarked,
  onToggleBookmark,
  onSplitFile,
  onRevealInExplorer,
  onRevealInFileManager,
  onGetFullPath,
  onTrashFile,
  onNotify,
}: ImagePreviewPaneProps) {
  const [entry, setEntry] = useState<MediaBlobEntry | null>(() =>
    mediaCache.peek(relativePath) ?? null,
  );
  const [loading, setLoading] = useState(() => !mediaCache.peek(relativePath));
  const [error, setError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const fileName = useMemo(() => baseNameFromRelativePath(relativePath), [relativePath]);

  useEffect(() => {
    let cancelled = false;
    const cached = mediaCache.peek(relativePath);
    if (cached) {
      setEntry(cached);
      setLoading(false);
      setError(null);
    } else {
      setEntry(null);
      setLoading(true);
      setError(null);
    }
    setDimensions(null);
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
    setIsPanning(false);
    panStartRef.current = null;

    void mediaCache
      .getBlobEntry(relativePath)
      .then((loaded) => {
        if (cancelled) return;
        setEntry(loaded);
        setLoading(false);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [mediaCache, relativePath]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    frame.style.setProperty("--media-zoom", String(zoomScale));
    frame.style.setProperty("--media-pan-x", `${Math.round(pan.x)}px`);
    frame.style.setProperty("--media-pan-y", `${Math.round(pan.y)}px`);
  }, [zoomScale, pan]);

  const applyZoom = useCallback((nextScale: number) => {
    const clamped = clampZoom(nextScale);
    setZoomScale(clamped);
    if (clamped <= 1) {
      setPan({ x: 0, y: 0 });
    }
  }, []);

  const handleZoomOut = useCallback(() => {
    applyZoom(zoomScale - ZOOM_STEP);
  }, [applyZoom, zoomScale]);

  const handleZoomIn = useCallback(() => {
    applyZoom(zoomScale + ZOOM_STEP);
  }, [applyZoom, zoomScale]);

  const handleResetView = useCallback(() => {
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleStageWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      applyZoom(zoomScale + delta);
    },
    [applyZoom, zoomScale],
  );

  const handleStagePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || zoomScale <= 1) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panStartRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: pan.x,
        originY: pan.y,
      };
      setIsPanning(true);
    },
    [pan.x, pan.y, zoomScale],
  );

  const handleStagePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const active = panStartRef.current;
      if (!active || active.pointerId !== event.pointerId) {
        return;
      }
      setPan({
        x: active.originX + (event.clientX - active.startX),
        y: active.originY + (event.clientY - active.startY),
      });
    },
    [],
  );

  const endPan = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const active = panStartRef.current;
    if (!active || active.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panStartRef.current = null;
    setIsPanning(false);
  }, []);

  const handleDoubleClick = useCallback(() => {
    if (zoomScale === 1) {
      applyZoom(2);
    } else {
      handleResetView();
    }
  }, [applyZoom, handleResetView, zoomScale]);

  const menuEntries = useMemo<ContextMenuEntry[]>(
    () => [
      {
        kind: "item",
        id: "bookmark",
        label: isBookmarked ? "Remove Bookmark" : "Bookmark File",
        icon: BookmarkIcon,
        onSelect: () => onToggleBookmark(relativePath),
      },
      { kind: "separator", id: "sep-split" },
      {
        kind: "item",
        id: "split-right",
        label: "Split Right",
        icon: SplitHorizontalIcon,
        onSelect: () => onSplitFile(relativePath, "horizontal"),
      },
      {
        kind: "item",
        id: "split-down",
        label: "Split Down",
        icon: SplitVerticalIcon,
        onSelect: () => onSplitFile(relativePath, "vertical"),
      },
      { kind: "separator", id: "sep-path" },
      {
        kind: "item",
        id: "copy-relative-path",
        label: "Copy Relative Path",
        icon: CopyIcon,
        onSelect: () => {
          void navigator.clipboard.writeText(relativePath).then(() => {
            onNotify("Copied relative path");
          });
        },
      },
      {
        kind: "item",
        id: "copy-full-path",
        label: "Copy Full Path",
        icon: CopyIcon,
        onSelect: () => {
          void onGetFullPath(relativePath).then((fullPath) => {
            void navigator.clipboard.writeText(fullPath).then(() => {
              onNotify("Copied full path");
            });
          });
        },
      },
      {
        kind: "item",
        id: "reveal-explorer",
        label: t("menu.revealInExplorer"),
        icon: RevealFileIcon,
        onSelect: () => onRevealInExplorer(relativePath),
      },
      {
        kind: "item",
        id: "reveal-fm",
        label: t("menu.revealInFileManager"),
        icon: FolderIcon,
        onSelect: () => onRevealInFileManager(relativePath),
      },
      { kind: "separator", id: "sep-trash" },
      {
        kind: "item",
        id: "trash-file",
        label: "Move to Trash",
        icon: TrashIcon,
        danger: true,
        onSelect: () => onTrashFile(relativePath),
      },
    ],
    [
      isBookmarked,
      onGetFullPath,
      onNotify,
      onRevealInExplorer,
      onRevealInFileManager,
      onSplitFile,
      onToggleBookmark,
      onTrashFile,
      relativePath,
    ],
  );

  const openMoreMenu = useCallback(() => {
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuPos({ x: Math.max(8, rect.right - 220), y: rect.bottom + 4 });
  }, []);

  const metaParts: string[] = [];
  if (dimensions) {
    metaParts.push(`${dimensions.width} × ${dimensions.height}`);
  }
  if (entry) {
    metaParts.push(formatByteSize(entry.byteLength));
  }

  const isReset = zoomScale === 1 && pan.x === 0 && pan.y === 0;

  return (
    <div className="media-pane">
      <div className="media-floating-controls">
        {metaParts.length > 0 && (
          <span className="media-floating-meta">{metaParts.join(" · ")}</span>
        )}
        <button
          type="button"
          className="media-tool-btn"
          onClick={handleZoomOut}
          disabled={zoomScale <= MIN_ZOOM}
          title="Zoom Out"
          aria-label="Zoom Out"
        >
          <ZoomOutIcon />
        </button>
        <button
          type="button"
          className={`media-tool-btn media-tool-text${isReset ? " is-active" : ""}`}
          onClick={handleResetView}
          title="Reset to 100%"
        >
          {Math.round(zoomScale * 100)}%
        </button>
        <button
          type="button"
          className="media-tool-btn"
          onClick={handleZoomIn}
          disabled={zoomScale >= MAX_ZOOM}
          title="Zoom In"
          aria-label="Zoom In"
        >
          <ZoomInIcon />
        </button>
        <button
          ref={moreBtnRef}
          type="button"
          className={`media-tool-btn${menuPos ? " is-active" : ""}`}
          onClick={openMoreMenu}
          title="File Options"
          aria-label="File Options"
        >
          <MoreVerticalIcon />
        </button>
      </div>

      <div
        className={`media-stage image-stage${zoomScale > 1 ? " is-pannable" : ""}${isPanning ? " is-panning" : ""}`}
        onWheel={handleStageWheel}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPos({ x: e.clientX, y: e.clientY });
        }}
      >
        {loading && <div className="media-status">Loading image...</div>}
        {!loading && error && (
          <div className="media-status is-error">Failed to load image: {error}</div>
        )}
        {!loading && !error && entry && (
          <div ref={frameRef} className="media-image-frame">
            <img
              src={entry.blobUrl}
              alt={fileName}
              className="media-image is-fit"
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setDimensions({
                    width: el.naturalWidth,
                    height: el.naturalHeight,
                  });
                }
              }}
              onError={() => {
                setError("The file could not be decoded as an image.");
              }}
            />
          </div>
        )}
      </div>

      <ContextMenu
        menu={
          menuPos
            ? {
                x: menuPos.x,
                y: menuPos.y,
                label: "Image options",
                items: menuEntries,
              }
            : null
        }
        onClose={() => setMenuPos(null)}
      />
    </div>
  );
}
