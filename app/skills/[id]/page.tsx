// Full detail for one skill. This is the screen the specification calls "Dettaglio skill": the
// proofs required, the patrols that already earned it with their troop names, and whatever
// documentation the viewer is allowed to see.
//
// It reads from two places on purpose. dashboard() gives the viewer's own patrol context — status,
// missing prerequisites, their own evidence — and skillDetail() gives the cross-patrol view, whose
// privacy rules (canReadEvidence / canReadUpload) already live in the domain and are not repeated
// here. Until now skillDetail() was reachable only through GET /api/skills/:id.
import { PageFooter } from '../../ui/page-footer';
import { DocumentLinks } from '../../ui/document-links';
import { currentActor } from '@/lib/service';
import { readState } from '@/lib/db';
import { dashboard, publicCatalogue, skillDetail } from '@/lib/domain';
import { AppError } from '@/lib/errors';
import { SkillCard } from '../../ui/skill-card';
import { Answers, EvidenceTimes } from '../../ui/evidence-view';
import { STATUS_LABELS } from '../../ui/labels';
import { Banner } from '../../ui/banner';
import { Nav } from '../../ui/nav';
import { managementAlerts, type ManagementAlerts } from '@/lib/notifications';
import type { Role } from '@/lib/model';

export const dynamic = 'force-dynamic';

export default async function SkillDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ patrol?: string }>;
}) {
  // Signed out: the skill as the catalogue describes it, read-only. Decided before the try below,
  // whose catch turns every other failure into an error page.
  const actor = await currentActor().catch((error: unknown) => {
    if (error instanceof AppError && error.status === 401) return undefined;
    throw error;
  });
  if (!actor) return <GuestSkill id={(await params).id} />;
  try {
    const state = await readState();
    const { id } = await params;
    const data = dashboard(state, actor);
    const nav = { role: actor.role, alerts: managementAlerts(state.people, actor) };

    if (!('patrols' in data)) {
      // No patrol yet: the skill read-only, as in the public catalogue, under the reason why.
      const skill = publicCatalogue(state).skills.find((k) => k.id === id);
      return (
        <main>
          <Header title={skill?.title ?? 'Skill'} nav={nav} />
          <p>{data.message}</p>
          {skill && (
            <SkillOverview skill={skill}>
              {data.inTroop && (
                <p style={{ marginTop: '1.5rem' }}>
                  <a href="/">Scegli la tua pattuglia →</a>
                </p>
              )}
            </SkillOverview>
          )}
          <PageFooter role={data.inTroop ? actor.role : 'visitor'} />
        </main>
      );
    }

    // Throws 404 for an unknown id and 403 for an unassigned explorer; both land in the catch.
    const detail = skillDetail(state, actor, id);

    const requested = (await searchParams).patrol;
    const patrol = data.patrols.find((p) => p.id === requested) ?? data.patrols[0];
    const entry = patrol?.skills.find((s) => s.skillId === id);
    const own = entry
      ? data.evidence.find((e) => e.skillId === id && e.targetId === entry.targetId)
      : undefined;
    const titleOf = (skillId: string) =>
      data.skills.find((k) => k.id === skillId)?.title ?? skillId;

    return (
      <main>
        <Header title={detail.skill.title} subtitle={patrol?.name} nav={nav} />

        {entry && (
          <p>
            <span className="badge" data-status={entry.status}>
              {STATUS_LABELS[entry.status] ?? entry.status}
            </span>
          </p>
        )}
        {detail.skill.description && <p>{detail.skill.description}</p>}
        {/* With a form below, an activity's PDFs are listed with that activity instead. */}
        <DocumentLinks
          skillId={detail.skill.id}
          documents={
            entry
              ? detail.skill.documents.filter((d) => d.activity === undefined)
              : detail.skill.documents
          }
        />

        {/* Reuses the dashboard card, so the form, the start button and the submitted answers
            behave identically here — including the read-only mode when locked. */}
        {entry && (
          <SkillCard
            skill={detail.skill}
            targetId={entry.targetId}
            status={entry.status}
            missing={entry.missingPrerequisites}
            evidence={own}
            canSubmit={detail.skill.scope === 'patrol' || actor.role !== 'explorer'}
            titleOf={titleOf}
            {...('activities' in entry && entry.activities ? { activities: entry.activities } : {})}
          />
        )}

        <h2>Pattuglie che l’hanno conseguita · {detail.achieverCount}</h2>
        {detail.achieverCount === 0 && <p className="muted">Ancora nessuna.</p>}
        <ul>
          {detail.achievers.map((achiever) => (
            <li key={achiever.patrolId}>
              {achiever.patrolName}
              {achiever.troopName ? <span className="muted"> · {achiever.troopName}</span> : null}
            </li>
          ))}
        </ul>

        <h2>Documentazione consultabile</h2>
        {detail.documentation.length === 0 && (
          <p className="muted">
            Nessuna documentazione visibile. Quella delle altre pattuglie è accessibile solo se la
            skill è pubblica, la tua pattuglia l’ha già conseguita e chi l’ha verificata l’ha resa
            consultabile.
          </p>
        )}
        <div className="stack">
          {detail.documentation.map((document) => (
            <article
              key={document.id}
              className="card"
              data-status={document.status}
              data-color={document.status === 'pending' ? document.form?.color : undefined}
            >
              <div className="card-head">
                <h3>{STATUS_LABELS[document.status] ?? document.status}</h3>
                {document.form?.color && (
                  <span className="badge" data-color={document.form.color}>
                    {document.form.color === 'amber' ? 'Ambra' : 'Blu'}
                  </span>
                )}
              </div>
              <EvidenceTimes evidence={document} />
              <Answers evidence={document} />
              {document.files.length > 0 && (
                <p className="row">
                  {document.files.map((file) => (
                    <a key={file.id} href={file.url}>
                      {file.name}
                    </a>
                  ))}
                </p>
              )}
            </article>
          ))}
        </div>
        <PageFooter role={actor.role} />
      </main>
    );
  } catch (error) {
    return (
      <main>
        <Header title="Skill" />
        <p>
          {error instanceof AppError && error.status === 401
            ? 'Accedi per vedere questa skill.'
            : error instanceof AppError
              ? error.message
              : 'Servizio non disponibile. Verifica Postgres e le migrazioni.'}
        </p>
        <a href="/auth/login">Accedi</a>
      </main>
    );
  }
}

