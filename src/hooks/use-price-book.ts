import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { itemKey, storeName } from "@/lib/cart/names";
import type { PastBuy } from "@/lib/cart/nudges";
import type { PriceRecord } from "@/lib/cart/split";
import type { Amount, BaseUnit } from "@/lib/cart/units";
import type { WalmartMatch } from "@/lib/cart/walmart-results";
import { toISODate } from "@/lib/planning";

export const CART_MIGRATION = "20261229090000_cart_beta_prices.sql";

const COUNT_MIGRATION = "20261230090000_item_price_count.sql";

export interface StoreSetting {
  name: string;
  enabled: boolean;
  /** WhatsApp number a list can be sent to, or "" */
  phone: string;
}

export interface ItemPref {
  pinnedStore?: string | undefined;
  walmartId?: string | undefined;
  walmartPack?: Amount | undefined;
}

export interface NewPrice {
  name: string;
  printedName?: string;
  store: string;
  price: number;
  amount: Amount;
  loose: boolean;
  /** how many were bought, when more than one */
  count?: number;
  source: "receipt" | "flyer" | "manual";
  /** when it was seen, for anything but today */
  seenOn?: string;
}

export interface WalmartPick {
  name: string;
  match: WalmartMatch;
  size: Amount | null;
}

export function toPrice({ name, match, size }: WalmartPick): NewPrice {
  return {
    name,
    printedName: match.title,
    store: "Walmart",
    price: match.price,
    amount: size ?? { qty: 1, unit: "pack" },
    loose: false,
    // Advertised rather than paid, the same as a price off a flyer.
    source: "flyer",
  };
}

/** Ids of size-less prices that a sized one replaces: same item, store, day and price. */
function unsizedTwins(
  prices: PriceRecord[],
  sized: { item_name: string; store: string; price: number; seen_on: string }[],
): string[] {
  return prices
    .filter(
      (p) =>
        p.baseUnit === "pack" &&
        sized.some(
          (s) =>
            s.store === p.store &&
            s.seen_on === p.seenOn &&
            s.price === p.price &&
            itemKey(s.item_name) === p.itemKey,
        ),
    )
    .map((p) => p.id);
}

const DEFAULT_STORES: StoreSetting[] = [
  "Patel Grocery",
  "JFK Grocery",
  "Walmart",
  "ShopRite",
  "Stop and Shop",
].map((name) => ({ name, enabled: true, phone: "" }));

const DEFAULT_MIN_SAVING = 5;

interface Book {
  /** true until the migration is run: the app deploys before it */
  missing: boolean;
  prices: PriceRecord[];
  prefs: Record<string, ItemPref>;
  stores: StoreSetting[];
  minSaving: number;
  past: PastBuy[];
}

const EMPTY: Book = {
  missing: false,
  prices: [],
  prefs: {},
  stores: DEFAULT_STORES,
  minSaving: DEFAULT_MIN_SAVING,
  past: [],
};

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the table|schema cache/i.test(error.message ?? "")
  );
}

function readStores(raw: unknown): StoreSetting[] {
  if (!Array.isArray(raw)) return DEFAULT_STORES;
  const stores = raw.flatMap((s: unknown) => {
    const { name, enabled, phone } = (s ?? {}) as Partial<StoreSetting>;
    return typeof name === "string" && name
      ? [{ name, enabled: enabled !== false, phone: typeof phone === "string" ? phone : "" }]
      : [];
  });
  return stores.length ? stores : DEFAULT_STORES;
}

