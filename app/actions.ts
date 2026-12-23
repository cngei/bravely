'use server';
// Server Actions are public POST endpoints, reachable without going through the UI, so each
// one re-resolves the actor and re-parses its input. They are a second transport over the
// same rules as POST /api/commands — never a shortcut around them. Next verifies Origin
// against Host itself, which is why checkOrigin() is not repeated here.
import { ZodError } from 'zod';
import { refresh } from 'next/cache';
import { cookies } from 'next/headers';
import { currentActor } from '@/lib/service';
import { mutate, readState } from '@/lib/db';
import { dashboard, execute } from '@/lib/domain';
import { patrolsCsv } from '@/lib/export';
import { isTheme, THEME_COOKIE } from '@/lib/theme';
import { commandSchema, needsGlobalLock, skillDraftOf } from '@/lib/commands';
import { AppError } from '@/lib/errors';
import type { Achievement, Skill, SkillFormDraft, State } from '@/lib/model';

// `ok` exists so a form can tell a successful save from its own initial state: useActionState
// starts at {}, and without the flag "saved" and "never submitted" look identical.
export type ActionResult = { error?: string; ok?: true };

const field = (data: FormData, name: string) => String(data.get(name) ?? '');

// Parsed here rather than inside the transaction, so the command type is known before the lock
// decision is made. The proof actions — start, submit, review — reach the database without
// serializing against the rest of the troop.
async function run(input: unknown): Promise<ActionResult> {
  let command;
  try {
    command = commandSchema.parse(input);
  } catch (error) {
    if (error instanceof ZodError) return { error: 'Dati non validi.' };
    throw error;
  }
  return runWith(() => command, needsGlobalLock(command));
}

// saveSkill replaces the whole skill, so editing one field means reading the current value
// first. The build callback runs inside mutate(), under the same row lock as the write, so a
// concurrent edit cannot be silently clobbered between the read and the save.
async function runWith(
  build: (state: State) => unknown,
  // Defaults to serialized: the callers that pass a builder are the catalogue and roster ones,
  // which is exactly where the cross-row invariants are.
  serialize = true,
): Promise<ActionResult> {
  try {
    const actor = await currentActor();
    await mutate((state) => execute(state, actor, commandSchema.parse(build(state))), serialize);
  } catch (error) {
    // Domain rules already carry a user-facing Italian message; anything else is a real
    // fault and belongs to the error boundary, not to a form field.
    if (error instanceof AppError) return { error: error.message };
    if (error instanceof ZodError) return { error: 'Dati non validi.' };
    throw error;
  }
  // Outside the try: refresh() must not be mistaken for a failed mutation.
  refresh();
  return { ok: true };
}

// Removes the reference only; the bytes stay in `files`. Uploading is not an action: a PDF may be
// 10 MiB and Server Action bodies are capped at 1 MB, so it goes to POST /api/skill-docs.
export async function removeSkillDocumentAction(
  skillId: string,
  documentId: string,
): Promise<ActionResult> {
  return run({ type: 'removeSkillDocument', skillId, documentId });
}

export async function createPatrolAction(
  troopId: string,
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  return run({ type: 'createPatrol', troopId, name: field(data, 'name') });
}

export async function assignExplorerAction(
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  return run({
    type: 'assignExplorer',
    personId: field(data, 'personId'),
    patrolId: field(data, 'patrolId'),
  });
}

// joinPatrol names no person: the domain takes the actor's own row, so an explorer can only
// ever place themselves.
export async function joinPatrolAction(
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  return run({ type: 'joinPatrol', patrolId: field(data, 'patrolId') });
}

export async function confirmAssignmentAction(
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  return run({ type: 'confirmAssignment', personId: field(data, 'personId') });
}

export async function startSkillAction(
  skillId: string,
  targetId: string,
  _previous: ActionResult,
): Promise<ActionResult> {
  return run({ type: 'startSkill', skillId, targetId });
}

