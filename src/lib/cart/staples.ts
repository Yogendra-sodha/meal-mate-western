import type { Category, InventoryItem } from "@/lib/types";

import { itemKey } from "./names";
import { purchaseHistory } from "./history";
import { type Nudge, type PastBuy, restockNudges } from "./nudges";
import { daysBetween, type PriceRecord } from "./split";

/**
 * Marks a pantry row as a staple: something kept at home, that is either there
 * or finished.
 *
 * Kept in the pantry table with a unit of its own rather than in a new one.
 * The grocery list deducts stock by name and unit together, and no recipe
 * measures anything in this unit, so a staple can never be mistaken for an
 * amount to take off the list.
 */
export const STAPLE_UNIT = "staple";

export const isStaple = (item: InventoryItem) => item.unit === STAPLE_UNIT;
export const isOut = (item: InventoryItem) => item.qty <= 0;

/** Offered when choosing staples. Fresh food is left out: it never lasts long enough to track. */
export const SUGGESTED_STAPLES: { name: string; category: Category }[] = [
  { name: "Atta", category: "grains" },
  { name: "Basmati rice", category: "grains" },
  { name: "Toor dal", category: "grains" },
  { name: "Moong dal", category: "grains" },
  { name: "Chana dal", category: "grains" },
  { name: "Besan", category: "grains" },
  { name: "Cooking oil", category: "pantry" },
  { name: "Ghee", category: "dairy" },
  { name: "Butter", category: "dairy" },
  { name: "Sugar", category: "pantry" },
  { name: "Salt", category: "spices" },
  { name: "Tea bags", category: "pantry" },
  { name: "Turmeric", category: "spices" },
  { name: "Red chilli powder", category: "spices" },
  { name: "Cumin seeds", category: "spices" },
  { name: "Mustard seeds", category: "spices" },
  { name: "Garam masala", category: "spices" },
  { name: "Coriander-cumin powder", category: "spices" },
];

/** Every purchase known of, from filed shops and receipts, each counted once. */
export function habitBuys(past: PastBuy[], prices: PriceRecord[]): PastBuy[] {
  const category = new Map<string, string>();
  for (const trip of past) for (const i of trip.items) category.set(itemKey(i.name), i.category);
  return purchaseHistory(past, prices).flatMap((item) =>
    item.buys.map((buy) => ({
      doneOn: buy.on,
      store: buy.store,
      items: [
        {
          name: item.name,
          // Off a receipt all that is certain is that a pack or more was bought.
          qty: buy.qty || buy.paid?.count || 1,
          unit: buy.qty ? (buy.unit ?? "") : "pack",
          category: category.get(item.key) ?? "pantry",
        },
      ],
    })),
  );
}

/**
 * Staples that have usually been bought again by now.
 *
 * Saying "still have it" touches the row, and holds the question off for half
 * the usual gap, so a slow month is asked about twice and not every day.
 */
export function dueStaples(
  staples: InventoryItem[],
  buys: PastBuy[],
  today: string,
): { item: InventoryItem; nudge: Nudge & { kind: "restock" } }[] {
  const nudges = new Map(
    restockNudges(buys, new Set(), today).flatMap((n) =>
      n.kind === "restock" ? [[itemKey(n.name), n] as const] : [],
    ),
  );
  return staples.flatMap((item) => {
    const nudge = nudges.get(itemKey(item.name));
    if (!nudge || isOut(item)) return [];
    const quiet = item.updatedAt ? daysBetween(item.updatedAt.slice(0, 10), today) : Infinity;
    return quiet >= Math.max(5, nudge.everyDays / 2) ? [{ item, nudge }] : [];
  });
}