// The skill for someone without an account: description, PDFs and what each proof asks. Never who
// earned it or anyone's documentation; publicCatalogue carries neither.
async function GuestSkill({ id }: { id: string }) {
  const skill = publicCatalogue(await readState()).skills.find((k) => k.id === id);
  return (
    <main>
      <Banner>
        <a className="button-link" href="/auth/login">
          Accedi
        </a>
      </Banner>
      <div className="topbar">
        <div>
          <h1>{skill?.title ?? 'Skill'}</h1>
          <p className="muted">
            <a href="/tree">← Albero delle skill</a>
          </p>
        </div>
      </div>
      {skill ? (
        <SkillOverview skill={skill}>
          <p style={{ marginTop: '1.5rem' }}>
            <a className="button-link" href="/auth/login">
              Accedi per partecipare
            </a>
          </p>
        </SkillOverview>
      ) : (
        <p>Skill non trovata.</p>
      )}
    </main>
  );
}

// What a skill asks, read-only: description, PDFs and each proof's questions. From the public
// catalogue, so it carries nothing about who earned it. `children` is the call to action below.
function SkillOverview({
  skill,
  children,
}: {
  skill: ReturnType<typeof publicCatalogue>['skills'][number];
  children?: React.ReactNode;
}) {
  return (
    <>
      {skill.optional && (
        <p className="muted">
          Prova facoltativa di reparto: non conta per gli achievement e non sblocca altre skill.
        </p>
      )}
      {skill.description && <p>{skill.description}</p>}
      <DocumentLinks skillId={skill.id} documents={skill.documents} />
      <h2>Prove richieste</h2>
      <div className="stack">
        {skill.forms.map((form, index) => (
          <section key={form.id} className="card" data-color={form.color}>
            <h3 style={{ margin: 0 }}>
              {form.color
                ? `${form.title} · ${form.color === 'amber' ? 'Ambra' : 'Blu'}`
                : `Attività ${index + 1} · ${form.title}`}
            </h3>
            <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem' }}>
              {form.fields.map((field) => (
                <li key={field.id} className="muted">
                  {field.label}
                  {field.type === 'file'
                    ? ` — da ${field.minFiles ?? 1} a ${field.maxFiles ?? 10} file`
                    : ' — risposta scritta'}
                  {field.required ? '' : ' (facoltativa)'}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {children}
    </>
  );
}

function Header({
  title,
  subtitle,
  nav,
}: {
  title: string;
  subtitle?: string;
  nav?: { role: Role; alerts?: ManagementAlerts };
}) {
  return (
    <>
      <Banner>{nav && <Nav role={nav.role} alerts={nav.alerts} active="tree" />}</Banner>
      <div className="topbar">
        <div>
          <h1>{title}</h1>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
      </div>
    </>
  );
}
