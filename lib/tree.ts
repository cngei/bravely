// Pure layout for the skill DAG: turns a skill list into positioned nodes and edge paths.
// No React and no IO, so tests/tree.test.ts can pin the geometry and the edge rules.
import type { Skill } from './model';

// Sized for a circular emblem above a rounded card holding the title and description.
// Keep in step with .skill-node in app/globals.css: layout() derives every coordinate from
// these, and every node must be the same height or the grid would overlap.
export const NODE = { w: 184, h: 142, gapX: 30, gapY: 76 };
/**
 * The point where the two initial skills join. They unlock together, so the implicit requirement
 * is drawn once, from this junction to each entry skill, instead of once per initial skill. Not
 * a skill: an underscore can never appear in a skill id (slugs of [a-z0-9-]).
 */
export const TRUNK = '_trunk';

/** Widest a row may get. A level with more skills is stacked into several rows. */
export const ROW_MAX = 3;

/**
 * Row sizes for a level of n skills, bottom row first: as few rows as ROW_MAX allows, as even as
 * possible, with the fuller rows in the middle so the level reads as a rounded crown rather than
 * a wall. 7 becomes 2-3-2, 4 becomes 2-2, 5 becomes 2-3.
 */
export function crownRows(n: number): number[] {
  if (n <= 0) return [];
  const count = Math.ceil(n / ROW_MAX),
    base = Math.floor(n / count),
    extra = n % count;
  const sizes = Array.from({ length: count }, () => base);
  // Hand the leftover skills to the middle rows first, then outwards, upper side first.
  const order = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => Math.abs(a - (count - 1) / 2) - Math.abs(b - (count - 1) / 2) || b - a,
  );
  for (const i of order.slice(0, extra)) sizes[i] += 1;
  return sizes;
}

export interface TreeNode {
  skill: Skill;
  depth: number;
  x: number;
  y: number;
}
export interface Point {
  x: number;
  y: number;
}

/**
 * An SVG path through `points` with rounded corners, like a smoothstep edge. Shared with the
 * React Flow edge that draws routed lines, so the browser draws exactly what the tests check.
 */
export function roundedPath(points: Point[], radius = 10): string {
  if (!points.length) return '';
  const [first, ...rest] = points;
  let d = `M${first.x} ${first.y}`;
  for (let i = 0; i < rest.length; i++) {
    const at = rest[i],
      before = i === 0 ? first : rest[i - 1],
      after = rest[i + 1];
    if (!after) {
      d += ` L${at.x} ${at.y}`;
      break;
    }
    const inLength = Math.hypot(at.x - before.x, at.y - before.y),
      outLength = Math.hypot(after.x - at.x, after.y - at.y),
      r = Math.min(radius, inLength / 2, outLength / 2);
    const enter = {
      x: at.x - ((at.x - before.x) / inLength) * r,
      y: at.y - ((at.y - before.y) / inLength) * r,
    };
    const leave = {
      x: at.x + ((after.x - at.x) / outLength) * r,
      y: at.y + ((after.y - at.y) / outLength) * r,
    };
    d += ` L${enter.x} ${enter.y} Q${at.x} ${at.y} ${leave.x} ${leave.y}`;
  }
  return d;
}

export interface TreeEdge {
  id: string;
  from: string;
  to: string;
  implicit: boolean;
  path: string;
  /** Waypoints of a routed line (the trunk lines), start and end included. */
  points?: Point[];
}
export interface Tree {
  nodes: TreeNode[];
  edges: TreeEdge[];
  width: number;
  height: number;
  layers: number;
  /** Visual rows: a level wider than ROW_MAX takes several. */
  rows: number;
  /** Centre of the TRUNK junction, above the initial skills; absent without them. */
  junction?: { x: number; y: number };
}

