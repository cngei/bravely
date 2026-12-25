import { PageFooter } from '../../ui/page-footer';
import { currentActor } from '@/lib/service';
import { readState } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { FormBuilder } from '../../ui/form-builder';
import { SkillDocuments } from '../../ui/skill-document';
import { MAX_SKILL_DOCUMENTS } from '@/lib/domain';
import { CORE_ACTIVITIES } from '@/lib/model';
import { Banner } from '../../ui/banner';
import { Nav } from '../../ui/nav';
import { managementAlerts, type ManagementAlerts } from '@/lib/notifications';
import type { Role } from '@/lib/model';

export const dynamic = 'force-dynamic';

export default async function SkillFormsPage({ params }: { params: Promise<{ skill: string }> }) {
  try {
    const actor = await currentActor();
    // UX gate only: execute() rejects a non-admin saveSkill regardless of what is rendered.
    if (actor.role !== 'admin')
      return (
        <main>
          <Header title="Form" nav={{ role: actor.role }} />
          <p>Questa sezione è riservata agli amministratori Bravely.</p>
        </main>
      );

    const { skill: skillId } = await params;
    const state = await readState();
    const nav = { role: actor.role, alerts: managementAlerts(state.people, actor) };
    const skill = state.skills.find((k) => k.id === skillId);
    if (!skill)
      return (
        <main>
          <Header title="Form" nav={nav} />
          <p>Skill non trovata.</p>
        </main>
      );

    return (
      <main>
        <Header title={skill.title} nav={nav} />
        {skill.scope === 'troop' ? (
          <>
            <p className="muted">
              {skill.optional
                ? 'Una prova facoltativa di reparto ha una sola attività, senza colore: si spiega con i suoi PDF e chiede una descrizione breve. Si può fare subito, non conta per gli achievement e non sblocca altre skill.'
                : `Una skill iniziale ha sempre ${CORE_ACTIVITIES} attività, senza colore. Ognuna si spiega con i suoi PDF e chiede una descrizione breve di cosa è stato fatto.`}
            </p>
          </>
        ) : (
          <>
            <p className="muted">
              Ogni skill può avere fino a otto form, blu o ambra in qualunque combinazione: il
              colore è solo un’etichetta, e cosa chiede il form lo dice il titolo. Le domande
              possono chiedere una risposta testuale oppure il caricamento di immagini e video.
            </p>
            <SkillDocuments
              skillId={skill.id}
              documents={skill.documents}
              max={MAX_SKILL_DOCUMENTS}
            />
          </>
        )}
        <FormBuilder
          skillId={skill.id}
          skillTitle={skill.title}
          initialForms={skill.forms}
          scope={skill.scope}
          documents={skill.documents}
          maxDocuments={MAX_SKILL_DOCUMENTS}
        />
        <PageFooter role={actor.role} />
      </main>
    );
  } catch (error) {
    return (
      <main>
        <Header title="Form" />
        <p>
          {error instanceof AppError && error.status === 401
            ? 'Accedi per amministrare il catalogo.'
            : error instanceof AppError
              ? error.message
              : 'Servizio non disponibile. Verifica Postgres e le migrazioni.'}
        </p>
        <a href="/auth/login">Accedi</a>
      </main>
    );
  }
}

function Header({
  title,
  nav,
}: {
  title: string;
  nav?: { role: Role; alerts?: ManagementAlerts };
}) {
  return (
    <>
      <Banner>{nav && <Nav role={nav.role} alerts={nav.alerts} active="admin" />}</Banner>
      <div className="topbar">
        <div>
          <h1>{title}</h1>
          <p className="muted">Form della skill</p>
        </div>
      </div>
    </>
  );
}
