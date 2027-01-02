import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SplitDirection } from "../core/layoutTree";
import { formatByteSize, type VaultMediaCache } from "../core/mediaFiles";
import { t } from "../i18n";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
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

export interface PdfPreviewPaneProps {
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

const MIN_PDF_ZOOM = 0.5;
const MAX_PDF_ZOOM = 3;
const PDF_ZOOM_STEP = 0.25;

let pdfjsModulePromise: Promise<typeof import("pdfjs-dist")> | null = null;

async function loadPdfJs(): Promise<typeof import("pdfjs-dist")> {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("pdfjs-dist").then((mod) => {
      if (mod.GlobalWorkerOptions.workerSrc !== pdfWorkerUrl) {
        mod.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      }
      return mod;
    });
  }
  return pdfjsModulePromise;
}

export function PdfPreviewPane({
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
}: PdfPreviewPaneProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [byteLength, setByteLength] = useState<number | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoomScale, setZoomScale] = useState(1);
  const [stageWidth, setStageWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  // Measure available stage width for Fit-Width mode.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const updateWidth = () => {
      const next = Math.max(240, Math.floor(stage.clientWidth - 48));
      setStageWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
    };
    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Load PDF bytes and open PDFDocumentProxy.
  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setPageNumber(1);
    setPageInput("1");
    setByteLength(null);

    void (async () => {
      try {
        const [pdfjs, bytes] = await Promise.all([
          loadPdfJs(),
          mediaCache.readBinaryBytes(relativePath),
        ]);
        if (cancelled) return;
        setByteLength(bytes.byteLength);

        const task = pdfjs.getDocument({ data: bytes });
        loadingTask = task;
        const doc = await task.promise;
        if (cancelled) {
          void task.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNumber(1);
        setPageInput("1");
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [mediaCache, relativePath]);

  // Render active page onto `<canvas>` with HiDPI crispness.
  useEffect(() => {
    if (!pdfDoc) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
      renderTaskRef.current = null;
    }

    setRendering(true);
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale =
          stageWidth > 0 && baseViewport.width > 0
            ? Math.min(2.2, Math.max(0.5, stageWidth / baseViewport.width))
            : 1;
        const effectiveScale = fitScale * zoomScale;

        const cssViewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: effectiveScale * dpr });

        canvas.width = Math.max(1, Math.floor(renderViewport.width));
        canvas.height = Math.max(1, Math.floor(renderViewport.height));
        canvas.style.setProperty("--pdf-canvas-width", `${Math.floor(cssViewport.width)}px`);
        canvas.style.setProperty("--pdf-canvas-height", `${Math.floor(cssViewport.height)}px`);

        const task = page.render({
          canvas,
          viewport: renderViewport,
        });
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled) {
          setRendering(false);
        }
      } catch (err) {
        if (cancelled) return;
        const name =
          err && typeof err === "object" && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (name === "RenderingCancelledException") {
          return;
        }
        setRendering(false);
        setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, pageNumber, zoomScale, stageWidth]);

  const goToPage = useCallback(
    (nextPage: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(numPages, Math.max(1, Math.trunc(nextPage)));
      setPageNumber(clamped);
      setPageInput(String(clamped));
      stageRef.current?.scrollTo({ top: 0 });
    },
    [numPages],
  );

  const commitPageInput = useCallback(() => {
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setPageInput(String(pageNumber));
      return;
    }
    goToPage(parsed);
  }, [goToPage, pageInput, pageNumber]);

  const handleZoomOut = useCallback(() => {
    setZoomScale((prev) => Math.max(MIN_PDF_ZOOM, Number((prev - PDF_ZOOM_STEP).toFixed(2))));
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoomScale((prev) => Math.min(MAX_PDF_ZOOM, Number((prev + PDF_ZOOM_STEP).toFixed(2))));
  }, []);

  const handleResetZoom = useCallback(() => {
    setZoomScale(1);
  }, []);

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

  return (
    <div className="media-pane">
      <div className="media-floating-controls">
        {byteLength !== null && (
          <span className="media-floating-meta">{formatByteSize(byteLength)}</span>
        )}
        {numPages > 0 && (
          <div className="pdf-pager">
            <button
              type="button"
              className="media-tool-btn"
              onClick={() => goToPage(pageNumber - 1)}
              disabled={pageNumber <= 1}
              title="Previous Page"
              aria-label="Previous Page"
            >
              <ArrowLeftIcon />
            </button>
            <input
              type="text"
              inputMode="numeric"
              className="pdf-page-input"
              value={pageInput}
              aria-label="Page Number"
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={commitPageInput}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitPageInput();
                } else if (e.key === "Escape") {
                  setPageInput(String(pageNumber));
                }
              }}
            />
            <span className="pdf-page-total">/ {numPages}</span>
            <button
              type="button"
              className="media-tool-btn"
              onClick={() => goToPage(pageNumber + 1)}
              disabled={pageNumber >= numPages}
              title="Next Page"
              aria-label="Next Page"
            >
              <ArrowRightIcon />
            </button>
          </div>
        )}

        <button
          type="button"
          className="media-tool-btn"
          onClick={handleZoomOut}
          disabled={zoomScale <= MIN_PDF_ZOOM}
          title="Zoom Out"
          aria-label="Zoom Out"
        >
          <ZoomOutIcon />
        </button>
        <button
          type="button"
          className={`media-tool-btn media-tool-text${zoomScale === 1 ? " is-active" : ""}`}
          onClick={handleResetZoom}
          title="Reset to 100%"
        >
          {Math.round(zoomScale * 100)}%
        </button>
        <button
          type="button"
          className="media-tool-btn"
          onClick={handleZoomIn}
          disabled={zoomScale >= MAX_PDF_ZOOM}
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
        ref={stageRef}
        className="media-stage pdf-stage"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPos({ x: e.clientX, y: e.clientY });
        }}
      >
        {loading && <div className="media-status">Loading PDF...</div>}
        {!loading && error && (
          <div className="media-status is-error">Failed to open PDF: {error}</div>
        )}
        {!loading && !error && pdfDoc && (
          <div className={`pdf-canvas-frame${rendering ? " is-rendering" : ""}`}>
            <canvas ref={canvasRef} className="pdf-canvas" />
          </div>
        )}
      </div>

      <ContextMenu
        menu={
          menuPos
            ? {
                x: menuPos.x,
                y: menuPos.y,
                label: "PDF options",
                items: menuEntries,
              }
            : null
        }
        onClose={() => setMenuPos(null)}
      />
    </div>
  );
}
