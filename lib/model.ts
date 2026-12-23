export type Role = 'explorer' | 'leader' | 'admin';
export interface Actor {
  id: string;
  name: string;
  role: Role;
  troopIds: string[];
  explorerTroopIds: string[];
}
export interface Troop {
  id: string;
  name: string;
  source: 'cngei' | 'external';
}
export interface Person {
  id: string;
  name: string;
  troopId: string;
  patrolId?: string;
  /** Joined a patrol on their own. Effective at once, but a leader still has to confirm it;
      confirming or reassigning clears it. Absent rather than false, like every optional here. */
  selfAssigned?: boolean;
}
export interface ExternalUser {
  subject: string;
  name: string;
  role: 'explorer' | 'leader';
  troopIds: string[];
}
export interface Patrol {
  id: string;
  name: string;
  troopId: string;
}
export interface Field {
  id: string;
  label: string;
  type: 'text' | 'file';
  required: boolean;
  minFiles?: number;
  maxFiles?: number;
}
// Immutable by id. Editing the questions mints a new id and retires the old form into
// State.retiredForms, so a proof that points at the old one keeps the questions it answered.
// This is what replaced Evidence.formSnapshot, which copied the whole form into every proof.
export interface SkillForm {
  id: string;
  /** Carried explicitly rather than parsed out of the id: retired forms outlive their place in
      Skill.forms and still have to say which skill they belong to. */
  skillId: string;
  /** Blue or amber on a patrol skill. Absent on the activities of an initial skill, which have
      no colour: there they are not alternatives but steps, each with its own proof. */
  color?: 'blue' | 'amber';
  title: string;
  fields: Field[];
}
// What a caller submits: ids are the domain's to mint, because minting one is what decides
// whether a proof keeps answering the old questions or the new ones. Matches the shape
// commandSchema accepts for saveSkill.
export type SkillFormDraft = Omit<SkillForm, 'id' | 'skillId'>;
/** A skill as submitted: no revision (the domain bumps it), no form ids (the domain mints them)
    and no documents (uploaded on their own, see POST /api/skill-docs). */
export type SkillDraft = Omit<Skill, 'revision' | 'forms' | 'documents'> & {
  forms: SkillFormDraft[];
};
export interface Skill {
  id: string;
  title: string;
  description: string;
  scope: 'troop' | 'patrol';
  prerequisites: string[];
  forms: SkillForm[];
  public: boolean;
  revision: number;
  /** Explanatory PDFs in upload order, bytes in `files`. Server-assigned: saveSkill must carry
      them forward, because the admin form never sends them back. */
  documents: SkillDocument[];
  /** An optional troop proof, like the launch: one colourless activity, available at once, never
      a prerequisite and never counted towards achievements. Always troop-scoped. */
  optional?: boolean;
}
export interface SkillDocument {
  id: string;
  name: string;
  size: number;
  /** On an initial skill, the activity (1 to CORE_ACTIVITIES) the PDF explains. Absent on a
      patrol skill, whose PDFs explain the whole skill. */
  activity?: number;
}

/** Every initial skill has exactly this many activities, in fixed positions 1, 2, 3. */
export const CORE_ACTIVITIES = 3;
/** Approved activities of each initial skill that unlock the patrol skills, and that make the
    initial skill count as earned. Whether «earned» should need all of them is still open. */
export const CORE_ACTIVITIES_REQUIRED = 2;

/** One of the two initial skills, as opposed to an optional troop proof or a patrol skill. */
export const isCore = (skill: Pick<Skill, 'scope' | 'optional'>) =>
  skill.scope === 'troop' && !skill.optional;
/** Activities a troop skill has, and how many must be approved to earn it. */
export const activityRule = (skill: Pick<Skill, 'optional'>) =>
  skill.optional
    ? { count: 1, required: 1 }
    : { count: CORE_ACTIVITIES, required: CORE_ACTIVITIES_REQUIRED };

export interface ActivityState {
  activity: number;
  status?: Evidence['status'];
  reason?: string;
}
/**
 * Where an initial skill stands for one troop, from that troop's proofs of it: each activity's own
 * state, how many are approved, and one overall status. Until enough are approved the overall
 * status is the most urgent activity's: waiting for review, then rejected, then begun.
 * Shared by the domain and the pages, so they never disagree on what "completed" means.
 */
