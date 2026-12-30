-- How many of a thing were bought at that price.
--
-- The price is of one pack, so five jars of sauce and one jar looked the same.
-- Existing rows become one, which is what they were being shown as.
ALTER TABLE public.item_prices
  ADD COLUMN IF NOT EXISTS pack_count integer NOT NULL DEFAULT 1
    CHECK (pack_count BETWEEN 1 AND 999);