export async function reviewEvidenceAction(
  evidenceId: string,
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  const decision = field(data, 'decision') === 'reject' ? 'reject' : 'approve';
  const reason = field(data, 'reason').trim();
  // The schema is strict, so `reason` is sent only where the domain accepts it.
  const reviewed = await run({
    type: 'reviewEvidence',
    evidenceId,
    decision,
    ...(reason ? { reason } : {}),
  });
  // The privacy check is offered in the same card, but stays its own command: approval and
  // publication are still two decisions, recorded separately (reviewedBy vs publishedBy).
  if (reviewed.error || decision !== 'approve' || field(data, 'publish') !== 'on') return reviewed;
  const published = await run({ type: 'publishEvidence', evidenceId });
  return published.error
    ? { error: `Prova approvata, ma non resa consultabile: ${published.error}` }
    : published;
}

export async function publishEvidenceAction(evidenceId: string): Promise<ActionResult> {
  return run({ type: 'publishEvidence', evidenceId });
}

// Called directly rather than through a <form action>: uploads must finish client-side first,
// because Server Action bodies are capped at 1 MB while an attachment may be up to 25 MiB.
export async function submitEvidenceAction(input: {
  skillId: string;
  targetId: string;
  formId: string;
  answers: Record<string, string | string[]>;
  comment?: string;
}): Promise<ActionResult> {
  return run({ type: 'submitEvidence', ...input });
}

// ---------------------------------------------------------------------------
// Catalogue administration. execute() enforces the admin role itself, so these
// are safe even though they are reachable as plain POSTs.
// ---------------------------------------------------------------------------

const asPayload = skillDraftOf;

const requireSkill = (state: State, skillId: string): Skill => {
  const skill = state.skills.find((k) => k.id === skillId);
  if (!skill) throw new AppError(404, 'NOT_FOUND', 'Skill non trovata.');
  return skill;
};

export async function addPrerequisiteAction(
  skillId: string,
  prerequisiteId: string,
): Promise<ActionResult> {
  return runWith((state) => {
    const skill = requireSkill(state, skillId);
    // validateGraph() rejects cycles, duplicates and unknown ids, so no check is repeated here.
    return {
      type: 'saveSkill',
      skill: {
        ...asPayload(skill),
        prerequisites: [...new Set([...skill.prerequisites, prerequisiteId])],
      },
    };
  });
}

export async function removePrerequisiteAction(
  skillId: string,
  prerequisiteId: string,
): Promise<ActionResult> {
  return runWith((state) => {
    const skill = requireSkill(state, skillId);
    return {
      type: 'saveSkill',
      skill: {
        ...asPayload(skill),
        prerequisites: skill.prerequisites.filter((id) => id !== prerequisiteId),
      },
    };
  });
}

// Takes the whole forms array rather than a diff, which is exactly the shape saveSkill wants.
// One command, so it either applies completely or not at all — no partial form edits.
// commandSchema checks arity, lengths and strictness; execute() checks unique colours, unique
// field ids and minFiles <= maxFiles. Nothing is re-validated here.
export async function saveSkillFormsAction(
  skillId: string,
  forms: SkillFormDraft[],
): Promise<ActionResult> {
  return runWith((state) => ({
    type: 'saveSkill',
    skill: { ...asPayload(requireSkill(state, skillId)), forms },
  }));
}

// The domain refuses it while anything points at the skill; see deleteSkill in lib/domain.ts.
export async function deleteSkillAction(skillId: string): Promise<ActionResult> {
  return run({ type: 'deleteSkill', skillId });
}

export async function saveSkillMetaAction(
  skillId: string,
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  return runWith((state) => ({
    type: 'saveSkill',
    skill: {
      ...asPayload(requireSkill(state, skillId)),
      title: field(data, 'title'),
      description: field(data, 'description'),
      public: data.get('public') !== null,
    },
  }));
}

export async function createTroopAction(
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  return run({ type: 'createTroop', name: field(data, 'name') });
}

// Upsert keyed by the Keycloak subject. The domain deliberately refuses to link accounts by email
// or name ([README.md:36]), so the admin pastes the `sub` claim from the Keycloak console.
// Only external troops are accepted as targets, and an explorer must have exactly one — both
// enforced in execute(), not here.
export async function saveExternalUserAction(
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  const troopIds = data.getAll('troopIds').map(String).filter(Boolean);
  // The schema would reject an empty array with a generic message; this one is actionable.
  if (troopIds.length === 0) return { error: 'Seleziona almeno un reparto esterno.' };
  return run({
    type: 'saveExternalUser',
    user: {
      subject: field(data, 'subject').trim(),
      name: field(data, 'name').trim(),
      role: field(data, 'role') === 'leader' ? 'leader' : 'explorer',
      troopIds,
    },
  });
}

