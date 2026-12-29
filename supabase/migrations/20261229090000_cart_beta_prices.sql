-- Cart beta: what things cost, where, and how each store is sent its list.
--
-- Three small tables, all additive. Nothing the current grocery page reads or
-- writes is touched, so running this cannot change how it behaves.

-- One price seen for one item at one store on one day.
--
-- The amount is stored in a base unit (g, ml, each) beside the price paid,
-- because that is the only form in which a 400 g pack and a 5 lb bag can be
-- compared. 'pack' is for a pack whose size nobody has said: it can be shown,
-- but never worked into what a given amount would cost.
CREATE TABLE IF NOT EXISTS public.item_prices (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid()
  , household_id uuid        NOT NULL REFERENCES public.households(id) ON DELETE CASCADE
  -- the name reduced to what "Tomatoes" and "Tomato" have in common
  , item_key     text        NOT NULL CHECK (char_length(item_key) BETWEEN 1 AND 120)
  , item_name    text        NOT NULL CHECK (char_length(item_name) BETWEEN 1 AND 120)
  -- what the till printed, so a wrong reading can be traced
  , printed_name text        NOT NULL DEFAULT ''
  , store        text        NOT NULL CHECK (char_length(store) BETWEEN 1 AND 80)
  , price        numeric     NOT NULL CHECK (price > 0 AND price < 100000)
  , base_qty     numeric     NOT NULL CHECK (base_qty > 0)
  , base_unit    text        NOT NULL CHECK (base_unit IN ('g', 'ml', 'each', 'pack'))
  -- true when sold by weight, so half of it can be bought; false for a pack
  , loose        boolean     NOT NULL DEFAULT false
  , seen_on      date        NOT NULL DEFAULT current_date
  , source       text        NOT NULL DEFAULT 'manual'
                             CHECK (source IN ('receipt', 'flyer', 'manual'))
  , created_by   uuid        DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL
  , created_at   timestamptz NOT NULL DEFAULT now()
  -- Scanning the same receipt twice corrects the price instead of doubling it.
  , UNIQUE (household_id, item_key, store, seen_on, base_unit)
);

CREATE INDEX IF NOT EXISTS item_prices_recent_idx
  ON public.item_prices (household_id, seen_on desc);

-- What the household has decided about an item: where it is always bought, and
-- which Walmart product it is.
CREATE TABLE IF NOT EXISTS public.cart_item_prefs (
    household_id      uuid        NOT NULL REFERENCES public.households(id) ON DELETE CASCADE
  , item_key          text        NOT NULL CHECK (char_length(item_key) BETWEEN 1 AND 120)
  , pinned_store      text
  , walmart_item_id   text        CHECK (walmart_item_id ~ '^[0-9]{3,20}$')
  , walmart_base_qty  numeric     CHECK (walmart_base_qty > 0)
  , walmart_base_unit text        CHECK (walmart_base_unit IN ('g', 'ml', 'each'))
  , updated_at        timestamptz NOT NULL DEFAULT now()
  , PRIMARY KEY (household_id, item_key)
);

-- Which stores to consider, and how much a second stop has to save.
CREATE TABLE IF NOT EXISTS public.cart_settings (
    household_id uuid        PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE
  -- [{ "name": "Patel Grocery", "enabled": true, "phone": "" }]
  , stores       jsonb       NOT NULL DEFAULT '[]'::jsonb
  , min_saving   numeric     NOT NULL DEFAULT 5 CHECK (min_saving >= 0)
  , updated_at   timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.item_prices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cart_item_prefs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cart_settings TO authenticated;
GRANT ALL ON public.item_prices, public.cart_item_prefs, public.cart_settings TO service_role;
REVOKE ALL ON public.item_prices, public.cart_item_prefs, public.cart_settings FROM anon;

ALTER TABLE public.item_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_item_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS item_prices_all ON public.item_prices;
CREATE POLICY item_prices_all ON public.item_prices
  FOR ALL TO authenticated
  USING (public.is_household_member(household_id))
  WITH CHECK (public.is_household_member(household_id));

DROP POLICY IF EXISTS cart_item_prefs_all ON public.cart_item_prefs;
CREATE POLICY cart_item_prefs_all ON public.cart_item_prefs
  FOR ALL TO authenticated
  USING (public.is_household_member(household_id))
  WITH CHECK (public.is_household_member(household_id));

DROP POLICY IF EXISTS cart_settings_all ON public.cart_settings;
CREATE POLICY cart_settings_all ON public.cart_settings
  FOR ALL TO authenticated
  USING (public.is_household_member(household_id))
  WITH CHECK (public.is_household_member(household_id));
