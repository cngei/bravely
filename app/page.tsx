import { PreviewTree } from './ui/preview-tree';
import { PageFooter } from './ui/page-footer';
import { redirect } from 'next/navigation';
import { currentActor } from '@/lib/service';
import { readState } from '@/lib/db';
import { dashboard } from '@/lib/domain';
import { AppError } from '@/lib/errors';
import { SkillCard } from './ui/skill-card';
import { PublishForm, ReviewForm } from './ui/leader-forms';
import { Nav } from './ui/nav';
import { managementAlerts, type ManagementAlerts } from '@/lib/notifications';
import {
  activityRule,
  isCore,
  CORE_ACTIVITIES,
  CORE_ACTIVITIES_REQUIRED,
  summariseActivities,
  type Role,
} from '@/lib/model';
import { JoinPatrol } from './ui/join-patrol';
import { Answers, EvidenceTimes, waiting } from './ui/evidence-view';
import { attention, byAttention, IDLE_THRESHOLD, tally } from './ui/patrol-attention';
import { Banner } from './ui/banner';
import { QuestMeter } from './ui/quest-meter';
import { TreeScreen, type Dashboard } from './ui/tree-screen';
import { STATUS_LABELS, patrolHeading } from './ui/labels';

export const dynamic = 'force-dynamic';

function TopBar({
  name,
  role,
  alerts,
  patrol,
}: {
  name: string;
  role: Role;
  alerts: ManagementAlerts;
  /** The explorer's own patrol, shown under the greeting. */
  patrol?: string;
}) {
  return (
    <>
      <Banner>
        <Nav role={role} alerts={alerts} active="dashboard" />
      </Banner>
      <div className="topbar">
        <div>
          <h1>Ciao, {name.split(' ')[0]}</h1>
          {patrol && <p className="patrol-name">{patrolHeading(patrol)}</p>}
        </div>
      </div>
    </>
  );
}