async function loadBook(householdId: string): Promise<Book> {
  const [prices, prefs, settings, trips] = await Promise.all([
    supabase
      .from("item_prices")
      .select("*")
      .eq("household_id", householdId)
      .order("seen_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("cart_item_prefs").select("*").eq("household_id", householdId),
    supabase.from("cart_settings").select("*").eq("household_id", householdId).maybeSingle(),
    // More than the store keeps in hand: a monthly habit takes months to show.
    supabase
      .from("shopping_trips")
      .select("done_on, store, total, items")
      .eq("household_id", householdId)
      .order("done_on", { ascending: false })
      .limit(80),
  ]);

  const past: PastBuy[] = (trips.data ?? []).map((t) => ({
    doneOn: t.done_on,
    ...(t.store ? { store: storeName(t.store) } : {}),
    ...(t.total !== null ? { total: Number(t.total) } : {}),
    items: (t.items ?? []) as unknown as PastBuy["items"],
  }));

  const errors = [prices.error, prefs.error, settings.error].filter((e) => e !== null);
  if (errors.some(isMissingTable)) return { ...EMPTY, missing: true, past };
  const error = errors[0] ?? trips.error;
  if (error) throw new Error(error.message);

  return {
    missing: false,
    past,
    prices: (prices.data ?? []).map((p) => ({
      id: p.id,
      // Worked out afresh, so a name the app learns later also finds the prices
      // saved before it knew.
      itemKey: itemKey(p.item_name),
      itemName: p.item_name,
      printedName: p.printed_name,
      store: p.store,
      price: Number(p.price),
      baseQty: Number(p.base_qty),
      baseUnit: p.base_unit as BaseUnit,
      loose: p.loose,
      // Absent until its migration is run.
      count: Number(p.pack_count ?? 1),
      seenOn: p.seen_on,
      source: p.source,
    })),
    prefs: Object.fromEntries(
      (prefs.data ?? []).map((p) => [
        p.item_key,
        {
          pinnedStore: p.pinned_store ?? undefined,
          walmartId: p.walmart_item_id ?? undefined,
          walmartPack:
            p.walmart_base_qty !== null && p.walmart_base_unit !== null
              ? { qty: Number(p.walmart_base_qty), unit: p.walmart_base_unit as BaseUnit }
              : undefined,
        } satisfies ItemPref,
      ]),
    ),
    stores: readStores(settings.data?.stores),
    minSaving: Number(settings.data?.min_saving ?? DEFAULT_MIN_SAVING),
  };
}

/**
 * The household's prices, store choices and past shops, for the cart beta.
 *
 * Kept out of the main store because only one page wants it, and that store
 * loads everything it holds at sign-in.
 */
export function usePriceBook() {
  const { household } = useAuth();
  const hid = household?.id;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["price-book", hid],
    queryFn: () => loadBook(hid!),
    enabled: !!hid,
  });

  const settle = useCallback(
    async (error: { message: string; code?: string } | null, what: string) => {
      if (error) {
        console.error(`[cart] could not save ${what}:`, error.message);
        toast.error(
          isMissingTable(error)
            ? `Could not save ${what}: the database update has not been run yet`
            : `Could not save ${what}`,
        );
        return false;
      }
      await client.invalidateQueries({ queryKey: ["price-book", hid] });
      return true;
    },
    [client, hid],
  );

  const prefs = query.data?.prefs;
  const known = query.data?.prices;

  const savePrices = useCallback(
    async (entries: NewPrice[]) => {
      if (!hid) return false;
      const today = toISODate(new Date());
      // One row per item, store, day and kind of unit. Two sizes of one
      // thing on one receipt keep the better value of the two; sending both
      // would make Postgres refuse the whole batch.
      const rows = new Map<string, ReturnType<typeof toRow>>();
      const toRow = (e: NewPrice) => ({
        household_id: hid,
        item_key: itemKey(e.name),
        item_name: e.name.trim().slice(0, 120),
        printed_name: e.printedName ?? "",
        store: storeName(e.store),
        price: e.price,
        base_qty: e.amount.qty,
        base_unit: e.amount.unit,
        loose: e.loose,
        pack_count: e.count ?? 1,
        seen_on: e.seenOn ?? today,
        source: e.source,
      });
      for (const e of entries) {
        const row = toRow(e);
        const id = `${row.item_key}|${row.store}|${row.base_unit}|${row.seen_on}`;
        const held = rows.get(id);
        // The same pack twice, under two names until just now, is two of it.
        if (held && held.price === row.price && held.base_qty === row.base_qty)
          held.pack_count += row.pack_count;
        else if (!held || row.price / row.base_qty < held.price / held.base_qty) rows.set(id, row);
      }
      const onConflict = "household_id,item_key,store,seen_on,base_unit";
      let { error } = await supabase.from("item_prices").upsert([...rows.values()], { onConflict });
      if (error?.code === "PGRST204" && error.message.includes("pack_count")) {
        // The app deploys before the migration is run. The prices are worth
        // keeping without their quantities, but not without saying so.
        ({ error } = await supabase.from("item_prices").upsert(
          [...rows.values()].map(({ pack_count: _, ...row }) => row),
          { onConflict },
        ));
        if (!error && [...rows.values()].some((r) => r.pack_count > 1))
          toast.warning(`Quantities were not kept: run ${COUNT_MIGRATION} in Supabase first`);
      }
      if (error) return settle(error, "the prices");
      // The same purchase saved earlier without its size, now that it has one.
      const replaced = unsizedTwins(
        known ?? [],
        [...rows.values()].filter((r) => r.base_unit !== "pack"),
      );
      if (!replaced.length) return settle(null, "the prices");
      const { error: tidy } = await supabase
        .from("item_prices")
        .delete()
        .eq("household_id", hid)
        .in("id", replaced);
      return settle(tidy, "the prices");
    },
    [hid, settle, known],
  );

  const actions = useMemo(
    () => ({
      savePrices,
      /** gives prices saved without a pack size the size they were missing */
      saveSizes: async (sized: { price: PriceRecord; amount: Amount }[]) => {
        const results = await Promise.all(
          sized.map(async ({ price, amount }) => {
            const { error } = await supabase
              .from("item_prices")
              .update({ base_qty: amount.qty, base_unit: amount.unit })
              .eq("id", price.id);
            // That day's price is already there with its size: a second scan of
            // the receipt beat this to it, and this copy has nothing to add.
            if (error?.code !== "23505") return error;
            return (await supabase.from("item_prices").delete().eq("id", price.id)).error;
          }),
        );
        return settle(results.find((e) => e !== null) ?? null, "the sizes");
      },
      removePrice: async (id: string) => {
        const { error } = await supabase.from("item_prices").delete().eq("id", id);
        return settle(error, "that change");
      },
      savePref: async (key: string, pref: ItemPref) => {
        if (!hid) return false;
        const { error } = await supabase.from("cart_item_prefs").upsert({
          household_id: hid,
          item_key: key,
          pinned_store: pref.pinnedStore ?? null,
          walmart_item_id: pref.walmartId ?? null,
          walmart_base_qty: pref.walmartPack?.qty ?? null,
          walmart_base_unit: pref.walmartPack?.unit ?? null,
          updated_at: new Date().toISOString(),
        });
        return settle(error, "that choice");
      },
      /**
       * Remembers which Walmart product each item is, and its price.
       *
       * Where an item changes product, the looked-up prices of the old one go:
       * kept, they would read as this one having gone up or down.
       */
      saveWalmartPicks: async (picks: WalmartPick[]) => {
        if (!hid || !picks.length) return false;
        const { error } = await supabase.from("cart_item_prefs").upsert(
          picks.map((p) => ({
            household_id: hid,
            item_key: itemKey(p.name),
            walmart_item_id: p.match.id,
            walmart_base_qty: p.size?.qty ?? null,
            walmart_base_unit: p.size?.unit ?? null,
            updated_at: new Date().toISOString(),
          })),
        );
        if (error) return settle(error, "the Walmart products");
        const changed = picks
          .map((p) => ({ key: itemKey(p.name), id: p.match.id }))
          .filter(({ key, id }) => prefs?.[key]?.walmartId && prefs[key].walmartId !== id)
          .map(({ key }) => key);
        if (changed.length) {
          const { error: stale } = await supabase
            .from("item_prices")
            .delete()
            .eq("household_id", hid)
            .eq("store", "Walmart")
            .eq("source", "flyer")
            .in("item_key", changed);
          if (stale) return settle(stale, "the new Walmart price");
        }
        return savePrices(picks.map(toPrice));
      },
      saveSettings: async (stores: StoreSetting[], minSaving: number) => {
        if (!hid) return false;
        const { error } = await supabase.from("cart_settings").upsert({
          household_id: hid,
          stores: stores.map((s) => ({ ...s })),
          min_saving: minSaving,
          updated_at: new Date().toISOString(),
        });
        return settle(error, "the stores");
      },
    }),
    [hid, settle, savePrices, prefs],
  );

  return {
    ...(query.data ?? EMPTY),
    ...actions,
    loading: query.isPending,
    failed: query.isError,
    retry: () => void query.refetch(),
  };
}

export type PriceBook = ReturnType<typeof usePriceBook>;
