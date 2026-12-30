import type { Category, InventoryItem } from "@/lib/types";

import { itemKey } from "./names";
import { type Buy, purchaseHistory } from "./history";
import { type Nudge, type PastBuy, restockNudges } from "./nudges";
import { daysBetween, type PriceRecord } from "./split";
import { listAmount, toBase } from "./units";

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

/**
 * How much a purchase was, in a unit that prices can be compared in.
 *
 * The receipt's weight first, then an amount from the list that measures
 * something. "A pack" is the last resort: it cannot be costed, so an item added
 * back as one could not be matched to its own prices.
 */
function amountBought({ paid, qty, unit }: Buy): { qty: number; unit: string } {
  if (paid && paid.baseUnit !== "pack")
    return listAmount({
      qty: paid.baseQty * (paid.loose ? 1 : paid.count),
      unit: paid.baseUnit,
    });
  if (qty && unit && toBase(qty, unit)) return { qty, unit };
  return { qty: paid?.count ?? 1, unit: "pack" };
}

/** What to add when an item is finished: as much as the last time it was measured. */
export function usualAmount(buys: PastBuy[], name: string): { qty: number; unit: string } {
  const key = itemKey(name);
  const mine = buys
    .filter((b) => itemKey(b.items[0]!.name) === key)
    .sort((a, b) => b.doneOn.localeCompare(a.doneOn))
    .map((b) => b.items[0]!);
  const { qty, unit } = mine.find((i) => i.unit !== "pack") ?? mine[0] ?? { qty: 1, unit: "pack" };
  return { qty, unit };
}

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
          ...amountBought(buy),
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