export function layout(skills: Skill[]): Tree {
  if (!skills.length) return { nodes: [], edges: [], width: 0, height: 0, layers: 0, rows: 0 };

  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  const depths = new Map<string, number>();

  // Troop skills are the roots — the trunk. A patrol skill sits one level past its deepest
  // prerequisite, so one with no explicit prerequisites still lands on level 1, right after the
  // two initials. Depth counts from the trunk; which way it grows on screen is decided below.
  const depthOf = (id: string): number => {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;
    const skill = byId.get(id);
    if (!skill) return 0;
    // validateGraph() already forbids cycles; this only stops a malformed graph looping forever.
    depths.set(id, 0);
    const depth =
      skill.scope === 'troop' ? 0 : 1 + Math.max(0, ...skill.prerequisites.map(depthOf));
    depths.set(id, depth);
    return depth;
  };

  // Optional troop proofs (the launch) stand apart: no prerequisites, never one, so they belong to
  // no level. They get their own row under the trunk, at depth -1, and no lines at all.
  const optional = skills
    .filter((skill) => skill.optional)
    .sort((a, b) => a.title.localeCompare(b.title, 'it'));
  const byDepth = new Map<number, Skill[]>();
  for (const skill of skills.filter((skill) => !skill.optional)) {
    const depth = depthOf(skill.id);
    byDepth.set(depth, [...(byDepth.get(depth) ?? []), skill]);
  }
  const layers = Array.from({ length: Math.max(0, ...byDepth.keys()) + 1 }, (_, depth) =>
    (byDepth.get(depth) ?? []).sort((a, b) => a.title.localeCompare(b.title, 'it')),
  );

  // Each level is cut into crown-shaped rows; the rows of all levels stack from the bottom, with
  // the optional proofs below everything.
  const rows: { depth: number; skills: Skill[] }[] = [];
  let taken = 0;
  for (const size of crownRows(optional.length)) {
    rows.push({ depth: -1, skills: optional.slice(taken, taken + size) });
    taken += size;
  }
  layers.forEach((layer, depth) => {
    let next = 0;
    for (const size of crownRows(layer.length)) {
      rows.push({ depth, skills: layer.slice(next, next + size) });
      next += size;
    }
  });

  const widest = Math.max(1, ...rows.map((row) => row.skills.length));
  const width = widest * NODE.w + (widest - 1) * NODE.gapX;
  const height = rows.length * NODE.h + (rows.length - 1) * NODE.gapY;

  // The tree grows upwards: the trunk (depth 0) sits on the bottom row and every later skill
  // above its prerequisites. Only the projection is flipped — depths, ordering and edges are the
  // same graph — which is why the scenery, already anchored to the bottom, meets the trunk.
  const nodes: TreeNode[] = [];
  rows.forEach((row, index) => {
    const rowWidth = row.skills.length * NODE.w + (row.skills.length - 1) * NODE.gapX;
    const offset = (width - rowWidth) / 2;
    row.skills.forEach((skill, column) => {
      nodes.push({
        skill,
        depth: row.depth,
        x: offset + column * (NODE.w + NODE.gapX),
        y: (rows.length - 1 - index) * (NODE.h + NODE.gapY),
      });
    });
  });

  const placed = new Map(nodes.map((node) => [node.skill.id, node]));
  // The trunk is the two initial skills only; an optional proof hangs below, unconnected.
  const trunk = nodes.filter((node) => node.skill.scope === 'troop' && !node.skill.optional);
  const junction = trunk.length
    ? {
        x: trunk.reduce((sum, node) => sum + node.x + NODE.w / 2, 0) / trunk.length,
        y: Math.min(...trunk.map((node) => node.y)) - NODE.gapY / 2,
      }
    : undefined;
  // Where an edge leaves (top centre) and arrives (bottom centre); the junction is a point.
  const top = (id: string) => {
    if (id === TRUNK) return junction;
    const node = placed.get(id);
    return node && { x: node.x + NODE.w / 2, y: node.y };
  };
  const bottom = (id: string) => {
    if (id === TRUNK) return junction;
    const node = placed.get(id);
    return node && { x: node.x + NODE.w / 2, y: node.y + NODE.h };
  };

  const edges: TreeEdge[] = [];
  const connect = (from: string, to: string, implicit: boolean) => {
    const a = top(from);
    const b = bottom(to);
    if (!a || !b) return;
    // Out of the prerequisite's top edge, into the dependant's bottom edge.
    const mid = (a.y + b.y) / 2;
    edges.push({
      id: `${from}->${to}`,
      from,
      to,
      implicit,
      path: `M${a.x} ${a.y} C${a.x} ${mid}, ${b.x} ${mid}, ${b.x} ${b.y}`,
    });
  };

  // A trunk line to an entry skill on an upper crown row must cross the rows below it. It runs
  // only through the free space: horizontally along the gap under a row, vertically through the
  // space between two of its skills (or beside the row), then up into the target's bottom edge.
  // Rows of a crown are staggered, so a gap in one row lines up with free space in the next.
  const rowTop = (index: number) => (rows.length - 1 - index) * (NODE.h + NODE.gapY);
  const crossings = (index: number) => {
    const xs = rows[index].skills.map((skill) => placed.get(skill.id)!.x);
    return [
      xs[0] - NODE.gapX / 2,
      ...xs.slice(1).map((x) => x - NODE.gapX / 2),
      xs[xs.length - 1] + NODE.w + NODE.gapX / 2,
    ];
  };
  const rowOf = new Map(
    rows.flatMap((row, index) => row.skills.map((skill) => [skill.id, index] as const)),
  );
  const route = (target: TreeNode): Point[] => {
    let at = { ...junction! };
    const points: Point[] = [at];
    const end = { x: target.x + NODE.w / 2, y: target.y + NODE.h };
    const entryRow = rowOf.get(target.skill.id)!;
    const firstEntryRow = rows.findIndex((row) => row.depth === 1);
    for (let index = firstEntryRow; index < entryRow; index++) {
      // The gap with the shortest way from here to the target's column: no detour sideways.
      const cost = (x: number) => Math.abs(x - at.x) + Math.abs(x - end.x);
      // On a tie, the gap nearer the target: mirror-image skills then get mirror-image lines.
      const better = (x: number, best: number) =>
        cost(x) < cost(best) ||
        (cost(x) === cost(best) && Math.abs(x - end.x) < Math.abs(best - end.x));
      const gap = crossings(index).reduce((best, x) => (better(x, best) ? x : best));
      points.push({ x: gap, y: at.y });
      at = { x: gap, y: rowTop(index) - NODE.gapY / 2 };
      points.push(at);
    }
    points.push({ x: end.x, y: at.y }, end);
    // Drop repeated points and the middle of straight runs, so corners are real corners.
    return points.filter((point, i, all) => {
      const before = all[i - 1],
        after = all[i + 1];
      if (before && before.x === point.x && before.y === point.y) return false;
      if (!before || !after) return true;
      return !(
        (before.x === point.x && point.x === after.x) ||
        (before.y === point.y && point.y === after.y)
      );
    });
  };

  // lib/domain.ts makes every patrol skill depend on both initial skills, whether or not it says
  // so. Both join at the junction, which then feeds every entry-level skill with its own arrow;
  // anything deeper inherits the requirement through its own prerequisites. An initial skill
  // listed as an explicit prerequisite is not drawn again: the trunk line already says it.
  if (junction) {
    for (const node of trunk) connect(node.skill.id, TRUNK, true);
    for (const node of nodes)
      if (node.skill.scope === 'patrol' && node.depth === 1) {
        const points = route(node);
        edges.push({
          id: `${TRUNK}->${node.skill.id}`,
          from: TRUNK,
          to: node.skill.id,
          implicit: true,
          path: roundedPath(points),
          points,
        });
      }
  }
  const troopIds = new Set(trunk.map((node) => node.skill.id));
  for (const skill of skills)
    for (const prerequisite of skill.prerequisites)
      if (!troopIds.has(prerequisite)) connect(prerequisite, skill.id, false);

  return {
    nodes,
    edges,
    width,
    height,
    layers: layers.length,
    rows: rows.length,
    ...(junction ? { junction } : {}),
  };
}
