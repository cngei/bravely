'use client';
// Admin editor for the skill DAG. Deliberately not optimistic: every gesture round-trips to
// the server and refresh() re-renders from the stored state, so what you see is always what
// validateGraph() accepted. Dragging an edge that would create a cycle simply snaps back with
// the server's own message.
//
// Each gesture saves immediately rather than batching. There is no command that writes several
// skills at once, so a batch would apply skill by skill and could half-fail, leaving the
// catalogue in a state the admin never asked for. The cost is a bumped `revision` per edit,
// which is only bookkeeping.
import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import {
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  addPrerequisiteAction,
  createSkillAction,
  deleteSkillAction,
  removePrerequisiteAction,
  saveSkillMetaAction,
  type ActionResult,
} from '@/app/actions';
import { ARROW } from './graph-style';
import { junctionNodes, RouteEdge, TrunkNode } from './trunk-node';
import { TRUNK } from '@/lib/tree';

export interface EditorSkill {
  id: string;
  title: string;
  description: string;
  scope: 'troop' | 'patrol';
  prerequisites: string[];
  public: boolean;
  revision: number;
  optional?: boolean;
  x: number;
  y: number;
}

export interface EditorEdge {
  id: string;
  source: string;
  target: string;
  implicit: boolean;
  /** Waypoints of a routed trunk line, from lib/tree.ts. */
  points?: { x: number; y: number }[];
}

type EditorData = {
  title: string;
  id: string;
  scope: 'troop' | 'patrol';
  isPublic: boolean;
  optional?: boolean;
};

function EditorNode({ data, selected }: NodeProps<Node<EditorData>>) {
  return (
    <>
      {/* Troop skills may not have prerequisites, so they expose no target handle. */}
      {data.scope === 'patrol' && <Handle type="target" position={Position.Bottom} />}
      <div className="editor-node" data-scope={data.scope} data-selected={selected || undefined}>
        <span className="editor-node-title">{data.title}</span>
        <span className="editor-node-id">{data.id}</span>
        <span className="editor-node-tags">
          {data.optional
            ? 'facoltativa · reparto'
            : data.scope === 'troop'
              ? 'reparto'
              : 'pattuglia'}
          {data.isPublic ? ' · allegati pubblici' : ''}
        </span>
      </div>
      {/* Nothing may build on an optional proof, so it offers no source handle either. */}
      {!data.optional && <Handle type="source" position={Position.Top} />}
    </>
  );
}

const nodeTypes = { editorSkill: EditorNode, trunk: TrunkNode };
const edgeTypes = { route: RouteEdge };

