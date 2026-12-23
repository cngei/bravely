import {
  CORE_ACTIVITIES,
  CORE_ACTIVITIES_REQUIRED,
  type ActivityState,
  type Evidence,
  type Skill,
} from '@/lib/model';
import { EvidenceForm } from './evidence-form';
import { StartSkillForm } from './leader-forms';
import { STATUS_LABELS } from './labels';
import { Answers, waiting } from './evidence-view';

export function SkillCard({
  skill,
  targetId,
  status,
  missing,
  evidence,
  canSubmit,
  titleOf,
  activities,
}: {
  skill: Skill;
  targetId: string;
  status: string;
  missing: string[];
  evidence?: Evidence & { waitingSeconds?: number };
  canSubmit: boolean;
  titleOf: (id: string) => string;
  /** On an initial skill: each activity's proof. `evidence` is then unused. */
  activities?: ActivityState[];
}) {
  const core = activities !== undefined;
  // Consultation and authorisation are two different questions, and conflating them was a bug:
  // the spec requires every skill's forms to be readable, including locked ones, with only the
  // submission disabled ("consultabili ma non conseguibili").
  //
  // Gated on the prerequisites themselves, not on status === 'locked'. A proof submitted before a
  // prerequisite was revoked now correctly reads 'pending', and gating on the status would have
  // re-enabled a form whose submission the domain refuses.
  const blocked = missing.length > 0;
  const interactive = canSubmit && status !== 'completed' && !blocked;
  // Completed skills show the accepted answers instead; a blank disabled form would be noise.
  const consultable = !interactive && status !== 'completed';
  const why = blocked
    ? 'Completa prima i prerequisiti per poter inviare questa prova.'
    : canSubmit
      ? undefined
      : 'Questa prova è di competenza dei capi reparto: puoi consultarla ma non inviarla.';
  return (
    <article className="card">
      <div className="card-head">
        <h3>{skill.title}</h3>
        <span className="badge" data-status={status}>
          {STATUS_LABELS[status] ?? status}
        </span>
      </div>
      {skill.description && <p className="muted">{skill.description}</p>}

      {core && skill.optional && (
        <p className="muted">
          Facoltativa: non conta per gli achievement e non sblocca altre skill.
        </p>
      )}
      {core && !skill.optional && (
        <p className="muted">
          {activities.filter((a) => a.status === 'approved').length} di {CORE_ACTIVITIES} attività
          verificate · ne servono {CORE_ACTIVITIES_REQUIRED} per sbloccare le skill di pattuglia.
        </p>
      )}
      {!core && status === 'pending' && evidence?.waitingSeconds !== undefined && (
        <p className="muted">In attesa di verifica {waiting(evidence.waitingSeconds)}.</p>
      )}
      {/* Shown whenever something is missing, not only when nothing was sent: a proof can be
          waiting for review and blocked at the same time, and the patrol needs to see both. */}
      {blocked && <p className="muted">Prima servono: {missing.map(titleOf).join(', ')}.</p>}
      {!core && status === 'rejected' && evidence?.reason && (
        <p className="error">Rigettata: {evidence.reason}</p>
      )}
      {!core && evidence && status !== 'available' && <Answers evidence={evidence} />}

      {(interactive || consultable) && (
        <div style={{ marginTop: '0.75rem' }}>
          {/* An initial skill starts per activity, and sending one starts it anyway. */}
          {!core && interactive && !evidence && (
            <StartSkillForm skillId={skill.id} targetId={targetId} />
          )}
          <EvidenceForm
            skillId={skill.id}
            targetId={targetId}
            forms={skill.forms}
            disabled={!interactive}
            disabledReason={why}
            shareable={skill.public}
            documents={skill.documents}
            activities={activities}
          />
        </div>
      )}
    </article>
  );
}
