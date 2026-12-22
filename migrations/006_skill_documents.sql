-- A skill can carry several explanatory PDFs instead of one.
--
--   skills.documents   [{id,name,size}, ...] in upload order, bytes in `files` as before
--
-- The existing PDF becomes the first entry. `document` is left in place, unread, so a pod still
-- running the previous release keeps working while the new one starts; a later migration can drop
-- it once no release reads it.
ALTER TABLE skills ADD COLUMN IF NOT EXISTS documents jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE skills SET documents = jsonb_build_array(document)
  WHERE document IS NOT NULL AND documents = '[]'::jsonb;
