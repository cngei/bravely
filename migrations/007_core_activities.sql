-- The two initial skills become three activities each, without colour, and their PDFs belong to
-- one activity.
--
--   forms.color        nullable: an initial skill's activities have none
--   skills.form_ids    of a troop skill: exactly three, padded or trimmed
--   skills.documents   of a troop skill: each entry gains "activity", existing ones go to 1
--
-- Recolouring a form in place is safe although forms are immutable by id: the colour is only a
-- label, and no proof of an initial skill had been approved when this ran. A trimmed form is
-- retired the usual way, by leaving form_ids, so a proof that answered it can still be read.
ALTER TABLE forms ALTER COLUMN color DROP NOT NULL;

DO $$
DECLARE
  k record;
  kept jsonb;
  i int;
  new_id text;
BEGIN
  FOR k IN SELECT id, revision, form_ids FROM skills WHERE scope = 'troop' LOOP
    SELECT coalesce(jsonb_agg(value ORDER BY ordinality), '[]'::jsonb) INTO kept
      FROM jsonb_array_elements(k.form_ids) WITH ORDINALITY WHERE ordinality <= 3;
    UPDATE forms SET color = NULL WHERE id IN (SELECT jsonb_array_elements_text(kept));
    FOR i IN jsonb_array_length(kept) .. 2 LOOP
      new_id := k.id || ':core:r' || k.revision || ':' || i;
      INSERT INTO forms (id, skill_id, color, body) VALUES (
        new_id, k.id, NULL,
        jsonb_build_object(
          'title', 'Attività ' || (i + 1),
          'fields', jsonb_build_array(jsonb_build_object(
            'id', 'description',
            'label', 'Descrivi brevemente la prova svolta',
            'type', 'text',
            'required', true))))
      ON CONFLICT (id) DO NOTHING;
      kept := kept || to_jsonb(new_id);
    END LOOP;
    UPDATE skills SET form_ids = kept WHERE id = k.id;
  END LOOP;
END $$;

UPDATE skills
  SET documents = (
    SELECT jsonb_agg(CASE WHEN d ? 'activity' THEN d ELSE d || '{"activity": 1}'::jsonb END
                     ORDER BY ordinality)
      FROM jsonb_array_elements(documents) WITH ORDINALITY AS t(d, ordinality))
  WHERE scope = 'troop' AND jsonb_array_length(documents) > 0;
