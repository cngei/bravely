'use client';
// Read-only React Flow view of the skill DAG. The geometry still comes from lib/tree.ts —
// React Flow only pans, zooms and draws the edges, so layout() and its tests stay untouched.
// Handles are rendered but invisible: step 3 of the plan makes them connectable for the
// admin editor, and edges need them to anchor even in read-only mode.
import { useEffect, useMemo, useState } from 'react';
import {
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { ActivityState, SkillForm } from '@/lib/model';
import { ARROW } from './graph-style';
import { STATUS_LABELS } from './labels';
import { TreeScenery } from './tree-scenery';
import { SkillSheet, type SheetSkill } from './skill-sheet';
import { junctionNodes, RouteEdge, TrunkNode } from './trunk-node';
import { TRUNK } from '@/lib/tree';

// Only what a node renders plus what its sheet needs to submit. The full Skill would drag in
// nothing useful, and the full Evidence would ship history[] and other patrols' answers.
export interface GraphNode {
  id: string;
  title: string;
  /** Already truncated by the server: Skill.description allows up to 10000 characters. */
  description: string;
  scope: 'troop' | 'patrol';
  /** An optional troop proof, like the launch: labelled, unconnected. */
  optional?: boolean;
  status?: string;
  /** The form colour the patrol actually chose, once there is evidence. */
  color?: 'blue' | 'amber';
  /** Titles, not ids: the sheet shows them to a human. */
  missing: string[];
  /** The real forms, field ids included: the sheet submits from them. */
  forms: SkillForm[];
  /** Which troop or patrol the proof is filed against; absent when there is no patrol context. */
  targetId?: string;
  /** Decided on the server: an explorer may not submit troop-scoped proofs. */
  canSubmit: boolean;
  hasEvidence: boolean;
  activities?: ActivityState[];
  /** Only for rejected evidence — the reason the patrol has to act on. */
  reason?: string;
  /** Only for pending evidence. */
  waitingSeconds?: number;
  documents: { id: string; name: string; activity?: number }[];
  /** Public skill: once approved and published, other patrols can read the proof. */
  shareable?: boolean;
  x: number;
  y: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  implicit: boolean;
  /** Waypoints of a routed trunk line, from lib/tree.ts. */
  points?: { x: number; y: number }[];
}

type SkillData = {
  title: string;
  description: string;
  scope: 'troop' | 'patrol';
  optional?: boolean;
  status?: string;
  color?: 'blue' | 'amber';
};

// Stand-in for a real emblem: Skill has no icon field yet, so derive initials from the title.
// Swapping this for an <svg> is a one-line change once the model carries one.
const initials = (title: string) =>
  title
    .split(/\s+/)
    .filter((word) => word.length > 2)
    .slice(0, 2)
    .map((word) => word[0]?.toLocaleUpperCase('it'))
    .join('') || title.slice(0, 2).toLocaleUpperCase('it');

function Pip({ status, color }: { status?: string; color?: 'blue' | 'amber' }) {
  if (status === 'locked')
    return (
      <span className="skill-pip" data-pip="locked">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M5 7V5.5a3 3 0 0 1 6 0V7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <rect x="3.6" y="7" width="8.8" height="6.2" rx="1.6" fill="currentColor" />
        </svg>
      </span>
    );
  if (status === 'completed')
    return (
      <span className="skill-pip" data-pip="completed">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M4 8.4 L6.7 11 L12 5.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  // In progress: the pip takes the colour of the chosen path, or stays neutral if the
  // patrol has not picked one yet.
  return <span className="skill-pip" data-pip={color ?? 'none'} />;
}

function SkillNode({ data }: NodeProps<Node<SkillData>>) {
  const label = data.status
    ? (STATUS_LABELS[data.status] ?? data.status)
    : data.optional
      ? 'Facoltativa'
      : data.scope === 'troop'
        ? 'Reparto'
        : 'Pattuglia';
  return (
    <>
      <Handle type="target" position={Position.Bottom} className="tree-handle" />
      <div
        className="skill-node"
        data-status={data.status}
        title={`${data.title} — ${label}`}
        aria-label={`${data.title}, ${label}`}
      >
        <span className="skill-emblem" data-status={data.status} data-color={data.color}>
          <span className="skill-glyph">{initials(data.title)}</span>
          <Pip status={data.status} color={data.color} />
        </span>
        <span className="skill-card">
          <span className="skill-name">{data.title}</span>
          {data.description && <span className="skill-desc">{data.description}</span>}
        </span>
      </div>
      <Handle type="source" position={Position.Top} className="tree-handle" />
    </>
  );
}

// Defined once, outside the component: React Flow warns on an unstable nodeTypes reference.
const nodeTypes = { skill: SkillNode, trunk: TrunkNode };
const edgeTypes = { route: RouteEdge };

export function SkillGraph({
  nodes,
  edges,
  junction,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Where the initial skills join; see TRUNK in lib/tree.ts. */
  junction?: { x: number; y: number };
}) {
  const [openId, setOpenId] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const open = nodes.find((node) => node.id === openId);

  // The sheet closes on a successful submission, so the confirmation lands on the tree instead —
  // transient, like the editor's, since there is no form left to anchor it to.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  const sheet: SheetSkill | null = open
    ? {
        id: open.id,
        title: open.title,
        description: open.description,
        glyph: initials(open.title),
        status: open.status,
        color: open.color,
        missing: open.missing,
        forms: open.forms,
        targetId: open.targetId,
        canSubmit: open.canSubmit,
        hasEvidence: open.hasEvidence,
        activities: open.activities,
        reason: open.reason,
        waitingSeconds: open.waitingSeconds,
        documents: open.documents,
        shareable: open.shareable,
      }
    : null;

  const flowNodes = useMemo<Node[]>(
    () => [
      ...nodes.map((node) => ({
        id: node.id,
        type: 'skill',
        position: { x: node.x, y: node.y },
        data: {
          title: node.title,
          description: node.description,
          scope: node.scope,
          optional: node.optional,
          status: node.status,
          color: node.color,
        },
      })),
      ...junctionNodes(junction),
    ],
    [nodes, junction],
  );

  const flowEdges = useMemo<Edge[]>(
    () =>
      edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        // Lines into the trunk knot are short curves; lines out of it follow the route lib/tree.ts
        // found through the gaps between rows, so none passes behind a skill.
        type: edge.points ? 'route' : edge.implicit ? 'default' : 'smoothstep',
        ...(edge.points ? { data: { points: edge.points } } : {}),
        // Dashed means the implicit initial-skill requirement from lib/domain.ts:62-63. The head
        // is the same on both: an implicit prerequisite points in the same direction as a
        // declared one, and the dashes already say which kind it is.
        style: edge.implicit ? { strokeDasharray: '5 5' } : undefined,
        // No head on the short lines into the knot: they join it, nothing depends on it.
        markerEnd: edge.target === TRUNK ? undefined : ARROW,
      })),
    [edges],
  );

  return (
    <div className="tree-flow">
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        // MIT-licensed: hiding the corner link is allowed (reactflow.dev/learn/troubleshooting/remove-attribution).
        proOptions={{ hideAttribution: true }}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        onNodeClick={(_event, node) => node.id !== TRUNK && setOpenId(node.id)}
        minZoom={0.3}
        maxZoom={1.5}
      >
        {/* Replaces <Background>: the scenery is the backdrop, dots on top read as clutter. */}
        <TreeScenery />
        <Controls showInteractive={false} />
      </ReactFlow>
      <SkillSheet
        skill={sheet}
        onClose={() => setOpenId(undefined)}
        onSubmitted={(title) => setNotice(`«${title}» inviata: ora è in attesa di verifica.`)}
      />
      {/* Always mounted and never display:none, so screen readers announce the text when it
          appears; when empty it is merely invisible. */}
      <p className="tree-notice" role="status">
        {notice}
      </p>
    </div>
  );
}
