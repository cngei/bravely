import { z } from 'zod';
import type { Skill, SkillDraft } from './model';
const id = z.string().min(1).max(150);
const label = z.string().trim().min(1).max(300);
const field = z
  .object({
    id,
    label,
    type: z.enum(['text', 'file']),
    required: z.boolean(),
    minFiles: z.number().int().min(1).max(10).optional(),
    maxFiles: z.number().int().min(1).max(10).optional(),
  })
  .strict();
const form = z
  .object({
    color: z.enum(['blue', 'amber']).optional(),
    title: label,
    fields: z.array(field).min(1).max(50),
  })
  .strict();
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('createPatrol'), troopId: id, name: label }).strict(),
  z.object({ type: z.literal('assignExplorer'), personId: id, patrolId: id }).strict(),
  z
    .object({
      type: z.literal('saveSkill'),
      skill: z
        .object({
          id,
          title: label,
          description: z.string().max(10000),
          scope: z.enum(['troop', 'patrol']),
          prerequisites: z.array(id).max(100),
          forms: z.array(form).min(1).max(8),
          public: z.boolean(),
          optional: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z.object({ type: z.literal('deleteSkill'), skillId: id }).strict(),
  z
    .object({
      type: z.literal('saveAchievements'),
      achievements: z
        .array(
          z.object({ id, title: label, threshold: z.number().int().min(1).max(10000) }).strict(),
        )
        .max(100),
    })
    .strict(),
  z.object({ type: z.literal('createTroop'), name: label }).strict(),
  z.object({ type: z.literal('joinPatrol'), patrolId: id }).strict(),
  z.object({ type: z.literal('publishEvidence'), evidenceId: id }).strict(),
  z.object({ type: z.literal('confirmAssignment'), personId: id }).strict(),
  // Removes the reference only. Attaching is not a command: it goes through POST /api/skill-docs,
  // which writes the bytes itself — a command could point `document` at any file id, including a
  // patrol's attachments, and sidestep canReadUpload.
  z.object({ type: z.literal('removeSkillDocument'), skillId: id, documentId: id }).strict(),
  z
    .object({
      type: z.literal('saveExternalUser'),
      user: z
        .object({
          subject: id,
          name: label,
          role: z.enum(['explorer', 'leader']),
          troopIds: z.array(id).min(1).max(50),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('startSkill'),
      skillId: id,
      targetId: id,
      // Only on an initial skill, which has one proof per activity.
      activity: z.number().int().min(1).max(10).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('submitEvidence'),
      skillId: id,
      targetId: id,
      /** Which of the skill's current forms was answered. An id, not a colour: a skill can offer
          several forms of the same colour, and the colour is only a label. */
      formId: id,
      answers: z.record(z.string(), z.union([z.string().max(20000), z.array(z.string()).max(10)])),
      /** Free text for the reviewer, outside the form's questions. Optional. */
      comment: z.string().trim().max(5000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('reviewEvidence'),
      evidenceId: id,
      decision: z.enum(['approve', 'reject']),
      reason: z.string().trim().max(5000).optional(),
    })
    .strict(),
]);
export type Command = z.infer<typeof commandSchema>;

// Which commands still have to serialize against each other, now that the domain lives in tables
// instead of one row whose lock serialized everything.
//
// Only two need it, and both for the same reason: they enforce an invariant that spans rows and
// that the schema cannot express, so two concurrent runs can each be valid alone and invalid
// together.
//   createPatrol  the duplicate-name check is case-insensitive per troop, in application code.
//   saveSkill     validateGraph() checks the whole DAG and the "exactly two initial skills" rule;
//                 two concurrent saves could compose a cycle neither of them sees.
//   deleteSkill   same graph as saveSkill: a concurrent save could make the deleted skill a
//                 prerequisite, or a concurrent start could give it its first proof, after the
//                 checks here ran.
//   removeSkillDocument  not an invariant but a lost update: saveSkill rewrites the whole skill
//                 row, document included, from the state it loaded. Unserialized, a save racing a
//                 removal (or an upload in POST /api/skill-docs, which locks for the same reason)
//                 would write the stale document back.
//
// Everything else is safe to run concurrently:
//   startSkill / submitEvidence  UNIQUE (skill_id, target_id, activity) enforces one proof per target
//                 (per activity on an initial skill),
//                 which is precisely what the global lock was protecting. A submission racing a
//                 revoked prerequisite is still caught, because reviewEvidence re-checks them
//                 before approving.
//   assignExplorer / saveAchievements / saveExternalUser  single-row outcomes
//                 where two racing writers want the same end state or the later one legitimately
//                 wins — a human race, not a corrupted invariant.
//   createTroop   a fresh uuid cannot collide.
//   confirmAssignment  clears one flag on one row; two leaders confirming want the same outcome.
//
// publishEvidence and reviewEvidence are serialized together, and not for an invariant: save()
// rewrites the whole evidence row from the state it loaded, and nothing takes a row lock. A
// revocation racing a publication could otherwise commit first and then be overwritten by the
// publication's stale "approved" — a proof revoked by a leader, readable by every patrol. Reviews
// are rare enough that the lock costs nothing.
//
// joinPatrol is serialized although no schema-inexpressible invariant is at stake: it reads
// people and patrols to decide, and it is rare enough that the lock costs nothing.
const SERIALIZED = new Set<Command['type']>([
  'createPatrol',
  'saveSkill',
  'deleteSkill',
  'removeSkillDocument',
  'joinPatrol',
  'publishEvidence',
  'reviewEvidence',
]);
export const needsGlobalLock = (command: Command) => SERIALIZED.has(command.type);

// The editable part of a skill, shaped for saveSkill. `revision`, the form ids and `documents` are
// assigned by the server and rejected by the strict schema, so they are dropped here. Nothing is
// lost: saveSkill gives an unchanged form back its previous id and keeps the existing documents.
export function skillDraftOf(skill: Skill): SkillDraft {
  const { revision: _revision, documents: _documents, forms, ...payload } = skill;
  return {
    ...payload,
    forms: forms.map(({ id: _formId, skillId: _skillId, ...form }) => form),
  };
}