function LeaderView({ data, alerts }: { data: Dashboard; alerts: ManagementAlerts }) {
  const titleOf = (id: string) => data.skills.find((k) => k.id === id)?.title ?? id;
  // The spec asks for every uploaded proof with its state, not just the queue. `started` is
  // excluded: work has begun but nothing has been submitted, so there is nothing to review.
  // Pending first, then rejected, then approved; within a group the longest wait comes first.
  const rank = (status: string) => (status === 'pending' ? 0 : status === 'rejected' ? 1 : 2);
  const reviewable = data.evidence
    .filter((e) => e.status !== 'started')
    .sort(
      (a, b) =>
        rank(a.status) - rank(b.status) || (b.waitingSeconds ?? 0) - (a.waitingSeconds ?? 0),
    );
  const pending = reviewable.filter((e) => e.status === 'pending');
  const nameOf = (targetId: string, targetType: string) =>
    targetType === 'troop'
      ? (data.troops.find((t) => t.id === targetId)?.name ?? targetId)
      : (data.patrols.find((p) => p.id === targetId)?.name ?? targetId);

  // One proof, rendered the same whether it is waiting or already settled.
  const card = (evidence: (typeof reviewable)[number]) => (
    <article
      key={evidence.id}
      className="card"
      data-status={evidence.status}
      // Only a waiting proof is tinted by its path; settled ones keep the green or red of the verdict.
      data-color={evidence.status === 'pending' ? evidence.form?.color : undefined}
    >
      <div className="card-head">
        <h3>
          {titleOf(evidence.skillId)}
          {evidence.activity && !data.skills.find((k) => k.id === evidence.skillId)?.optional
            ? ` · Attività ${evidence.activity}`
            : ''}{' '}
          · {nameOf(evidence.targetId, evidence.targetType)}
        </h3>
        <span className="row">
          {evidence.form?.color && (
            <span className="badge" data-color={evidence.form.color}>
              {evidence.form.color === 'amber' ? 'Ambra' : 'Blu'}
            </span>
          )}
          <span className="badge" data-status={evidence.status}>
            {STATUS_LABELS[evidence.status] ?? evidence.status}
          </span>
        </span>
      </div>

      <EvidenceTimes evidence={evidence} />
      <Answers evidence={evidence} />

      {evidence.status === 'rejected' && evidence.reason && (
        <p className="error">Motivazione del rigetto: {evidence.reason}</p>
      )}

      {/* reviewEvidence re-checks the prerequisites before approving, so without this the approve
          button simply refuses and the reviewer has no idea why. Happens when an approved proof
          upstream is revoked while this one is still waiting. */}
      {evidence.status === 'pending' && evidence.missingPrerequisites.length > 0 && (
        <p className="error">
          Non approvabile: alla pattuglia mancano{' '}
          {evidence.missingPrerequisites.map(titleOf).join(', ')}.
        </p>
      )}

      {/* Approved evidence stays actionable: the domain allows revoking it with a reason,
          and the spec asks for exactly that. Rejected evidence has no legal transition
          until the patrol resubmits. */}
      {evidence.status === 'pending' && (
        <ReviewForm
          evidenceId={evidence.id}
          canPublish={data.skills.find((k) => k.id === evidence.skillId)?.public}
        />
      )}
      {evidence.status === 'approved' &&
        !evidence.publishedAt &&
        data.skills.find((k) => k.id === evidence.skillId)?.public && (
          <PublishForm evidenceId={evidence.id} />
        )}
      {evidence.status === 'approved' && evidence.publishedAt && (
        <p className="muted">Consultabile dalle altre pattuglie.</p>
      )}
      {evidence.status === 'approved' && <ReviewForm evidenceId={evidence.id} onlyReject />}
    </article>
  );
  const settled = reviewable.filter((e) => e.status !== 'pending');

  return (
    <>
      {/* The queue used to be every proof ever submitted, unpaginated, above everything else: to
          reach the patrols a leader scrolled past the whole archive. Only what needs a decision
          stays up here; the rest is one click away and says how much it is holding. */}
      {/* An admin with no CR/VCR duty has no troop here: the dashboard shows only one's own. */}
      {data.troops.length === 0 && (
        <p className="muted">
          Nessun reparto da seguire.{' '}
          {data.user.role === 'admin' && (
            <a href="/admin">Catalogo, achievement e organizzazioni esterne sono in Admin.</a>
          )}
        </p>
      )}
      {/* Same count as the dot on the Gestione chip, said in words where the leader starts. */}
      {alerts.total > 0 && (
        <p className="muted">
          <a href="/gestione">
            {alerts.total === 1
              ? '1 persona da sistemare in Gestione'
              : `${alerts.total} persone da sistemare in Gestione`}
          </a>
          : senza pattuglia o con un’autoassegnazione da confermare.
        </p>
      )}
      <h2>Da verificare · {pending.length}</h2>
      {pending.length === 0 && <p className="muted">Nessuna prova in attesa di verifica.</p>}
      <div className="stack">{pending.map(card)}</div>

      {settled.length > 0 && (
        <details style={{ marginTop: '1.5rem' }}>
          <summary className="muted">Archivio · {settled.length} prove già decise</summary>
          <div className="stack" style={{ marginTop: '0.75rem' }}>
            {settled.map(card)}
          </div>
        </details>
      )}

      {data.troops.map((troop) => {
        const patrols = data.patrols.filter((p) => p.troopId === troop.id);
        const people = data.people.filter((p) => p.troopId === troop.id);
        // One proof per activity; troop skills carry no prerequisites, so they are never locked.
        const troopCard = (skill: (typeof data.skills)[number]) => {
          const state = summariseActivities(
            data.evidence.filter((e) => e.skillId === skill.id && e.targetId === troop.id),
            activityRule(skill),
          );
          return (
            <SkillCard
              key={skill.id}
              skill={skill}
              targetId={troop.id}
              status={state.status}
              missing={[]}
              canSubmit
              titleOf={titleOf}
              activities={state.activities}
            />
          );
        };
        return (
          <section key={troop.id}>
            <h2>{troop.name}</h2>

            <h3>Skill iniziali di reparto</h3>
            <p className="muted">
              Ognuna ha {CORE_ACTIVITIES} attività, ciascuna con la sua prova. Finché in entrambe
              non ne sono verificate almeno {CORE_ACTIVITIES_REQUIRED}, tutte le skill di pattuglia
              restano bloccate.
            </p>
            <div className="stack" style={{ marginTop: '0.75rem' }}>
              {data.skills.filter(isCore).map(troopCard)}
            </div>

            {data.skills.some((skill) => skill.optional) && (
              <>
                <h3 style={{ marginTop: '2rem' }}>Prove facoltative di reparto</h3>
                <p className="muted">
                  Si possono fare subito. Non contano per gli achievement e non sbloccano altre
                  skill.
                </p>
                <div className="stack" style={{ marginTop: '0.75rem' }}>
                  {data.skills.filter((skill) => skill.optional).map(troopCard)}
                </div>
              </>
            )}

            <h3 style={{ marginTop: '2rem' }}>Pattuglie</h3>
            {patrols.length === 0 && <p className="muted">Nessuna pattuglia in questo reparto.</p>}
            <div className="stack">
              {/* Ordered by what needs the leader, not by when the patrol happened to be created:
                  whoever has been waiting longest first, then whoever has gone quietest. A patrol
                  that has never started anything sorts last — it is new, not neglected. */}
              {patrols
                .map((patrol) => ({ patrol, ...attention(patrol, data.evidence, Date.now()) }))
                .sort(byAttention)
                .map(({ patrol, waitingSeconds, idleSeconds }) => (
                  <article key={patrol.id} className="card">
                    <div className="card-head">
                      {/* The two halves of "avanzamento pattuglie" used to be unlinked: the states
                        here, the position in the tree on /tree, and the leader bridging them by
                        hand. */}
                      <h3>
                        <a href={`/tree?patrol=${encodeURIComponent(patrol.id)}`}>{patrol.name}</a>
                      </h3>
                    </div>
                    {/* The meter carries the count, so the badge that used to repeat it is gone. */}
                    <QuestMeter
                      label="Cammino"
                      value={patrol.completed}
                      total={
                        patrol.skills.filter(
                          (k) => !data.skills.find((x) => x.id === k.skillId)?.optional,
                        ).length
                      }
                    />
                    {/* A chip per unlocked skill meant a wall of twenty to forty of them, where
                      "how many are waiting on me?" had to be answered by counting. The tally says
                      it, and only the states a leader can act on keep a chip. */}
                    <p className="muted" style={{ marginTop: '0.5rem' }}>
                      {tally(patrol)}
                    </p>
                    {waitingSeconds !== undefined ? (
                      <p className="error">In attesa di verifica {waiting(waitingSeconds)}.</p>
                    ) : (
                      idleSeconds !== undefined &&
                      idleSeconds > IDLE_THRESHOLD && (
                        <p className="muted">Nessuna attività {waiting(idleSeconds)}.</p>
                      )
                    )}
                    <div className="row">
                      {patrol.skills
                        .filter(
                          (entry) => entry.status === 'pending' || entry.status === 'rejected',
                        )
                        .map((entry) => (
                          <span
                            key={`${entry.skillId}-${entry.targetId}`}
                            className="badge"
                            data-status={entry.status}
                          >
                            {titleOf(entry.skillId)}
                          </span>
                        ))}
                    </div>
                    <p className="muted" style={{ marginTop: '0.5rem' }}>
                      {people
                        .filter((p) => p.patrolId === patrol.id)
                        .map((p) => p.name)
                        .join(', ') || 'Ancora nessuna persona assegnata.'}
                    </p>
                  </article>
                ))}
            </div>

            {/* Creating patrols and the roster moved to /gestione (decision 4 of the November
                review); the dashboard keeps the queue and the progress. */}
            {patrols.length === 0 && (
              <p className="muted">
                <a href="/gestione">Crea la prima pattuglia in Gestione.</a>
              </p>
            )}
          </section>
        );
      })}
    </>
  );
}

