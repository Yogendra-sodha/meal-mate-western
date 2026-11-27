-- Notes on a recipe, kept for next time it is cooked.
--
-- A list rather than one text field: different people cook the same dish on
-- different days, and "less salt" from one week should not be overwritten by
-- "soak the dal overnight" from another. Each note keeps who wrote it and when.
--
-- Keyed by recipe_ref (the recipe's slug), like favourites and ratings, so a
-- note can sit on a built-in recipe without the recipe first being copied
-- into the household.

CREATE TABLE IF NOT EXISTS public.recipe_notes (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid()
  , household_id uuid        NOT NULL REFERENCES public.households(id) ON DELETE CASCADE
  , recipe_ref   text        NOT NULL
  , body         text        NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000)
  , created_by   uuid        DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL
  , created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS recipe_notes_recipe_idx
  ON public.recipe_notes (household_id, recipe_ref, created_at desc);

GRANT SELECT, INSERT, DELETE ON public.recipe_notes TO authenticated;
GRANT ALL ON public.recipe_notes TO service_role;
REVOKE ALL ON public.recipe_notes FROM anon;

ALTER TABLE public.recipe_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recipe_notes_read" ON public.recipe_notes;
CREATE POLICY "recipe_notes_read" ON public.recipe_notes FOR SELECT TO authenticated
  USING (public.is_household_member(household_id));

-- A note is always written as yourself.
DROP POLICY IF EXISTS "recipe_notes_write" ON public.recipe_notes;
CREATE POLICY "recipe_notes_write" ON public.recipe_notes FOR INSERT TO authenticated
  WITH CHECK (public.is_household_member(household_id) AND created_by = auth.uid());

-- Anyone in the house may clear a note, the same as anyone may edit a recipe:
-- a tip that no longer applies should not wait for whoever wrote it.
DROP POLICY IF EXISTS "recipe_notes_remove" ON public.recipe_notes;
CREATE POLICY "recipe_notes_remove" ON public.recipe_notes FOR DELETE TO authenticated
  USING (public.is_household_member(household_id));
