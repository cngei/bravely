import { describe, it, expect } from 'vitest';
import type { Skill } from '../lib/model';
import { crownRows, layout, NODE, ROW_MAX, TRUNK, type TreeNode } from '../lib/tree';

const form = {
  id: 'f1',
  skillId: 'x',
  color: 'blue' as const,
  title: 'Blu',
  fields: [{ id: 'text', label: 'Testo', type: 'text' as const, required: true }],
};
const skill = (
  id: string,
  scope: 'troop' | 'patrol',
  prerequisites: string[] = [],
  title = id,
): Skill => ({
  id,
  title,
  description: '',
  scope,
  prerequisites,
  forms: [form],
  public: true,
  revision: 1,
  documents: [],
});

// Drawn as it appears on screen — the trunk at the bottom, growing upwards:
//
//         d                  depth 3  (requires c)
//         c                  depth 2  (requires a and b)
//     a        b             depth 1  (b explicitly requires initial-1)
// initial-1 initial-2        depth 0
const graph = [
  skill('initial-1', 'troop'),
  skill('initial-2', 'troop'),
  skill('a', 'patrol'),
  skill('b', 'patrol', ['initial-1']),
  skill('c', 'patrol', ['a', 'b']),
  skill('d', 'patrol', ['c']),
];
const depthOf = (id: string) => layout(graph).nodes.find((n) => n.skill.id === id)?.depth;
const edge = (from: string, to: string) =>
  layout(graph).edges.find((e) => e.id === `${from}->${to}`);

describe('skill tree layout', () => {
  it('roots the troop skills and puts unblocked patrol skills one level below', () => {
    expect(depthOf('initial-1')).toBe(0);
    expect(depthOf('initial-2')).toBe(0);
    expect(depthOf('a')).toBe(1);
    // An explicit troop prerequisite must not push the skill deeper than its siblings.
    expect(depthOf('b')).toBe(1);
  });

  it('places a skill one level past its deepest prerequisite, transitively', () => {
    expect(depthOf('c')).toBe(2);
    expect(depthOf('d')).toBe(3);
  });

  it('draws explicit prerequisites as solid edges', () => {
    expect(edge('a', 'c')?.implicit).toBe(false);
    expect(edge('b', 'c')?.implicit).toBe(false);
    expect(edge('c', 'd')?.implicit).toBe(false);
    // b lists initial-1 explicitly, but the junction already draws that requirement.
    expect(edge('initial-1', 'b')).toBeUndefined();
  });

  it('joins both initial skills into one junction that feeds each entry-level skill', () => {
    expect(edge('initial-1', TRUNK)?.implicit).toBe(true);
    expect(edge('initial-2', TRUNK)?.implicit).toBe(true);
    expect(edge(TRUNK, 'a')?.implicit).toBe(true);
    expect(edge(TRUNK, 'b')?.implicit).toBe(true);
    // One line per entry skill, not one per initial skill.
    expect(edge('initial-1', 'a')).toBeUndefined();
    expect(edge('initial-2', 'b')).toBeUndefined();
    // c and d inherit it through a and b; drawing it again would only add noise.
    expect(edge(TRUNK, 'c')).toBeUndefined();
    expect(edge(TRUNK, 'd')).toBeUndefined();
  });

  it('centres the junction between the initial skills, just above them', () => {
    const tree = layout(graph);
    const at = (id: string) => tree.nodes.find((n) => n.skill.id === id)!;
    const one = at('initial-1'),
      two = at('initial-2');
    expect(tree.junction?.x).toBe((one.x + two.x + NODE.w) / 2);
    expect(tree.junction?.y).toBe(one.y - NODE.gapY / 2);
    expect(layout([skill('a', 'patrol')]).junction).toBeUndefined();
  });

  it('never emits an edge to or from a skill it did not place', () => {
    const { nodes, edges } = layout(graph);
    const ids = new Set([...nodes.map((n) => n.skill.id), TRUNK]);
    for (const e of edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
  });

  it('sizes the canvas from the widest layer and keeps every node inside it', () => {
    const tree = layout(graph);
    expect(tree.layers).toBe(4);
    // The widest layer here has two nodes.
    expect(tree.width).toBe(2 * NODE.w + NODE.gapX);
    expect(tree.height).toBe(4 * NODE.h + 3 * NODE.gapY);
    for (const node of tree.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x + NODE.w).toBeLessThanOrEqual(tree.width);
      expect(node.y + NODE.h).toBeLessThanOrEqual(tree.height);
    }
  });

  it('centres a layer that is narrower than the canvas', () => {
    const tree = layout(graph);
    const lonely = tree.nodes.find((n) => n.skill.id === 'd');
    expect(lonely?.x).toBe((tree.width - NODE.w) / 2);
  });

  it('puts the trunk on the bottom row and grows each level upwards', () => {
    const tree = layout(graph);
    const y = (id: string) => tree.nodes.find((n) => n.skill.id === id)!.y;
    const row = NODE.h + NODE.gapY;
    // Bottom row: its lower edge is the canvas floor.
    expect(y('initial-1')).toBe(3 * row);
    expect(y('initial-1') + NODE.h).toBe(tree.height);
    expect(y('initial-2')).toBe(y('initial-1'));
    expect(y('a')).toBe(2 * row);
    expect(y('c')).toBe(row);
    // The deepest skill is the crown, at the top.
    expect(y('d')).toBe(0);
  });

  it('runs every edge from the top of the prerequisite to the bottom of the dependant', () => {
    const tree = layout(graph);
    const at = (id: string) => tree.nodes.find((n) => n.skill.id === id)!;
    const point = (id: string) => (id === TRUNK ? tree.junction : undefined);
    const top = (id: string) => point(id) ?? { x: at(id).x + NODE.w / 2, y: at(id).y };
    const bottom = (id: string) => point(id) ?? { x: at(id).x + NODE.w / 2, y: at(id).y + NODE.h };
    for (const e of tree.edges) {
      const from = top(e.from);
      const to = bottom(e.to);
      expect(e.path.startsWith(`M${from.x} ${from.y} `)).toBe(true);
      expect(e.path.endsWith(`${to.x} ${to.y}`)).toBe(true);
      // So the arrowhead, which sits at the end, points up at the dependant.
      expect(to.y).toBeLessThan(from.y);
    }
  });

  it('survives an empty catalogue', () => {
    expect(layout([])).toEqual({
      nodes: [],
      edges: [],
      width: 0,
      height: 0,
      layers: 0,
      rows: 0,
    });
  });

  it('does not loop on a malformed cycle', () => {
    const cyclic = [skill('x', 'patrol', ['y']), skill('y', 'patrol', ['x'])];
    expect(() => layout(cyclic)).not.toThrow();
  });
});

