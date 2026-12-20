import type { VaultGraphData } from "../types/vault";

export interface SimNode {
  id: string;
  label: string;
  exists: boolean;
  degree: number;
  tags: string[];
  isCenter: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  pinned: boolean;
}

export interface SimEdge {
  sourceIdx: number;
  targetIdx: number;
  sourceId: string;
  targetId: string;
}

export interface GraphSimulation {
  nodes: SimNode[];
  edges: SimEdge[];
  neighborsById: Map<string, Set<string>>;
  alpha: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export function computeNodeRadius(degree: number, isCenter: boolean): number {
  const base = isCenter ? 9.5 : 5.2;
  return Math.min(14, base + Math.sqrt(Math.max(0, degree)) * 1.45);
}

export function createGraphSimulation(
  data: VaultGraphData,
  previousPositions?: ReadonlyMap<string, { x: number; y: number }>,
): GraphSimulation {
  const indexById = new Map<string, number>();
  const nodes: SimNode[] = data.nodes.map((node, idx) => {
    indexById.set(node.id, idx);
    const prev = previousPositions?.get(node.id);
    const angle = idx * GOLDEN_ANGLE;
    const dist = node.isCenter ? 0 : 28 * Math.sqrt(idx + 1);
    return {
      id: node.id,
      label: node.label,
      exists: node.exists,
      degree: node.degree,
      tags: node.tags,
      isCenter: node.isCenter,
      x: prev ? prev.x : Math.cos(angle) * dist,
      y: prev ? prev.y : Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      radius: computeNodeRadius(node.degree, node.isCenter),
      pinned: false,
    };
  });

  const edges: SimEdge[] = [];
  const neighborsById = new Map<string, Set<string>>();
  for (const node of nodes) {
    neighborsById.set(node.id, new Set());
  }

  for (const edge of data.edges) {
    const sourceIdx = indexById.get(edge.source);
    const targetIdx = indexById.get(edge.target);
    if (sourceIdx === undefined || targetIdx === undefined) {
      continue;
    }
    edges.push({
      sourceIdx,
      targetIdx,
      sourceId: edge.source,
      targetId: edge.target,
    });
    neighborsById.get(edge.source)?.add(edge.target);
    neighborsById.get(edge.target)?.add(edge.source);
  }

  return {
    nodes,
    edges,
    neighborsById,
    alpha: nodes.length > 0 ? 1.0 : 0,
  };
}

/**
 * Advances one force-directed physics tick (repulsion, edge springs, center gravity).
 * Returns `true` while motion is still active, or `false` once cooled to rest.
 */
export function stepGraphSimulation(sim: GraphSimulation): boolean {
  const n = sim.nodes.length;
  if (n === 0 || sim.alpha < 0.004) {
    sim.alpha = 0;
    return false;
  }

  const alpha = sim.alpha;
  const repulsionStrength = n > 250 ? 900 : 1450;
  const maxRepulsionDistSq = 340 * 340;
  const springRestLen = 84;
  const springK = 0.065;
  const gravity = 0.018;
  const damping = 0.82;
  const maxSpeed = 24;

  // Pairwise repulsion (bounded cutoff keeps large graphs interactive).
  for (let i = 0; i < n; i += 1) {
    const a = sim.nodes[i];
    for (let j = i + 1; j < n; j += 1) {
      const b = sim.nodes[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let distSq = dx * dx + dy * dy;
      if (distSq > maxRepulsionDistSq) {
        continue;
      }
      if (distSq < 1) {
        dx = 0.5;
        dy = 0.5;
        distSq = 0.5;
      }
      const dist = Math.sqrt(distSq);
      const force = (repulsionStrength * alpha) / distSq;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (!a.pinned) {
        a.vx -= fx;
        a.vy -= fy;
      }
      if (!b.pinned) {
        b.vx += fx;
        b.vy += fy;
      }
    }
  }

  // Spring attraction along links.
  for (const edge of sim.edges) {
    const a = sim.nodes[edge.sourceIdx];
    const b = sim.nodes[edge.targetIdx];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 0.001;
    const delta = dist - springRestLen;
    const force = delta * springK * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    if (!a.pinned) {
      a.vx += fx;
      a.vy += fy;
    }
    if (!b.pinned) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  // Gentle pull toward origin and integrate velocity.
  for (const node of sim.nodes) {
    if (node.pinned) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }
    const pull = node.isCenter ? gravity * 3.5 : gravity;
    node.vx -= node.x * pull * alpha;
    node.vy -= node.y * pull * alpha;

    node.vx *= damping;
    node.vy *= damping;

    const speed = Math.hypot(node.vx, node.vy);
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      node.vx *= scale;
      node.vy *= scale;
    }
    node.x += node.vx;
    node.y += node.vy;
  }

  sim.alpha *= 0.985;
  return sim.alpha >= 0.004;
}

export function findNodeAtWorldPoint(
  sim: GraphSimulation,
  worldX: number,
  worldY: number,
  hitPadding = 4,
): SimNode | null {
  for (let i = sim.nodes.length - 1; i >= 0; i -= 1) {
    const node = sim.nodes[i];
    const r = node.radius + hitPadding;
    const dx = worldX - node.x;
    const dy = worldY - node.y;
    if (dx * dx + dy * dy <= r * r) {
      return node;
    }
  }
  return null;
}
