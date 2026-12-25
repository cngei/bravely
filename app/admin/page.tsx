import { PageFooter } from '../ui/page-footer';
import { currentActor } from '@/lib/service';
import { readState } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { layout } from '@/lib/tree';
import { SkillEditor } from '../ui/skill-editor';
import { AchievementsEditor } from '../ui/achievements-editor';
import { ExternalTroops, ExternalUsers } from '../ui/external-admin';
import { cookies } from 'next/headers';
import { resolveTheme, THEME_COOKIE } from '@/lib/theme';
import { ThemePicker } from '../ui/theme-picker';
import { Banner } from '../ui/banner';
import { Nav } from '../ui/nav';
import { managementAlerts, type ManagementAlerts } from '@/lib/notifications';
import type { Role } from '@/lib/model';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Amministrazione · Bravely' };

// Only a string is passed on; an unknown id simply selects nothing.
async function selectedSkill(searchParams: Promise<{ skill?: string | string[] }>) {
  const { skill } = await searchParams;
  return typeof skill === 'string' ? skill : undefined;
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ skill?: string | string[] }>;
}) {
  try {
    const actor = await currentActor();
    // UX gate only: execute() rejects a non-admin saveSkill regardless of what is rendered.
    if (actor.role !== 'admin')
      return (
        <main>
          <Header nav={{ role: actor.role }} />
          <p>Questa sezione è riservata agli amministratori Bravely.</p>
          <p className="muted">
            Serve il ruolo realm <code>ADMIN_BRAVELY</code> in Keycloak, assegnato esplicitamente.
          </p>
        </main>
      );

    const state = await readState();
    const nav = { role: actor.role, alerts: managementAlerts(state.people, actor) };
    // Only external troops may hold external users — saveExternalUser rejects CNGEI ones.
    const externalTroops = state.troops
      .filter((troop) => troop.source === 'external')
      .map((troop) => ({ id: troop.id, name: troop.name }));
    const tree = layout(state.skills);
    const placed = new Map(tree.nodes.map((node) => [node.skill.id, node]));

    return (
      <main>
        <Header nav={nav} />
        <h2>Albero delle skill</h2>
        <SkillEditor
          initialSelectedId={await selectedSkill(searchParams)}
          junction={tree.junction}
          skills={state.skills.map((skill) => ({
            id: skill.id,
            title: skill.title,
            description: skill.description,
            scope: skill.scope,
            prerequisites: skill.prerequisites,
            public: skill.public,
            optional: skill.optional,
            revision: skill.revision,
            x: placed.get(skill.id)?.x ?? 0,
            y: placed.get(skill.id)?.y ?? 0,
          }))}
          edges={tree.edges.map((edge) => ({
            id: edge.id,
            source: edge.from,
            target: edge.to,
            implicit: edge.implicit,
            ...(edge.points ? { points: edge.points } : {}),
          }))}
        />

        <h2>Aspetto</h2>
        <p className="muted">
          Anteprima delle grafiche alternative, solo per questo browser. Il default per tutti si
          imposta con <code>BRAVELY_THEME</code>.
        </p>
        <ThemePicker current={resolveTheme((await cookies()).get(THEME_COOKIE)?.value)} />

        <h2>Achievement</h2>
        <AchievementsEditor
          initial={state.achievements}
          skillCount={state.skills.filter((k) => !k.optional).length}
        />

        <h2>Reparti esterni</h2>
        <p className="muted">
          Per le organizzazioni diverse dal CNGEI, con esplo che non arrivano dalle anagrafiche.
        </p>
        <ExternalTroops troops={externalTroops} />

        <h2>Utenti esterni</h2>
        <ExternalUsers users={state.externalUsers} troops={externalTroops} />
        <PageFooter role={actor.role} />
      </main>
    );
  } catch (error) {
    return (
      <main>
        <Header />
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

function Header({ nav }: { nav?: { role: Role; alerts?: ManagementAlerts } }) {
  return (
    <>
      <Banner>{nav && <Nav role={nav.role} alerts={nav.alerts} active="admin" />}</Banner>
      <div className="topbar">
        <div>
          <h1>Amministrazione</h1>
          <p className="muted">Catalogo delle skill, achievement e organizzazioni esterne</p>
        </div>
      </div>
    </>
  );
}
