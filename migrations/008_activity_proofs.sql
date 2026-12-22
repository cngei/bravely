-- Each activity of an initial skill gets its own proof.
--
--   evidence.activity   1 to 3 on an initial skill, 0 on a patrol skill
--   unique key          (skill_id, target_id, activity) instead of (skill_id, target_id)
--
-- 0 rather than NULL for «no activity»: Postgres treats NULLs as distinct in a unique key, so with
-- NULL two proofs of the same patrol skill for the same patrol would both be accepted.
--
-- An existing proof of an initial skill takes the activity of the form it answered (its position
-- in the skill's form_ids), or 1 if that form has since been retired or the proof never chose one.
ALTER TABLE evidence ADD COLUMN IF NOT EXISTS activity integer NOT NULL DEFAULT 0;

UPDATE evidence e
  SET activity = coalesce(
    (SELECT t.ordinality
       FROM skills k, jsonb_array_elements_text(k.form_ids) WITH ORDINALITY AS t(form_id, ordinality)
      WHERE k.id = e.skill_id AND t.form_id = e.form_id),
    1)
  WHERE e.target_type = 'troop' AND e.activity = 0;

ALTER TABLE evidence DROP CONSTRAINT IF EXISTS evidence_skill_id_target_id_key;
ALTER TABLE evidence ADD CONSTRAINT evidence_skill_id_target_id_activity_key
  UNIQUE (skill_id, target_id, activity);
