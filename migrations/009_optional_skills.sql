-- An optional troop proof, like the launch: one colourless activity, available at once, never a
-- prerequisite and never counted towards achievements. Every existing skill is not optional.
ALTER TABLE skills ADD COLUMN IF NOT EXISTS optional boolean NOT NULL DEFAULT false;
