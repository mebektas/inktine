import { useCallback, useEffect, useRef, useState } from "react";
import {
  createGraphSimulation,
  findNodeAtWorldPoint,
  stepGraphSimulation,
  type GraphSimulation,
  type SimNode,
} from "../core/graphSimulation";
import { useI18n } from "../i18n";
import { baseNameFromRelativePath } from "../lib/relativePath";
import { vaultFs } from "../lib/vaultFs";
import type { VaultGraphData, VaultInfo } from "../types/vault";
import type { OpenFileOptions } from "./FileTree";
import { CloseIcon, GraphIcon, ResetIcon, SearchIcon } from "./Icons";

export interface GraphViewPaneProps {
  vault: VaultInfo | null;
  mode: "global" | "local";
  centerPath: string | null;
  indexVersion: number;
  onOpenNote: (relativePath: string, options?: OpenFileOptions) => void;
  onCreateUnresolvedNote: (rawTarget: string) => void;
}

interface CameraState {
  x: number;
  y: number;
  scale: number;
}

interface ThemeColors {
  accent: string;
  textPrimary: string;
  textMuted: string;
  nodeFill: string;
  ghostFill: string;
  edgeStroke: string;
  border: string;
}

function readThemeColors(el: HTMLElement): ThemeColors {
  const cs = getComputedStyle(el);
  const accent = cs.getPropertyValue("--accent").trim() || "#3b82f6";
  const textPrimary = cs.getPropertyValue("--text-primary").trim() || "#e5e7eb";
  const textMuted = cs.getPropertyValue("--text-muted").trim() || "#8b949e";
  const border = cs.getPropertyValue("--border-strong").trim() || "#3c3c3c";
  return {
    accent,
    textPrimary,
    textMuted,
    nodeFill: textMuted,
    ghostFill: border,
    edgeStroke: border,
    border,
  };
}