export function summariseActivities(
  proofs: Pick<Evidence, 'activity' | 'status' | 'reason'>[],
  rule: { count: number; required: number } = activityRule({}),
): { activities: ActivityState[]; approved: number; status: string } {
  const activities = Array.from({ length: rule.count }, (_, i) => {
    const proof = proofs.find((p) => p.activity === i + 1);
    return {
      activity: i + 1,
      ...(proof ? { status: proof.status } : {}),
      ...(proof?.status === 'rejected' && proof.reason ? { reason: proof.reason } : {}),
    };
  });
  const approved = activities.filter((a) => a.status === 'approved').length;
  const status =
    approved >= rule.required
      ? 'completed'
      : ((['pending', 'rejected', 'started', 'approved'] as const).find((s) =>
          activities.some((a) => a.status === s),
        ) ?? 'available');
  return { activities, approved, status };
}
export interface Evidence {
  id: string;
  skillId: string;
  targetId: string;
  targetType: 'troop' | 'patrol';
  /** On an initial skill, which activity (1 to CORE_ACTIVITIES) this proof is for: each has its
      own. Absent on a patrol skill, which has one proof per patrol. */
  activity?: number;
  startedAt: string;
  submittedAt?: string;
  submittedBy?: string;
  /** The exact form answered. Absent while 'started': no path chosen yet. Replaces formSnapshot,
      skillRevision and color — the first two by reference, the third because a form knows its own
      colour. */
  formId?: string;
  answers?: Record<string, string | string[]>;
  status: 'started' | 'pending' | 'approved' | 'rejected';
  reason?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  /** Free text from the patrol to the reviewer, outside the form's questions. */
  comment?: string;
  /** The second, explicit pass that opens approved documentation to other patrols. Only
      meaningful on a public skill. */
  publishedAt?: string;
  publishedBy?: string;
}
// history[] is deliberately gone. It was append-only, never read by any rule, and duplicated
// what the columns above already say: who submitted, who decided, when, and why. All it added
// were the earlier rounds of a resubmitted proof, which the team decided they do not need.
// Attachments from those rounds survive regardless — nothing deletes uploads or files.
export interface Upload {
  id: string;
  targetId: string;
  targetType: 'troop' | 'patrol';
  skillId: string;
  name: string;
  type: string;
  size: number;
  createdBy: string;
  createdAt: string;
}
export interface Achievement {
  id: string;
  title: string;
  threshold: number;
}
export interface State {
  troops: Troop[];
  people: Person[];
  externalUsers: ExternalUser[];
  patrols: Patrol[];
  skills: Skill[];
  /** Forms superseded by an edit, kept only so proofs submitted against them can still be read.
      Never offered to a patrol again — Skill.forms is what is on offer. */
  retiredForms: SkillForm[];
  evidence: Evidence[];
  uploads: Upload[];
  achievements: Achievement[];
}
// Form ids follow <skill>:<colour>:r<revision>:<index>, so the next edit of a form naturally lands
// on a new id rather than overwriting the one proofs point at. The index is the form's position
// among those of its colour: without it two blue forms minted in the same revision would collide
// on the primary key of `forms`. Ids minted before the index existed (<skill>:<colour>:r<n>) stay
// as they are — they are only ever looked up, never reconstructed.
// An activity of an initial skill has no colour and takes `core` in its place.
export const formId = (
  skillId: string,
  color: SkillForm['color'],
  revision: number,
  index: number,
) => `${skillId}:${color ?? 'core'}:r${revision}:${index}`;
/** Diff base for a first write: everything in a State, empty. */
export const emptyState = (): State => ({
  troops: [],
  people: [],
  externalUsers: [],
  patrols: [],
  skills: [],
  retiredForms: [],
  evidence: [],
  uploads: [],
  achievements: [],
});
export function initialState(): State {
  const activity = (skillId: string, index: number): SkillForm => ({
    id: formId(skillId, undefined, 1, index),
    skillId,
    title: `Attività ${index + 1}`,
    fields: [
      {
        id: 'description',
        label: 'Descrivi brevemente la prova svolta',
        type: 'text',
        required: true,
      },
    ],
  });
  return {
    troops: [],
    people: [],
    externalUsers: [],
    patrols: [],
    skills: [1, 2].map((n) => ({
      id: `initial-${n}`,
      title: `Skill iniziale di reparto ${n}`,
      description: 'Configurare titolo e prove dal pannello amministratore.',
      scope: 'troop' as const,
      prerequisites: [],
      forms: Array.from({ length: CORE_ACTIVITIES }, (_, i) => activity(`initial-${n}`, i)),
      public: false,
      revision: 1,
      documents: [],
    })),
    retiredForms: [],
    evidence: [],
    uploads: [],
    achievements: [
      { id: 'three', title: 'Spillette al campo nazionale', threshold: 3 },
      { id: 'ten', title: 'Stretta di mano con Luca Pennisi', threshold: 10 },
      { id: 'twenty', title: 'Autografo di Mariano', threshold: 20 },
    ],
  };
}