export function SkillEditor({
  skills,
  edges,
  initialSelectedId,
  junction,
}: {
  skills: EditorSkill[];
  edges: EditorEdge[];
  /** Where the initial skills join; see TRUNK in lib/tree.ts. */
  junction?: { x: number; y: number };
  /** From ?skill=, e.g. on the way back from editing that skill's forms. */
  initialSelectedId?: string;
}) {
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const selected = skills.find((skill) => skill.id === selectedId);

  // Canvas gestures have no form to anchor a message to, so the confirmation is transient.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function apply(action: () => Promise<ActionResult>, done = 'Salvato.') {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await action();
      if (result.error) setError(result.error);
      else setNotice(done);
    } catch {
      setError('Operazione non riuscita.');
    } finally {
      setBusy(false);
    }
  }

  const flowNodes = useMemo<Node[]>(
    () => [
      ...skills.map((skill) => ({
        id: skill.id,
        type: 'editorSkill',
        position: { x: skill.x, y: skill.y },
        data: {
          title: skill.title,
          id: skill.id,
          scope: skill.scope,
          isPublic: skill.public,
          optional: skill.optional,
        },
      })),
      ...junctionNodes(junction),
    ],
    [skills, junction],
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
        // Implicit edges are not stored anywhere, so they must not be deletable.
        deletable: !edge.implicit,
        style: edge.implicit ? { strokeDasharray: '5 5' } : undefined,
        // The head matters most here: this is where prerequisites are drawn by dragging, and
        // dragging the wrong way round builds the DAG backwards.
        // No head on the short lines into the knot: they join it, nothing depends on it.
        markerEnd: edge.target === TRUNK ? undefined : ARROW,
      })),
    [edges],
  );

  // Advisory only — execute() is the authority. This just avoids obviously doomed gestures.
  const isValidConnection = (connection: Connection | Edge) => {
    if (!connection.source || !connection.target) return false;
    if (connection.source === connection.target) return false;
    if (connection.source === TRUNK || connection.target === TRUNK) return false;
    if (skills.find((skill) => skill.id === connection.source)?.optional) return false;
    return skills.find((skill) => skill.id === connection.target)?.scope === 'patrol';
  };

  return (
    <div className="editor">
      <div>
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
            // Removal lives in the panel, not on the canvas: a controlled flow would need
            // onEdgesChange to apply a key-press deletion, and Backspace does not exist on a
            // phone. The canvas navigates and connects; the panel edits.
            deleteKeyCode={null}
            edgesFocusable={false}
            isValidConnection={isValidConnection}
            onConnect={(connection) => {
              if (!connection.source || !connection.target) return;
              // Edge direction is prerequisite → dependant, so the target is what we edit.
              void apply(() => addPrerequisiteAction(connection.target, connection.source));
            }}
            onNodeClick={(_event, node) => node.id !== TRUNK && setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(undefined)}
            minZoom={0.3}
            maxZoom={1.5}
          >
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <p className="muted">
          Trascina da un pallino superiore a quello inferiore di un’altra skill per aggiungere un
          prerequisito, oppure usa il pannello. I prerequisiti si rimuovono dal pannello. La linea
          tratteggiata che sale dal nodo delle due skill iniziali è il loro requisito implicito,
          valido per tutte le skill di pattuglia: non si modifica.
        </p>
        {busy && <p className="muted">Salvataggio…</p>}
        {notice && !busy && (
          <p className="ok" role="status">
            {notice}
          </p>
        )}
        {error && <p className="error">{error}</p>}
      </div>

      <aside className="editor-panel">
        {selected ? (
          <>
            <h3>{selected.title}</h3>
            <p className="muted">
              <code>{selected.id}</code> · revisione {selected.revision} ·{' '}
              {selected.optional
                ? 'prova facoltativa di reparto'
                : selected.scope === 'troop'
                  ? 'skill iniziale di reparto'
                  : 'skill di pattuglia'}
            </p>

            {/* Stays an <a> because it navigates: middle-click and open-in-new-tab keep working.
                Styled as a button, ghost so it does not compete with Salva. */}
            <a
              className="button-link"
              data-variant="ghost"
              href={`/admin/${encodeURIComponent(selected.id)}`}
            >
              Modifica i form →
            </a>

            <Prerequisites
              skill={selected}
              skills={skills}
              busy={busy}
              onAdd={(id) => apply(() => addPrerequisiteAction(selected.id, id))}
              onRemove={(id) => apply(() => removePrerequisiteAction(selected.id, id))}
            />

            {/* Keyed so switching selection resets the uncontrolled inputs to the new skill. */}
            <SkillMetaForm key={selected.id} skill={selected} />

            {(selected.scope === 'patrol' || selected.optional) && (
              <DeleteSkill
                key={`delete-${selected.id}`}
                skillId={selected.id}
                title={selected.title}
                onDeleted={() => setSelectedId(undefined)}
              />
            )}
          </>
        ) : (
          <>
            <h3>Nuova skill</h3>
            <NewSkillForm />
            <p className="muted" style={{ marginTop: '1rem' }}>
              Clicca una skill nel grafo per modificarla.
            </p>
          </>
        )}
      </aside>
    </div>
  );
}