// saveAchievements replaces the entire array, so the caller must always send the complete
// list: anything omitted is deleted. That is also the only deletion this domain supports.
export async function saveAchievementsAction(achievements: Achievement[]): Promise<ActionResult> {
  return run({ type: 'saveAchievements', achievements });
}

// Ids are referenced by other skills' prerequisites, so they are slugs rather than uuids:
// readable in the API and in scripts/seed.ts.
const slugify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 150);

// A skill cannot exist without at least one form (the schema requires 1..8), so a new one
// starts with a single blue text question that the form builder can then edit. The title is
// neutral on purpose: blue and amber carry no meaning of their own, the admin's title does.
const STARTER_FORM: SkillFormDraft = {
  color: 'blue',
  title: 'Nuovo form',
  fields: [{ id: 'racconto', label: 'Com’è andata la prova?', type: 'text', required: true }],
};

// An optional proof's single activity: no colour, a short account like the initial skills'.
const STARTER_ACTIVITY: SkillFormDraft = {
  title: 'Attività',
  fields: [
    {
      id: 'description',
      label: 'Descrivi brevemente la prova svolta',
      type: 'text',
      required: true,
    },
  ],
};

export async function createSkillAction(
  _previous: ActionResult,
  data: FormData,
): Promise<ActionResult> {
  const title = field(data, 'title').trim();
  const id = slugify(field(data, 'id') || title);
  if (!id) return { error: 'Serve un titolo per generare l’identificatore.' };
  return runWith((state) => {
    if (state.skills.some((k) => k.id === id))
      throw new AppError(409, 'DUPLICATE', `Esiste già una skill con id "${id}".`);
    // A patrol skill, or an optional troop proof such as the launch. Never a third initial
    // skill: validateGraph() requires exactly two, forever.
    const optional = field(data, 'kind') === 'optional';
    return {
      type: 'saveSkill',
      skill: {
        id,
        title,
        description: field(data, 'description'),
        scope: optional ? ('troop' as const) : ('patrol' as const),
        prerequisites: [],
        public: false,
        ...(optional ? { optional: true } : {}),
        forms: [optional ? STARTER_ACTIVITY : STARTER_FORM],
      },
    };
  });
}

// The patrol split as CSV (decision 7: no endpoint, no machine token). Returned as a string for the
// browser to save. A leader gets what dashboard() shows them, their own troops; an admin gets every
// troop (see below).
export async function exportPatrolsAction(): Promise<{ csv?: string; error?: string }> {
  try {
    const actor = await currentActor();
    if (actor.role === 'explorer') return { error: 'Riservato a chi guida un reparto.' };
    const state = await readState();
    // The one place an admin still gets every troop: a file to reuse in the portal is not a page
    // to scroll, and the plan's decision for J was "the admin exports all".
    if (actor.role === 'admin')
      return { csv: patrolsCsv(state.troops, state.patrols, state.people) };
    const data = dashboard(state, actor);
    if (!('patrols' in data)) return { error: 'Nessun reparto da esportare.' };
    return { csv: patrolsCsv(data.troops, data.patrols, data.people) };
  } catch (error) {
    if (error instanceof AppError) return { error: error.message };
    throw error;
  }
}

// The look is a per-browser preference: the admin picker in /admin and, for everyone else, the
// five-tap mark under the tree. The value is checked against the allowlist, so the cookie can
// never inject an arbitrary data-theme.
export async function setThemeAction(theme: string): Promise<ActionResult> {
  // Anyone signed in, explorers included (see app/ui/theme-egg.tsx): it only sets a cookie for
  // their own browser and grants nothing. currentActor() still turns away a signed-out visitor.
  try {
    await currentActor();
  } catch (error) {
    if (error instanceof AppError) return { error: error.message };
    throw error;
  }
  if (!isTheme(theme)) return { error: 'Tema sconosciuto.' };
  (await cookies()).set(THEME_COOKIE, theme, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 365,
    path: '/',
  });
  refresh();
  return { ok: true };
}