// The production catalogue: two trunk skills and seven patrol skills with no prerequisites of
// their own. On one line they made a canvas about 1,470 px wide.
describe('crown layout of a wide level', () => {
  const flat = [
    skill('initial-1', 'troop'),
    skill('initial-2', 'troop'),
    ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => skill(id, 'patrol')),
  ];

  it('cuts a level into rows no wider than ROW_MAX, fuller in the middle', () => {
    expect(crownRows(7)).toEqual([2, 3, 2]);
    expect(crownRows(5)).toEqual([2, 3]);
    expect(crownRows(4)).toEqual([2, 2]);
    expect(crownRows(3)).toEqual([3]);
    expect(crownRows(0)).toEqual([]);
    for (let n = 1; n <= 30; n++) {
      const sizes = crownRows(n);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(n);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(ROW_MAX);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
  });

  it('stacks seven sibling skills in three rows above the trunk', () => {
    const tree = layout(flat);
    expect(tree.layers).toBe(2);
    expect(tree.rows).toBe(4);
    expect(tree.width).toBe(ROW_MAX * NODE.w + (ROW_MAX - 1) * NODE.gapX);
    const trunk = tree.nodes.filter((n) => n.depth === 0).map((n) => n.y);
    const crown = tree.nodes.filter((n) => n.depth === 1);
    // Every crown skill sits above the trunk, on one of three rows.
    expect(Math.min(...trunk)).toBeGreaterThan(Math.max(...crown.map((n) => n.y)));
    const perRow = new Map<number, number>();
    for (const n of crown) perRow.set(n.y, (perRow.get(n.y) ?? 0) + 1);
    expect([...perRow.entries()].sort((a, b) => b[0] - a[0]).map(([, count]) => count)).toEqual([
      2, 3, 2,
    ]);
  });

  it('keeps a deeper level above every row of the level below', () => {
    const tree = layout([...flat, skill('h', 'patrol', ['a'])]);
    const y = (id: string) => tree.nodes.find((n) => n.skill.id === id)!.y;
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) expect(y('h')).toBeLessThan(y(id));
    expect(y('h')).toBe(0);
  });
});

describe('trunk lines through a crown of several rows', () => {
  const flat = [
    skill('initial-1', 'troop'),
    skill('initial-2', 'troop'),
    ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => skill(id, 'patrol')),
  ];
  const tree = layout(flat);
  const trunkLines = tree.edges.filter((e) => e.from === TRUNK);
  // True when the segment from p to q runs through the inside of a node's box.
  const crosses = (p: { x: number; y: number }, q: { x: number; y: number }, n: TreeNode) => {
    const [x1, x2] = [Math.min(p.x, q.x), Math.max(p.x, q.x)];
    const [y1, y2] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
    return x1 < n.x + NODE.w && x2 > n.x && y1 < n.y + NODE.h && y2 > n.y;
  };

  it('gives every entry skill its own line from the junction', () => {
    expect(trunkLines.map((e) => e.to).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    for (const line of trunkLines) {
      const points = line.points!;
      expect(points[0]).toEqual(tree.junction);
      const target = tree.nodes.find((n) => n.skill.id === line.to)!;
      expect(points.at(-1)).toEqual({ x: target.x + NODE.w / 2, y: target.y + NODE.h });
    }
  });

  it('never runs a line through a skill box, its own target included', () => {
    for (const line of trunkLines) {
      const points = line.points!;
      for (let i = 1; i < points.length; i++)
        for (const node of tree.nodes)
          expect(crosses(points[i - 1], points[i], node), `${line.id} vs ${node.skill.id}`).toBe(
            false,
          );
    }
  });

  it('only turns at right angles', () => {
    for (const line of trunkLines) {
      const points = line.points!;
      for (let i = 1; i < points.length; i++)
        expect(points[i].x === points[i - 1].x || points[i].y === points[i - 1].y).toBe(true);
    }
  });
});

describe('optional troop proof in the tree', () => {
  const tree = layout([
    skill('initial-1', 'troop'),
    skill('initial-2', 'troop'),
    { ...skill('lancio', 'troop'), optional: true },
    skill('a', 'patrol'),
  ]);
  const at = (id: string) => tree.nodes.find((n) => n.skill.id === id)!;

  it('sits on its own row below the trunk', () => {
    expect(at('lancio').depth).toBe(-1);
    expect(at('lancio').y).toBeGreaterThan(at('initial-1').y);
    expect(at('lancio').y + NODE.h).toBe(tree.height);
  });

  it('has no lines and stays out of the trunk junction', () => {
    expect(tree.edges.some((e) => e.from === 'lancio' || e.to === 'lancio')).toBe(false);
    expect(tree.junction?.x).toBe((at('initial-1').x + at('initial-2').x + NODE.w) / 2);
  });
});
