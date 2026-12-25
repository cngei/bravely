import { randomUUID } from 'node:crypto';
import { activityRule, CORE_ACTIVITIES, isCore, summariseActivities } from './model';
import type {
  Actor,
  State,
  Skill,
  SkillDocument,
  SkillForm,
  SkillFormDraft,
  Evidence,
  Patrol,
  Upload,
} from './model';
import { formId } from './model';
import type { Command } from './commands';
import { assert } from './errors';
const unique = (items: string[]) => new Set(items).size === items.length;
/** The exact form a proof answered: current if still on offer, retired if superseded by an edit. */
export function formById(s: State, id?: string): SkillForm | undefined {
  if (id === undefined) return undefined;
  for (const skill of s.skills) {
    const form = skill.forms.find((f) => f.id === id);
    if (form) return form;
  }
  return s.retiredForms.find((f) => f.id === id);
}
export function assignedPatrol(s: State, a: Actor): Patrol | undefined {
  const person = s.people.find((p) => p.id === a.id && a.explorerTroopIds.includes(p.troopId));
  return s.patrols.find((p) => p.id === person?.patrolId && p.troopId === person?.troopId);
}
export function active(s: State, a: Actor) {
  assert(
    a.role !== 'explorer' || assignedPatrol(s, a),
    403,
    'ASSIGNMENT_REQUIRED',
    'Serve una pattuglia: scegline una o chiedi a chi guida il reparto.',
  );
}
export function manage(a: Actor, troopId: string) {
  assert(
    a.role === 'admin' || (a.role === 'leader' && a.troopIds.includes(troopId)),
    403,
    'FORBIDDEN',
    'Reparto non gestibile.',
  );
}
function admin(a: Actor) {
  assert(a.role === 'admin', 403, 'FORBIDDEN', 'Riservato agli amministratori Bravely.');
}
/** For routes that must refuse before reading a large body. execute() still re-checks. */
export const requireAdmin = admin;
/** Most PDFs one patrol skill, or one activity of an initial skill, may carry. */
export const MAX_SKILL_DOCUMENTS = 10;
/** Called by POST /api/skill-docs once the bytes are in `files`, inside the same transaction. Not a
    command, so a caller cannot aim it at a file it did not just upload. Adds, never replaces. */
export function attachSkillDocument(s: State, a: Actor, skillId: string, document: SkillDocument) {
  admin(a);
  const skill = skillById(s, skillId);
  // An initial skill's PDF explains one of its activities; a patrol skill's, the whole skill.
  if (skill.scope === 'troop')
    assert(
      Number.isInteger(document.activity) &&
        document.activity! >= 1 &&
        document.activity! <= activityRule(skill).count,
      400,
      'INVALID_UPLOAD',
      `Indicare l’attività (da 1 a ${activityRule(skill).count}) a cui appartiene il PDF.`,
    );
  else
    assert(
      document.activity === undefined,
      400,
      'INVALID_UPLOAD',
      'I PDF di una skill di pattuglia valgono per tutta la skill.',
    );
  // The limit is per activity on an initial skill, per skill otherwise.
  assert(
    skill.documents.filter((d) => d.activity === document.activity).length < MAX_SKILL_DOCUMENTS,
    409,
    'TOO_MANY_DOCUMENTS',
    skill.scope === 'troop'
      ? `Al massimo ${MAX_SKILL_DOCUMENTS} PDF per attività.`
      : `Al massimo ${MAX_SKILL_DOCUMENTS} PDF per skill.`,
  );
  skill.documents.push(document);
  return skill;
}
export function skillById(s: State, id: string): Skill {
  const skill = s.skills.find((k) => k.id === id);
  assert(skill, 404, 'NOT_FOUND', 'Skill non trovata.');
  return skill;
}
export function evidenceTroop(s: State, e: Pick<Evidence, 'targetId' | 'targetType'>): string {
  if (e.targetType === 'troop') return e.targetId;
  const p = s.patrols.find((p) => p.id === e.targetId);
  assert(p, 404, 'NOT_FOUND', 'Pattuglia non trovata.');
  return p.troopId;
}
function context(s: State, skill: Skill, targetId: string) {
  const target =
    skill.scope === 'troop'
      ? s.troops.find((t) => t.id === targetId)
      : s.patrols.find((p) => p.id === targetId);
  assert(target, 404, 'NOT_FOUND', 'Destinatario non trovato.');
  return {
    troopId: skill.scope === 'troop' ? target.id : (target as Patrol).troopId,
    patrolId: skill.scope === 'patrol' ? target.id : undefined,
  };
}
/** The activity a proof of `skill` is for: required and in range on an initial skill, absent on a
    patrol skill, which has a single proof per patrol. */