export function GraphViewPane({
  vault,
  mode,
  centerPath,
  indexVersion,
  onOpenNote,
  onCreateUnresolvedNote,
}: GraphViewPaneProps) {
  const { t } = useI18n();
  const [filterInput, setFilterInput] = useState("");
  const [includeOrphans, setIncludeOrphans] = useState(true);
  const [localDepth, setLocalDepth] = useState<1 | 2 | 3>(1);
  const [stats, setStats] = useState({ nodes: 0, edges: 0 });
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<GraphSimulation | null>(null);
  const cameraRef = useRef<CameraState>({ x: 0, y: 0, scale: 1 });
  const hoveredIdRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({
    width: 600,
    height: 400,
  });

  const dragRef = useRef<{
    kind: "pan" | "node";
    pointerId: number;
    startClientX: number;
    startClientY: number;
    lastClientX: number;
    lastClientY: number;
    moved: boolean;
    node: SimNode | null;
  } | null>(null);

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const sim = simRef.current;
    if (!canvas || !sim) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const { width, height } = sizeRef.current;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.floor(width * dpr));
    const targetH = Math.max(1, Math.floor(height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const colors = readThemeColors(canvas);
    const cam = cameraRef.current;
    const hoveredId = hoveredIdRef.current;
    const hoveredNeighbors = hoveredId
      ? sim.neighborsById.get(hoveredId) ?? null
      : null;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.translate(width / 2 + cam.x, height / 2 + cam.y);
    ctx.scale(cam.scale, cam.scale);

    // Edges
    for (const edge of sim.edges) {
      const a = sim.nodes[edge.sourceIdx];
      const b = sim.nodes[edge.targetIdx];
      const isHighlighted =
        hoveredId !== null &&
        (edge.sourceId === hoveredId || edge.targetId === hoveredId);
      const isDimmed = hoveredId !== null && !isHighlighted;

      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = isHighlighted ? colors.accent : colors.edgeStroke;
      ctx.globalAlpha = isDimmed ? 0.14 : isHighlighted ? 0.85 : 0.45;
      ctx.lineWidth = (isHighlighted ? 1.6 : 1.0) / Math.sqrt(cam.scale);
      ctx.stroke();
    }

    // Nodes
    const showAllLabels = cam.scale >= 0.72 || sim.nodes.length <= 40;
    ctx.font = `11px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    for (const node of sim.nodes) {
      const isHovered = hoveredId === node.id;
      const isNeighbor = hoveredNeighbors?.has(node.id) ?? false;
      const isDimmed = hoveredId !== null && !isHovered && !isNeighbor;

      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);

      if (node.isCenter || isHovered) {
        ctx.fillStyle = colors.accent;
      } else if (!node.exists) {
        ctx.fillStyle = colors.ghostFill;
      } else if (isNeighbor) {
        ctx.fillStyle = colors.textPrimary;
      } else {
        ctx.fillStyle = colors.nodeFill;
      }

      ctx.globalAlpha = isDimmed ? 0.2 : node.exists ? 0.95 : 0.6;
      ctx.fill();

      if (!node.exists || isHovered || node.isCenter) {
        ctx.lineWidth = (isHovered || node.isCenter ? 1.8 : 1.1) / Math.sqrt(cam.scale);
        ctx.strokeStyle =
          isHovered || node.isCenter ? colors.textPrimary : colors.textMuted;
        ctx.stroke();
      }

      if (showAllLabels || isHovered || isNeighbor || node.isCenter) {
        ctx.globalAlpha = isDimmed ? 0.18 : isHovered || node.isCenter ? 1.0 : 0.8;
        ctx.fillStyle = isHovered || node.isCenter ? colors.textPrimary : colors.textMuted;
        ctx.fillText(node.label, node.x, node.y + node.radius + 4);
      }
    }

    ctx.restore();
  }, []);

  const scheduleTick = useCallback(() => {
    if (rafRef.current !== null) {
      return;
    }
    const tick = () => {
      rafRef.current = null;
      const sim = simRef.current;
      if (!sim) {
        return;
      }
      const active = stepGraphSimulation(sim);
      drawFrame();
      if (active) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [drawFrame]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      sizeRef.current = {
        width: Math.max(200, Math.floor(rect.width)),
        height: Math.max(200, Math.floor(rect.height)),
      };
      drawFrame();
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [drawFrame]);

  useEffect(() => {
    if (!vault) {
      simRef.current = null;
      setStats({ nodes: 0, edges: 0 });
      return;
    }
    let cancelled = false;
    const trimmed = filterInput.trim();
    const tagFilter = trimmed.startsWith("#") ? trimmed.slice(1) : null;
    const queryFilter = trimmed && !trimmed.startsWith("#") ? trimmed : null;

    const timer = setTimeout(() => {
      void vaultFs
        .getVaultGraph({
          centerPath: mode === "local" ? centerPath : null,
          depth: mode === "local" ? localDepth : 1,
          includeOrphans: mode === "local" ? true : includeOrphans,
          tagFilter,
          queryFilter,
        })
        .then((data: VaultGraphData) => {
          if (cancelled) {
            return;
          }
          const prevPositions = new Map<string, { x: number; y: number }>();
          if (simRef.current) {
            for (const n of simRef.current.nodes) {
              prevPositions.set(n.id, { x: n.x, y: n.y });
            }
          }
          simRef.current = createGraphSimulation(data, prevPositions);
          setStats({ nodes: data.nodes.length, edges: data.edges.length });
          scheduleTick();
        })
        .catch(() => {
          if (!cancelled) {
            simRef.current = createGraphSimulation({ nodes: [], edges: [] });
            setStats({ nodes: 0, edges: 0 });
            drawFrame();
          }
        });
    }, 80);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    centerPath,
    drawFrame,
    filterInput,
    includeOrphans,
    indexVersion,
    localDepth,
    mode,
    scheduleTick,
    vault,
  ]);

  const clientToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return { x: 0, y: 0 };
    }
    const rect = canvas.getBoundingClientRect();
    const { width, height } = sizeRef.current;
    const cam = cameraRef.current;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - width / 2 - cam.x) / cam.scale,
      y: (sy - height / 2 - cam.y) / cam.scale,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) {
      return;
    }
    const sim = simRef.current;
    if (!sim) {
      return;
    }
    const world = clientToWorld(e.clientX, e.clientY);
    const hit = findNodeAtWorldPoint(sim, world.x, world.y, 5 / cameraRef.current.scale);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (hit) {
      hit.pinned = true;
      dragRef.current = {
        kind: "node",
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        moved: false,
        node: hit,
      };
    } else {
      dragRef.current = {
        kind: "pan",
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        moved: false,
        node: null,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sim = simRef.current;
    if (!sim) {
      return;
    }
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const totalDist = Math.hypot(
        e.clientX - drag.startClientX,
        e.clientY - drag.startClientY,
      );
      if (totalDist > 4) {
        drag.moved = true;
      }
      if (drag.kind === "node" && drag.node) {
        const world = clientToWorld(e.clientX, e.clientY);
        drag.node.x = world.x;
        drag.node.y = world.y;
        sim.alpha = Math.max(sim.alpha, 0.28);
        scheduleTick();
      } else if (drag.kind === "pan") {
        cameraRef.current.x += e.clientX - drag.lastClientX;
        cameraRef.current.y += e.clientY - drag.lastClientY;
        drawFrame();
      }
      drag.lastClientX = e.clientX;
      drag.lastClientY = e.clientY;
      return;
    }

    const world = clientToWorld(e.clientX, e.clientY);
    const hit = findNodeAtWorldPoint(sim, world.x, world.y, 5 / cameraRef.current.scale);
    const nextHoverId = hit ? hit.id : null;
    if (nextHoverId !== hoveredIdRef.current) {
      hoveredIdRef.current = nextHoverId;
      setHoveredLabel(
        hit
          ? hit.exists
            ? hit.id
            : t("graph.unresolvedLink", { label: hit.label })
          : null,
      );
      drawFrame();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (drag.kind === "node" && drag.node) {
      const node = drag.node;
      node.pinned = false;
      if (!drag.moved) {
        if (node.exists) {
          onOpenNote(node.id, { openInNewTab: e.metaKey || e.ctrlKey });
        } else {
          onCreateUnresolvedNote(node.label);
        }
      } else if (simRef.current) {
        simRef.current.alpha = Math.max(simRef.current.alpha, 0.2);
        scheduleTick();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const { width, height } = sizeRef.current;
    const cam = cameraRef.current;
    const sx = e.clientX - rect.left - width / 2;
    const sy = e.clientY - rect.top - height / 2;

    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextScale = Math.min(4, Math.max(0.2, cam.scale * factor));
    const ratio = nextScale / cam.scale;
    cam.x = sx - (sx - cam.x) * ratio;
    cam.y = sy - (sy - cam.y) * ratio;
    cam.scale = nextScale;
    drawFrame();
  };

  const handleResetView = () => {
    cameraRef.current = { x: 0, y: 0, scale: 1 };
    if (simRef.current) {
      simRef.current.alpha = Math.max(simRef.current.alpha, 0.45);
      scheduleTick();
    } else {
      drawFrame();
    }
  };

  if (!vault) {
    return (
      <div className="pane-host">
        <div className="graph-empty">{t("graph.openVault")}</div>
      </div>
    );
  }

  const noteUnit =
    stats.nodes === 1 ? t("welcome.noteSingular") : t("welcome.notePlural");
  const linkUnit =
    stats.edges === 1 ? t("graph.linkSingular") : t("graph.linkPlural");

  return (
    <div className="pane-host graph-view" aria-label={t("graph.title")}>
      <div className="graph-toolbar">
        <div className="graph-title-group">
          <GraphIcon className="graph-title-icon" />
          <span className="graph-title">
            {mode === "local" && centerPath
              ? t("graph.localTitle", {
                  name: baseNameFromRelativePath(centerPath),
                })
              : t("graph.globalTitle")}
          </span>
          <span className="graph-stats">
            {stats.nodes} {noteUnit} · {stats.edges} {linkUnit}
          </span>
        </div>

        <div className="graph-controls">
          {mode === "global" ? (
            <>
              <div className="graph-filter-box">
                <SearchIcon className="graph-filter-icon" />
                <input
                  type="text"
                  className="graph-filter-input"
                  value={filterInput}
                  placeholder={t("graph.filterPlaceholder")}
                  aria-label={t("graph.filterPlaceholder")}
                  onChange={(e) => setFilterInput(e.target.value)}
                />
                {filterInput && (
                  <button
                    type="button"
                    className="icon-btn graph-filter-clear"
                    aria-label={t("common.close")}
                    onClick={() => setFilterInput("")}
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>

              <button
                type="button"
                className={`graph-toggle-btn${!includeOrphans ? " is-active" : ""}`}
                aria-pressed={!includeOrphans}
                title={t("graph.toggleOrphansHint")}
                onClick={() => setIncludeOrphans((prev) => !prev)}
              >
                {includeOrphans
                  ? t("graph.withOrphans")
                  : t("graph.linkedOnly")}
              </button>
            </>
          ) : (
            <div
              className="graph-depth-group"
              role="group"
              aria-label={t("graph.depth")}
            >
              <span className="graph-depth-label">{t("graph.depth")}</span>
              {([1, 2, 3] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`graph-toggle-btn graph-depth-btn${localDepth === d ? " is-active" : ""}`}
                  aria-pressed={localDepth === d}
                  onClick={() => setLocalDepth(d)}
                >
                  {d}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className="icon-btn"
            title={t("graph.resetView")}
            aria-label={t("graph.resetView")}
            onClick={handleResetView}
          >
            <ResetIcon />
          </button>
        </div>
      </div>

      <div ref={containerRef} className="graph-canvas-wrap">
        <canvas
          ref={canvasRef}
          className={`graph-canvas${hoveredLabel ? " is-hovering-node" : ""}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (hoveredIdRef.current !== null) {
              hoveredIdRef.current = null;
              setHoveredLabel(null);
              drawFrame();
            }
          }}
          onWheel={handleWheel}
        />

        {stats.nodes === 0 && (
          <div className="graph-empty-overlay">
            <span>{t("graph.empty")}</span>
            {mode === "global" && !includeOrphans && !filterInput.trim() && (
              <button
                type="button"
                className="btn"
                onClick={() => setIncludeOrphans(true)}
              >
                {t("graph.showOrphansBtn")}
              </button>
            )}
          </div>
        )}

        {hoveredLabel && (
          <div className="graph-hover-pill" aria-live="polite">
            {hoveredLabel}
          </div>
        )}
      </div>
    </div>
  );
}