export default async function Home() {
  try {
    const actor = await currentActor();
    const state = await readState();
    const data = dashboard(state, actor);
    const alerts = managementAlerts(state.people, actor);
    return (
      <main>
        <TopBar
          name={data.user.name}
          role={data.user.role}
          alerts={alerts}
          patrol={
            actor.role === 'explorer' && 'patrols' in data ? data.patrols[0]?.name : undefined
          }
        />
        {!('patrols' in data) ? (
          // No patrol yet: choose one (or wait for one), and meanwhile see what lies ahead.
          <>
            <JoinPatrol patrols={data.joinablePatrols} message={data.message} />
            <PreviewTree state={state} inTroop={data.inTroop} />
            <PageFooter role={data.inTroop ? actor.role : 'visitor'} />
          </>
        ) : actor.role === 'explorer' ? (
          // Decided in the 16/10 meeting: the explorer's only screen is the tree, and proofs are
          // submitted from the node's bottom sheet. The card list this replaced is gone.
          <TreeScreen data={data} role={actor.role} />
        ) : (
          <LeaderView data={data} alerts={alerts} />
        )}
        {/* The explorer's tree draws its own footer. */}
        {actor.role !== 'explorer' && <PageFooter role={actor.role} />}
      </main>
    );
  } catch (error) {
    const unauthenticated = error instanceof AppError && error.status === 401;
    // Signed out, the home page has nothing to show; the public tree does. redirect() throws, so it
    // leaves this catch rather than being caught by it.
    if (unauthenticated) redirect('/tree');
    return (
      <main>
        <Banner />
        <p style={{ marginTop: '1.5rem' }}>
          {unauthenticated
            ? 'Accedi per visualizzare i dati del tuo percorso.'
            : error instanceof AppError
              ? error.message
              : 'Servizio non disponibile. Verifica Postgres e le migrazioni.'}
        </p>
        <a className="button-link" href="/auth/login">
          Accedi
        </a>
      </main>
    );
  }
}