export function proofActivity(skill: Skill, activity: number | undefined): number | undefined {
  if (skill.scope === 'patrol') {
    assert(activity === undefined, 400, 'INVALID_ACTIVITY', 'Questa skill non ha attività.');
    return undefined;
  }
  assert(
    activity !== undefined &&
      Number.isInteger(activity) &&
      activity >= 1 &&
      activity <= activityRule(skill).count,
    400,
    'INVALID_ACTIVITY',
    `Indicare l’attività, da 1 a ${activityRule(skill).count}.`,
  );
  return activity;
}
const proofOf = (s: State, skillId: string, targetId: string, activity: number | undefined) =>
  s.evidence.find(
    (e) => e.skillId === skillId && e.targetId === targetId && e.activity === activity,
  );
/** Approved activities of an initial skill for a troop, each counted once. */
export const approvedActivities = (s: State, skillId: string, targetId: string) =>
  new Set(
    s.evidence
      .filter((e) => e.skillId === skillId && e.targetId === targetId && e.status === 'approved')
      .map((e) => e.activity),
  ).size;
/** Whether `target` has earned `skill`: one approved proof on a patrol skill, and the activities
    activityRule asks for on a troop skill (two of three on an initial skill). */
export function earned(s: State, skill: Skill, targetId: string): boolean {
  return skill.scope === 'troop'
    ? approvedActivities(s, skill.id, targetId) >= activityRule(skill).required
    : s.evidence.some(
        (e) => e.skillId === skill.id && e.targetId === targetId && e.status === 'approved',
      );
}
export function missingPrerequisites(s: State, skill: Skill, targetId: string): string[] {
  const ctx = context(s, skill, targetId);
  const needed = new Set<string>();
  function visit(k: Skill) {
    for (const id of k.prerequisites)
      if (!needed.has(id)) {
        needed.add(id);
        visit(skillById(s, id));
      }
  }
  visit(skill);
  if (skill.scope === 'patrol')
    // The two initial skills only: an optional troop proof is never anyone's prerequisite.
    for (const k of s.skills.filter(isCore)) needed.add(k.id);
  return [...needed].filter((id) => {
    const k = skillById(s, id);
    const target = k.scope === 'troop' ? ctx.troopId : ctx.patrolId;
    return !target || !earned(s, k, target);
  });
}
export function canWriteTarget(s: State, a: Actor, skill: Skill, targetId: string) {
  active(s, a);
  const ctx = context(s, skill, targetId);
  if (skill.scope === 'troop') manage(a, ctx.troopId);
  else if (a.role === 'explorer')
    assert(
      assignedPatrol(s, a)?.id === targetId,
      403,
      'FORBIDDEN',
      'Puoi inviare soltanto per la tua pattuglia.',
    );
  else manage(a, ctx.troopId);
}
export function writable(s: State, a: Actor, skill: Skill, targetId: string, activity?: number) {
  canWriteTarget(s, a, skill, targetId);
  const which = proofActivity(skill, activity);
  assert(
    missingPrerequisites(s, skill, targetId).length === 0,
    409,
    'PREREQUISITES_MISSING',
    'Completa tutti i prerequisiti antecedenti.',
  );
  const e = proofOf(s, skill.id, targetId, which);
  assert(
    e?.status !== 'approved',
    409,
    'EVIDENCE_LOCKED',
    'La prova approvata non può essere modificata.',
  );
  return e;
}
// Whether a saved form asks the same thing as the one already on offer, and therefore keeps its
// id instead of retiring it and minting a new one.
//
// Compared field by field on purpose. The obvious JSON.stringify shortcut is wrong here: one side
// comes from the request, the other was read back from a jsonb column, and jsonb does not preserve
// key order — Postgres normalises it. Serialising them produced two different strings for
// identical forms, so every save minted a new form and every proof's questions drifted one
// revision behind. `?? null` for the same reason on the other axis: an absent limit and an
// explicit undefined are the same question.
function sameQuestions(a: SkillForm, b: SkillFormDraft): boolean {
  return (
    a.title === b.title &&
    a.fields.length === b.fields.length &&
    a.fields.every((x, index) => {
      const y = b.fields[index];
      return (
        x.id === y.id &&
        x.label === y.label &&
        x.type === y.type &&
        x.required === y.required &&
        (x.minFiles ?? null) === (y.minFiles ?? null) &&
        (x.maxFiles ?? null) === (y.maxFiles ?? null)
      );
    })
  );
}
function validateGraph(skills: Skill[]) {
  assert(
    skills.filter(isCore).length === 2,
    400,
    'INITIAL_SKILLS',
    'Sono richieste esattamente due skill iniziali di reparto.',
  );
  const done = new Set<string>(),
    visiting = new Set<string>();
  function visit(k: Skill) {
    assert(!visiting.has(k.id), 400, 'CYCLE', 'I prerequisiti devono formare un grafo aciclico.');
    if (done.has(k.id)) return;
    visiting.add(k.id);
    assert(unique(k.prerequisites), 400, 'DUPLICATE', 'Prerequisiti duplicati.');
    assert(
      k.scope !== 'troop' || k.prerequisites.length === 0,
      400,
      'INITIAL_SKILLS',
      'Le skill iniziali non hanno prerequisiti.',
    );
    for (const id of k.prerequisites) {
      const p = skills.find((k) => k.id === id);
      // An optional proof stands alone: nothing may build on it.
      assert(
        !p?.optional,
        400,
        'OPTIONAL_SKILL',
        'Una prova facoltativa non può essere prerequisito di altre skill.',
      );
      assert(p, 400, 'UNKNOWN_PREREQUISITE', 'Prerequisito inesistente.');
      visit(p);
    }
    visiting.delete(k.id);
    done.add(k.id);
  }
  for (const k of skills) visit(k);
}
function start(
  s: State,
  a: Actor,
  skill: Skill,
  targetId: string,
  now: string,
  activity?: number,
): Evidence {
  let e = writable(s, a, skill, targetId, activity);
  if (!e) {
    e = {
      id: randomUUID(),
      skillId: skill.id,
      targetId,
      targetType: skill.scope,
      ...(activity === undefined ? {} : { activity }),
      startedAt: now,
      status: 'started',
    };
    s.evidence.push(e);
  }
  return e;
}
export function execute(s: State, a: Actor, c: Command, now = new Date().toISOString()): unknown {
  // joinPatrol is the one command for an explorer without a patrol — which is exactly whom
  // active() turns away. It checks its own preconditions instead.
  if (c.type !== 'joinPatrol') active(s, a);
  switch (c.type) {
    case 'createPatrol': {
      manage(a, c.troopId);
      assert(
        s.troops.some((t) => t.id === c.troopId),
        404,
        'NOT_FOUND',
        'Reparto non trovato.',
      );
      assert(
        !s.patrols.some(
          (p) =>
            p.troopId === c.troopId && p.name.toLocaleLowerCase() === c.name.toLocaleLowerCase(),
        ),
        409,
        'DUPLICATE',
        'Nome pattuglia già presente nel reparto.',
      );
      const p = { id: randomUUID(), name: c.name, troopId: c.troopId };
      s.patrols.push(p);
      return p;
    }
    case 'assignExplorer': {
      const p = s.people.find((p) => p.id === c.personId),
        ptg = s.patrols.find((p) => p.id === c.patrolId);
      assert(p && ptg, 404, 'NOT_FOUND', 'Esplo o pattuglia inesistente.');
      manage(a, p.troopId);
      manage(a, ptg.troopId);
      assert(
        p.troopId === ptg.troopId,
        400,
        'CROSS_TROOP',
        'La pattuglia deve appartenere al reparto dell’esplo.',
      );
      p.patrolId = ptg.id;
      // A leader placing someone settles a pending self-assignment, whether it moves them or not.
      delete p.selfAssigned;
      return p;
    }
    case 'joinPatrol': {
      // Decision 2 of the November review: effective at once, marked for a leader to confirm.
      assert(a.role === 'explorer', 403, 'FORBIDDEN', 'Solo chi è in reparto può autoassegnarsi.');
      const p = s.people.find((p) => p.id === a.id && a.explorerTroopIds.includes(p.troopId));
      assert(p, 404, 'NOT_FOUND', 'Persona non trovata nel reparto.');
      // Joining, not moving: changing patrol is the leader's call.
      assert(!p.patrolId, 409, 'ALREADY_ASSIGNED', 'Hai già una pattuglia.');
      const ptg = s.patrols.find((x) => x.id === c.patrolId);
      assert(
        ptg && ptg.troopId === p.troopId,
        404,
        'NOT_FOUND',
        'Pattuglia non trovata nel reparto.',
      );
      p.patrolId = ptg.id;
      p.selfAssigned = true;
      return p;
    }
    case 'confirmAssignment': {
      const p = s.people.find((p) => p.id === c.personId);
      assert(p, 404, 'NOT_FOUND', 'Persona non trovata.');
      manage(a, p.troopId);
      assert(p.patrolId, 409, 'NOT_ASSIGNED', 'Nessuna pattuglia da confermare.');
      delete p.selfAssigned;
      return p;
    }
    case 'saveSkill': {
      admin(a);
      const old = s.skills.find((k) => k.id === c.skill.id);
      assert(
        !old || old.scope === c.skill.scope,
        409,
        'SCOPE_IMMUTABLE',
        'Non è possibile cambiare l’ambito di una skill.',
      );
      assert(
        !old || Boolean(old.optional) === Boolean(c.skill.optional),
        409,
        'SCOPE_IMMUTABLE',
        'Non è possibile rendere facoltativa una skill esistente, né il contrario.',
      );
      // An initial skill is CORE_ACTIVITIES steps without colour; a patrol skill offers coloured
      // alternatives. Mixing the two would leave a proof that counts as neither.
      // An optional proof is a troop skill with a single colourless activity and no prerequisites.
      if (c.skill.optional)
        assert(
          c.skill.scope === 'troop' &&
            c.skill.forms.length === 1 &&
            !c.skill.forms[0].color &&
            c.skill.prerequisites.length === 0,
          400,
          'OPTIONAL_SKILL',
          'Una prova facoltativa è di reparto, ha una sola attività senza colore e nessun prerequisito.',
        );
      else if (c.skill.scope === 'troop')
        assert(
          c.skill.forms.length === CORE_ACTIVITIES && c.skill.forms.every((f) => !f.color),
          400,
          'INITIAL_SKILLS',
          `Le skill iniziali hanno esattamente ${CORE_ACTIVITIES} attività, senza colore.`,
        );
      else
        assert(
          c.skill.forms.every((f) => f.color),
          400,
          'INVALID_FORM',
          'Ogni form di una skill di pattuglia è blu o ambra.',
        );
      for (const f of c.skill.forms) {
        assert(
          unique(f.fields.map((f) => f.id)),
          400,
          'DUPLICATE',
          'Identificatori dei campi duplicati.',
        );
        for (const field of f.fields)
          assert(
            (field.minFiles ?? 1) <= (field.maxFiles ?? 10),
            400,
            'INVALID_FILES',
            'Limiti file non validi.',
          );
      }
      const revision = (old?.revision ?? 0) + 1;
      // Forms are immutable by id. One whose title and questions are unchanged keeps its id, so
      // proofs that answered it stay attached and no new row is minted for nothing. A changed one
      // gets a fresh id and the previous version is retired — still readable through
      // Evidence.formId, never offered to a patrol again.
      const retired = new Map<string, SkillForm>();
      //
      // A draft carries no id (minting one is the domain's call), so an incoming form is paired
      // with the old one of the same colour in the same position among that colour's forms — the
      // only anchor there is. Reordering two forms of one colour therefore retires both and mints
      // two new ids. Harmless: proofs keep reading the retired ones through Evidence.formId.
      // An initial skill's activities have no colour, so they all pair by position.
      const ofColor = <F extends { color?: SkillForm['color'] }>(list: F[], color: F['color']) =>
        list.filter((f) => f.color === color);
      const forms = c.skill.forms.map((f, i) => {
        const index = ofColor(c.skill.forms.slice(0, i), f.color).length;
        const previous = old && ofColor(old.forms, f.color)[index];
        if (previous && sameQuestions(previous, f)) return previous;
        if (previous) retired.set(previous.id, previous);
        return {
          ...f,
          id: formId(c.skill.id, f.color, revision, index),
          skillId: c.skill.id,
        } as SkillForm;
      });
      // A colour dropped from the catalogue entirely: its form still has proofs pointing at it.
      for (const p of old?.forms ?? []) if (!forms.some((f) => f.id === p.id)) retired.set(p.id, p);

      // `documents` are server-assigned and outside saveSkill's schema, so the admin form never
      // sends them back. Without carrying them forward, every save of a title or description would
      // delete the skill's PDFs, silently.
      const skill: Skill = {
        ...c.skill,
        forms,
        revision,
        documents: old?.documents ?? [],
      };
      const next = s.skills.filter((k) => k.id !== skill.id).concat(skill);
      validateGraph(next);
      s.skills = next;
      s.retiredForms = s.retiredForms
        .filter((f) => !retired.has(f.id))
        .concat([...retired.values()]);
      return skill;
    }
    case 'saveAchievements':
      admin(a);
      assert(unique(c.achievements.map((x) => x.id)), 400, 'DUPLICATE', 'Achievement duplicati.');
      s.achievements = c.achievements;
      return s.achievements;
    case 'createTroop': {
      admin(a);
      const troop = { id: `external:${randomUUID()}`, name: c.name, source: 'external' as const };
      s.troops.push(troop);
      return troop;
    }
    case 'saveExternalUser': {
      admin(a);
      const u = c.user;
      assert(
        unique(u.troopIds) &&
          u.troopIds.every((id) => s.troops.some((t) => t.id === id && t.source === 'external')),
        400,
        'INVALID_TROOP',
        'Seleziona reparti esterni validi.',
      );
      assert(
        u.role !== 'explorer' || u.troopIds.length === 1,
        400,
        'INVALID_TROOP',
        'Ogni esplo appartiene a un solo reparto.',
      );
      s.externalUsers = s.externalUsers.filter((x) => x.subject !== u.subject).concat(u);
      const id = `oidc:${u.subject}`,
        old = s.people.find((p) => p.id === id);
      s.people = s.people.filter((p) => p.id !== id);
      const kept = old?.troopId === u.troopIds[0];
      if (u.role === 'explorer')
        s.people.push({
          id,
          name: u.name,
          troopId: u.troopIds[0],
          patrolId: kept ? old.patrolId : undefined,
          // Same reason as in syncIdentity(): editing the user must not confirm it silently.
          ...(kept && old.selfAssigned ? { selfAssigned: true } : {}),
        });
      return u;
    }
    case 'startSkill':
      return start(s, a, skillById(s, c.skillId), c.targetId, now, c.activity);
    case 'submitEvidence': {
      const skill = skillById(s, c.skillId);
      const form = skill.forms.find((f) => f.id === c.formId);
      assert(form, 400, 'INVALID_FORM', 'Modalità non disponibile.');
      // On an initial skill the form *is* the activity: its position says which proof this is.
      const activity = skill.scope === 'troop' ? skill.forms.indexOf(form) + 1 : undefined;
      writable(s, a, skill, c.targetId, activity);
      assert(
        Object.keys(c.answers).every((key) => form.fields.some((f) => f.id === key)),
        400,
        'INVALID_ANSWERS',
        'Campo sconosciuto.',
      );
      for (const f of form.fields) {
        const v = c.answers[f.id];
        if (f.type === 'text') {
          assert(
            v === undefined || typeof v === 'string',
            400,
            'INVALID_ANSWERS',
            'Risposta testuale richiesta.',
          );
          assert(
            !f.required || (typeof v === 'string' && v.trim().length > 0),
            400,
            'REQUIRED_FIELD',
            `Campo obbligatorio: ${f.label}`,
          );
        } else {
          assert(
            v === undefined || Array.isArray(v),
            400,
            'INVALID_ANSWERS',
            'Elenco file richiesto.',
          );
          const ids = (v ?? []) as string[];
          assert(
            unique(ids) &&
              ids.length <= (f.maxFiles ?? 10) &&
              (!f.required || ids.length >= (f.minFiles ?? 1)),
            400,
            'INVALID_FILES',
            `Numero di file non valido: ${f.label}`,
          );
          for (const id of ids)
            assert(
              s.uploads.some(
                (u) => u.id === id && u.skillId === skill.id && u.targetId === c.targetId,
              ),
              400,
              'INVALID_FILES',
              'Allegato non appartenente a questa prova.',
            );
        }
      }
      const e = start(s, a, skill, c.targetId, now, activity);
      // The id, not a copy: the form is immutable, so this pins the exact questions answered.
      e.formId = form.id;
      e.answers = structuredClone(c.answers);
      e.submittedAt = now;
      e.submittedBy = a.id;
      e.status = 'pending';
      // Belongs to this round only, like the review fields below: a comment left on an earlier,
      // rejected submission would read as a message about answers it never saw.
      if (c.comment) e.comment = c.comment;
      else delete e.comment;
      delete e.reason;
      delete e.reviewedAt;
      delete e.reviewedBy;
      // New answers, new decision: a publication granted on the previous round does not carry.
      unpublish(e);
      return e;
    }
    case 'reviewEvidence': {
      const e = s.evidence.find((e) => e.id === c.evidenceId);
      assert(e, 404, 'NOT_FOUND', 'Prova non trovata.');
      manage(a, evidenceTroop(s, e));
      assert(
        e.status === 'pending' || (c.decision === 'reject' && e.status === 'approved'),
        409,
        'INVALID_TRANSITION',
        'La prova non è revisionabile in questo stato.',
      );
      if (c.decision === 'reject')
        assert(c.reason?.trim(), 400, 'REASON_REQUIRED', 'Specifica la motivazione del rigetto.');
      if (c.decision === 'approve')
        assert(
          missingPrerequisites(s, skillById(s, e.skillId), e.targetId).length === 0,
          409,
          'PREREQUISITES_MISSING',
          'I prerequisiti non sono più soddisfatti.',
        );
      e.status = c.decision === 'approve' ? 'approved' : 'rejected';
      e.reason = c.decision === 'reject' ? c.reason : undefined;
      e.reviewedAt = now;
      e.reviewedBy = a.id;
      // A revoked proof loses its publication: approved again later, it must go through the second
      // check again rather than reappear in every patrol's view on the strength of the old one.
      if (c.decision === 'reject') unpublish(e);
      return e;
    }
    case 'publishEvidence': {
      // The second, explicit privacy pass of the November review. A command of its own, not a
      // checkbox inside reviewEvidence: two decisions, tracked separately.
      const e = s.evidence.find((e) => e.id === c.evidenceId);
      assert(e, 404, 'NOT_FOUND', 'Prova non trovata.');
      manage(a, evidenceTroop(s, e));
      assert(
        e.status === 'approved',
        409,
        'INVALID_TRANSITION',
        'Si pubblica solo una prova approvata.',
      );
      assert(
        skillById(s, e.skillId).public,
        409,
        'NOT_PUBLIC',
        'La skill non è consultabile dalle altre pattuglie.',
      );
      // Idempotent: a second click keeps the first decision's who and when.
      if (!e.publishedAt) {
        e.publishedAt = now;
        e.publishedBy = a.id;
      }
      return e;
    }
    case 'deleteSkill': {
      // Meant for catalogue set-up, before anyone works on the skill. Anything that already
      // points at it blocks the deletion instead of being removed along with it: proofs and
      // attachments are a patrol's work, and a dependent skill would lose a prerequisite.
      admin(a);
      const skill = skillById(s, c.skillId);
      assert(
        !isCore(skill),
        409,
        'INITIAL_SKILLS',
        'Le due skill iniziali di reparto non si possono eliminare.',
      );
      const dependents = s.skills.filter((k) => k.prerequisites.includes(skill.id));
      assert(
        dependents.length === 0,
        409,
        'SKILL_IN_USE',
        `È prerequisito di ${dependents.map((k) => k.title).join(', ')}: togli prima il collegamento.`,
      );
      assert(
        !s.evidence.some((e) => e.skillId === skill.id) &&
          !s.uploads.some((u) => u.skillId === skill.id),
        409,
        'SKILL_IN_USE',
        'Ci sono già prove o allegati per questa skill: non si può eliminare.',
      );
      s.skills = s.skills.filter((k) => k.id !== skill.id);
      s.retiredForms = s.retiredForms.filter((f) => f.skillId !== skill.id);
      // The PDF bytes stay in `files`, as for removeSkillDocument.
      return skill;
    }
    case 'removeSkillDocument': {
      admin(a);
      const skill = skillById(s, c.skillId);
      assert(
        skill.documents.some((d) => d.id === c.documentId),
        404,
        'NOT_FOUND',
        'Documento non trovato.',
      );
      // The bytes stay in `files`: nothing in this domain deletes files, uploads included.
      skill.documents = skill.documents.filter((d) => d.id !== c.documentId);
      return skill;
    }
    default: {
      // Assigning to `never` turns a forgotten Command variant into a compile error
      // instead of a silent `undefined` response.
      const unhandled: never = c;
      assert(
        false,
        400,
        'UNKNOWN_COMMAND',
        `Comando non supportato: ${(unhandled as Command).type}`,
      );
    }
  }
}
function unpublish(e: Evidence) {
  delete e.publishedAt;
  delete e.publishedBy;
}
export function canReadEvidence(s: State, a: Actor, e: Evidence): boolean {
  if (a.role === 'admin' || a.role === 'leader') return true;
  const p = assignedPatrol(s, a);
  if (!p) return false;
  if (e.targetType === 'patrol' && e.targetId === p.id) return true;
  const skill = skillById(s, e.skillId);
  const ownTarget = skill.scope === 'troop' ? p.troopId : p.id;
  // Another target's documentation. `public` off means off for everyone, whatever was published;
  // on, each proof also needs its own second check. canReadUpload builds on this, so the gate
  // sits in one place for answers and downloads alike.
  return (
    skill.public &&
    e.status === 'approved' &&
    e.publishedAt !== undefined &&
    earned(s, skill, ownTarget)
  );
}
export function evidenceView(s: State, a: Actor, e: Evidence) {
  // Resolved from the id, so the reader sees the questions that were actually answered rather
  // than how the catalogue reads today. This is the job Evidence.formSnapshot used to do by
  // copying the whole form into every proof.
  const form = formById(s, e.formId);
  if (
    a.role !== 'explorer' ||
    (e.targetType === 'patrol' && assignedPatrol(s, a)?.id === e.targetId)
  )
    return { ...e, form };
  // Another patrol's documentation: who wrote and who judged it stay private.
  const { submittedBy, reviewedBy, ...visible } = e;
  return { ...visible, form };
}
export function canReadUpload(s: State, a: Actor, u: Upload): boolean {
  if (a.role === 'admin' || a.role === 'leader') return true;
  const p = assignedPatrol(s, a);
  if (!p) return false;
  if (u.targetType === 'patrol' && u.targetId === p.id) return true;
  return s.evidence.some(
    (e) =>
      canReadEvidence(s, a, e) &&
      e.status === 'approved' &&
      formById(s, e.formId)
        ?.fields.filter((f) => f.type === 'file')
        .some(
          (f) => Array.isArray(e.answers?.[f.id]) && (e.answers![f.id] as string[]).includes(u.id),
        ),
  );
}
function progress(s: State, p: Patrol) {
  const skills = s.skills.map((k) => {
    const target = k.scope === 'troop' ? p.troopId : p.id,
      missing = missingPrerequisites(s, k, target);
    // A patrol skill has one proof; an initial skill one per activity, see summariseActivities.
    const proofs = s.evidence.filter((e) => e.skillId === k.id && e.targetId === target);
    const e = k.scope === 'patrol' ? proofs[0] : undefined;
    const core = k.scope === 'troop' ? summariseActivities(proofs, activityRule(k)) : undefined;
    return {
      skillId: k.id,
      targetId: target,
      // The proof's own state wins over the prerequisites. The other way round, a submission made
      // before a prerequisite was revoked read as 'locked' and the patrol stopped seeing it had
      // anything under review at all — while the leader's queue still listed it, unapprovable and
      // unexplained. 'locked' now means only what it says: nothing sent, and nothing can be.
      //
      // Whether the patrol may *act* is missingPrerequisites, not this field. The two were
      // conflated: callers gating on `status !== 'locked'` must gate on `missing.length === 0`.
      status: core
        ? core.status
        : e?.status === 'approved'
          ? 'completed'
          : (e?.status ?? (missing.length ? 'locked' : 'available')),
      missingPrerequisites: missing,
      startedAt: k.scope === 'troop' ? proofs.map((x) => x.startedAt).sort()[0] : e?.startedAt,
      ...(core ? { activities: core.activities, approvedActivities: core.approved } : {}),
    };
  });
  // An optional proof shows as completed but never counts towards an achievement.
  const optional = new Set(s.skills.filter((k) => k.optional).map((k) => k.id));
  const completed = skills.filter(
    (k) => k.status === 'completed' && !optional.has(k.skillId),
  ).length;
  return {
    ...p,
    skills,
    completed,
    achievements: s.achievements.map((x) => ({
      ...x,
      earned: completed >= x.threshold,
      remaining: Math.max(0, x.threshold - completed),
    })),
  };
}
export function dashboard(s: State, a: Actor, now = Date.now()) {
  const user = { id: a.id, name: a.name, role: a.role };
  const own = assignedPatrol(s, a);
  if (a.role === 'explorer' && !own) {
    // Not `patrols`: app/page.tsx, app/tree/page.tsx and app/skills/[id]/page.tsx tell the two
    // shapes apart with `'patrols' in data`, and all three would break.
    const person = s.people.find((p) => p.id === a.id && a.explorerTroopIds.includes(p.troopId));
    const joinablePatrols = s.patrols
      .filter((p) => p.troopId === person?.troopId)
      .map((p) => ({ id: p.id, name: p.name }))
      .sort((x, y) => x.name.localeCompare(y.name, 'it'));
    // No current E duty in a troop (an adult without a CR/VCR duty, an unmapped external account):
    // nobody to place in a patrol. They may look at the tree, not be offered a patrol.
    const inTroop = a.explorerTroopIds.length > 0;
    return {
      user,
      assignmentRequired: true,
      inTroop,
      // Neutral on purpose, and saying what to do: with no patrol to join, only a leader can help.
      message: !inTroop
        ? 'Il tuo profilo CNGEI non risulta esplo di un reparto, quindi non entri in una pattuglia. Puoi comunque consultare l’albero delle skill.'
        : joinablePatrols.length
          ? 'Scegli la tua pattuglia per iniziare.'
          : 'Il tuo reparto non ha ancora pattuglie. Chiedi a chi guida il reparto di crearle: poi potrai scegliere la tua qui.',
      joinablePatrols: inTroop ? joinablePatrols : [],
    };
  }
  // An admin is shown their own troops, like any leader — the CR/VCR duties they hold — not
  // every troop in Italy: hundreds of them one under another is no dashboard. Being admin changes
  // what they may *do* (manage() still lets them act anywhere, and /admin is theirs), not what the
  // dashboard, /gestione and /tree put in front of them.
  const leads = a.role !== 'explorer';
  const patrols = s.patrols.filter((p) =>
    leads ? a.troopIds.includes(p.troopId) : p.id === own?.id,
  );
  const troops = s.troops.filter((t) =>
    leads ? a.troopIds.includes(t.id) : t.id === own?.troopId,
  );
  const evidence = s.evidence
    .filter((e) => (leads ? a.troopIds.includes(evidenceTroop(s, e)) : e.targetId === own?.id))
    .map((e) => ({
      ...e,
      // Resolved here so no screen has to look a form up by id, and so the chosen colour still
      // has a single source after Evidence.color was dropped: a form knows its own colour.
      form: formById(s, e.formId),
      // So the reviewer is told why the approve button will refuse, instead of finding out by
      // pressing it: reviewEvidence re-checks these before approving.
      missingPrerequisites: missingPrerequisites(s, skillById(s, e.skillId), e.targetId),
      waitingSeconds:
        e.status === 'pending'
          ? Math.max(0, Math.floor((now - Date.parse(e.submittedAt!)) / 1000))
          : 0,
    }));
  return {
    user,
    assignmentRequired: false,
    troops,
    people: s.people.filter(
      (p) =>
        troops.some((t) => t.id === p.troopId) && (a.role !== 'explorer' || p.patrolId === own?.id),
    ),
    patrols: patrols.map((p) => progress(s, p)),
    skills: s.skills,
    evidence,
    achievements: s.achievements,
    ...(a.role === 'admin' ? { externalUsers: s.externalUsers } : {}),
  };
}
export function skillDetail(s: State, a: Actor, id: string) {
  active(s, a);
  const skill = skillById(s, id);
  const achievers = s.patrols
    .filter((p) => earned(s, skill, skill.scope === 'troop' ? p.troopId : p.id))
    .map((p) => ({
      patrolId: p.id,
      patrolName: p.name,
      troopName: s.troops.find((t) => t.id === p.troopId)?.name,
    }));
  return {
    skill,
    achieverCount: achievers.length,
    achievers,
    documentation: s.evidence
      .filter((e) => e.skillId === id && canReadEvidence(s, a, e))
      .map((e) => ({
        ...evidenceView(s, a, e),
        files: s.uploads
          .filter((u) => u.skillId === id && u.targetId === e.targetId && canReadUpload(s, a, u))
          .map((u) => ({ ...u, url: `/api/files/${u.id}` })),
      })),
  };
}

/**
 * What anyone may see without signing in: the skill catalogue and nothing else. Built field by
 * field rather than by trimming dashboard(), so a field added to State later stays private until
 * someone adds it here on purpose. No troops, patrols, people, proofs, uploads or achievements.
 */
export function publicCatalogue(s: State) {
  return {
    skills: s.skills.map((k): Skill => ({
      id: k.id,
      title: k.title,
      description: k.description,
      scope: k.scope,
      prerequisites: [...k.prerequisites],
      forms: k.forms.map((f) => ({
        id: f.id,
        skillId: f.skillId,
        ...(f.color ? { color: f.color } : {}),
        title: f.title,
        fields: f.fields.map((x) => ({ ...x })),
      })),
      public: k.public,
      revision: k.revision,
      documents: k.documents.map((x) => ({ ...x })),
      ...(k.optional ? { optional: true } : {}),
    })),
  };
}