// For catalogue set-up: the server refuses while the skill has proofs, attachments or dependent
// skills, and its message says which. The two initial skills are not offered at all.
function DeleteSkill({
  skillId,
  title,
  onDeleted,
}: {
  skillId: string;
  title: string;
  onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function remove() {
    setBusy(true);
    setError(undefined);
    const result = await deleteSkillAction(skillId).catch(() => ({
      error: 'Eliminazione non riuscita.',
    }));
    setBusy(false);
    dialog.current?.close();
    if (result.error) setError(result.error);
    else onDeleted();
  }

  return (
    <section style={{ marginTop: '1.5rem' }}>
      <button type="button" data-variant="danger" onClick={() => dialog.current?.showModal()}>
        Elimina skill…
      </button>
      {error && <p className="error">{error}</p>}
      <dialog ref={dialog} aria-labelledby={`delete-${skillId}`}>
        <h3 id={`delete-${skillId}`}>Eliminare «{title}»?</h3>
        <p>
          La skill e i suoi form spariscono dal catalogo. Non si può annullare. È possibile solo
          finché nessuna pattuglia ha iniziato a lavorarci e nessun’altra skill la richiede.
        </p>
        <div className="row">
          <button type="button" data-variant="danger" onClick={remove} disabled={busy}>
            {busy ? 'Eliminazione…' : 'Sì, elimina'}
          </button>
          <button type="button" data-variant="ghost" onClick={() => dialog.current?.close()}>
            Annulla
          </button>
        </div>
      </dialog>
    </section>
  );
}

// Outside the metadata <form>: these are separate commands, and a nested form is invalid HTML.
function Prerequisites({
  skill,
  skills,
  busy,
  onAdd,
  onRemove,
}: {
  skill: EditorSkill;
  skills: EditorSkill[];
  busy: boolean;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [choice, setChoice] = useState('');
  const titleOf = (id: string) => skills.find((s) => s.id === id)?.title ?? id;
  // Troop skills may never have prerequisites, so there is nothing to offer them.
  if (skill.optional)
    return (
      <p className="muted">
        Una prova facoltativa non ha prerequisiti e non è prerequisito di nessuna skill.
      </p>
    );
  if (skill.scope === 'troop')
    return <p className="muted">Le skill iniziali di reparto non hanno prerequisiti.</p>;
  const candidates = skills.filter(
    (other) => other.id !== skill.id && !skill.prerequisites.includes(other.id) && !other.optional,
  );
  return (
    <section style={{ marginTop: '0.75rem' }}>
      <h4 style={{ fontSize: '0.875rem', margin: '0 0 0.35rem' }}>Prerequisiti espliciti</h4>
      {skill.prerequisites.length === 0 && <p className="muted">Nessuno.</p>}
      <ul className="prereq-list">
        {skill.prerequisites.map((id) => (
          <li key={id}>
            <span>{titleOf(id)}</span>
            <button
              type="button"
              data-variant="danger"
              disabled={busy}
              onClick={() => onRemove(id)}
              aria-label={`Rimuovi il prerequisito ${titleOf(id)}`}
            >
              Rimuovi
            </button>
          </li>
        ))}
      </ul>
      {candidates.length > 0 && (
        <div className="row" style={{ marginTop: '0.5rem' }}>
          <select
            value={choice}
            onChange={(event) => setChoice(event.target.value)}
            aria-label="Skill da aggiungere come prerequisito"
          >
            <option value="">Aggiungi…</option>
            {candidates.map((other) => (
              <option key={other.id} value={other.id}>
                {other.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-variant="ghost"
            disabled={busy || !choice}
            onClick={() => {
              onAdd(choice);
              setChoice('');
            }}
          >
            Aggiungi
          </button>
        </div>
      )}
    </section>
  );
}

function SkillMetaForm({ skill }: { skill: EditorSkill }) {
  const [state, action, pending] = useActionState(
    saveSkillMetaAction.bind(null, skill.id),
    {} as ActionResult,
  );
  return (
    <form action={action} style={{ marginTop: '1rem' }}>
      <label htmlFor="title">Titolo</label>
      <input id="title" name="title" defaultValue={skill.title} maxLength={300} required />

      <label htmlFor="description" style={{ marginTop: '0.75rem' }}>
        Descrizione
      </label>
      <textarea
        id="description"
        name="description"
        defaultValue={skill.description}
        rows={4}
        maxLength={10000}
      />

      <label className="row" style={{ marginTop: '0.75rem' }}>
        <input type="checkbox" name="public" defaultChecked={skill.public} />
        Allegati pubblici
      </label>
      <p className="muted">
        Se disattivo, la documentazione di questa skill non sarà mai consultabile dalle altre
        pattuglie. Se attivo, serve comunque una seconda conferma di chi verifica per ogni prova.
      </p>

      <div className="row" style={{ marginTop: '0.75rem' }}>
        <button type="submit" disabled={pending}>
          {pending ? 'Salvataggio…' : 'Salva'}
        </button>
        {/* revisione nel titolo del pannello aumenta a ogni salvataggio: questa è la conferma
            esplicita, quella è la prova. */}
        {state.ok && !pending && (
          <span className="ok" role="status">
            Salvato · revisione {skill.revision}
          </span>
        )}
      </div>
      {state.error && <p className="error">{state.error}</p>}
    </form>
  );
}

function NewSkillForm() {
  const [state, action, pending] = useActionState(createSkillAction, {} as ActionResult);
  return (
    <form action={action}>
      <label htmlFor="new-title">Titolo</label>
      <input id="new-title" name="title" maxLength={300} required />

      <label htmlFor="new-id" style={{ marginTop: '0.75rem' }}>
        Identificatore <span className="muted">(opzionale)</span>
      </label>
      <input id="new-id" name="id" maxLength={150} placeholder="derivato dal titolo" />

      <label htmlFor="new-description" style={{ marginTop: '0.75rem' }}>
        Descrizione
      </label>
      <textarea id="new-description" name="description" rows={3} maxLength={10000} />

      <label htmlFor="new-kind" style={{ marginTop: '0.75rem' }}>
        Tipo
      </label>
      <select id="new-kind" name="kind" defaultValue="patrol">
        <option value="patrol">Skill di pattuglia</option>
        <option value="optional">Prova facoltativa di reparto (es. il lancio)</option>
      </select>
      <p className="muted">
        Una skill di pattuglia nasce senza prerequisiti, con un solo form blu da personalizzare. Una
        prova facoltativa è di reparto, ha una sola attività, si può fare subito e non conta per gli
        achievement né per sbloccare altre skill.
      </p>
      <div className="row">
        <button type="submit" disabled={pending}>
          {pending ? 'Creazione…' : 'Crea skill'}
        </button>
        {state.ok && !pending && (
          <span className="ok" role="status">
            Skill creata.
          </span>
        )}
      </div>
      {state.error && <p className="error">{state.error}</p>}
    </form>
  );
}
