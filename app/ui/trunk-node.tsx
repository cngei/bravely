'use client';
// The junction where the two initial skills meet (TRUNK in lib/tree.ts). A small knot rather than
// a skill: nothing to open, nothing to connect. Shared by the read-only tree and the admin editor.
import { BaseEdge, Handle, Position, type Edge, type EdgeProps, type Node } from '@xyflow/react';
import { roundedPath, TRUNK, type Point } from '@/lib/tree';

const SIZE = 14;
const CENTRE = { top: '50%', bottom: 'auto' };

export function TrunkNode() {
  return (
    <>
      {/* Both anchors at the centre, so every line meets in the knot rather than at its rim. */}
      <Handle type="target" position={Position.Bottom} isConnectable={false} style={CENTRE} />
      <span className="trunk-knot" aria-hidden="true" />
      <Handle type="source" position={Position.Top} isConnectable={false} style={CENTRE} />
    </>
  );
}

const point = (at: Point): Node => ({
  id: TRUNK,
  type: 'trunk',
  position: { x: at.x - SIZE / 2, y: at.y - SIZE / 2 },
  data: {},
  draggable: false,
  selectable: false,
  connectable: false,
  focusable: false,
  style: { width: SIZE, height: SIZE },
});

/** The junction knot (TRUNK in lib/tree.ts), when there are initial skills. */
export const junctionNodes = (junction?: Point): Node[] => (junction ? [point(junction)] : []);

export type RouteEdgeType = Edge<{ points: Point[] }, 'route'>;

// A trunk line along the waypoints lib/tree.ts routed through the gaps between rows. The ends
// come from React Flow, so the arrow still lands on the node's real bottom edge where a node is
// shorter than NODE.h (the admin editor's are).
export function RouteEdge({
  data,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  style,
}: EdgeProps<RouteEdgeType>) {
  const points = data?.points ?? [];
  const path =
    points.length >= 2
      ? roundedPath([
          { x: sourceX, y: sourceY },
          ...points.slice(1, -1),
          { x: targetX, y: targetY },
        ])
      : `M${sourceX} ${sourceY} L${targetX} ${targetY}`;
  return <BaseEdge path={path} markerEnd={markerEnd} style={style} />;
}
