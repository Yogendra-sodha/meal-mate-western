import type { Amount, BaseUnit } from "./units";

export interface PriceRecord {
  id: string;
  itemKey: string;
  itemName: string;
  printedName: string;
  store: string;
  price: number;
  baseQty: number;
  baseUnit: BaseUnit;
  loose: boolean;
  /** how many were bought at that price */
  count: number;
  seenOn: string;
  source: string;
}

/** Past this, a price is still shown but marked as old. */
export const STALE_DAYS = 60;

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 864e5,
  );
}

/**
 * The newest price per store for one item, cheapest first.
 *
 * With `unit`, a store's newest price in that unit is preferred, because a
 * price per pack cannot answer what a kilo costs. A store with only the other
 * kind still appears, so the price is seen even where it cannot be compared.
 */
export function latestByStore(
  prices: PriceRecord[],
  key: string,
  unit?: BaseUnit | undefined,
): PriceRecord[] {
  const best = new Map<string, PriceRecord>();
  for (const p of prices) {
    if (p.itemKey !== key) continue;
    const held = best.get(p.store);
    if (!held) {
      best.set(p.store, p);
      continue;
    }
    const fits = !unit || p.baseUnit === unit;
    const heldFits = !unit || held.baseUnit === unit;
    if (fits !== heldFits ? fits : p.seenOn > held.seenOn) best.set(p.store, p);
  }
  return [...best.values()].sort((a, b) => {
    const mismatch = Number(!!unit && a.baseUnit !== unit) - Number(!!unit && b.baseUnit !== unit);
    return mismatch || a.price / a.baseQty - b.price / b.baseQty;
  });
}

/**
 * What the needed amount would cost at this price, or null when the two are
 * measured differently and no honest answer exists.
 *
 * A pack is bought whole: 5 g of turmeric costs the jar. The small allowance
 * stops 1 kg wanted from a 2.2 lb bag (998 g) costing two bags over nothing
 * but a rounding of units.
 */
export function costOf(need: Amount | null, price: PriceRecord): number | null {
  if (!need || need.unit !== price.baseUnit) return null;
  const times = need.qty / price.baseQty;
  if (price.loose) return price.price * times;
  return price.price * Math.max(1, Math.ceil(times - 0.05));
}

export interface SplitItem {
  id: string;
  key: string;
  need: Amount | null;
  pinned?: string | undefined;
  /** where it was last bought, which decides when no store has a price */
  usual?: string | undefined;
}

export interface Assignment {
  itemId: string;
  /** "" when neither a price nor a past shop says where to buy it */
  store: string;
  /** null when no price at this store can be worked out */
  cost: number | null;
}

export interface SplitPlan {
  stores: string[];
  assignments: Assignment[];
  /** estimated bill for the items that have a price at their store */
  total: number;
  priced: number;
  /** the total with unknown prices assumed dear, comparable between plans */
  score: number;
  /** what plans are ranked on: the score, plus a charge for breaking habits */
  rank: number;
}

/** A pound, a litre, or one: what stands in for an amount nobody has given. */
const NOMINAL: [BaseUnit, number][] = [
  ["g", 453.592],
  ["ml", 1000],
  ["each", 1],
];

/**
 * What a nominal amount costs at each store, for ranking stores on an item
 * whose own amount cannot be costed. In whichever unit most stores share.
 */
function ratesByStore(prices: PriceRecord[], key: string, stores: string[]): Map<string, number> {
  let best = new Map<string, number>();
  for (const [unit, amount] of NOMINAL) {
    const rates = new Map(
      latestByStore(prices, key, unit)
        .filter((p) => p.baseUnit === unit && stores.includes(p.store))
        .map((p) => [p.store, (p.price / p.baseQty) * amount]),
    );
    if (rates.size > best.size) best = rates;
  }
  return best;
}

/**
 * The best plan for each number of stops, one to three.
 *
 * Every plan has to account for the same items or their totals mean nothing
 * side by side. So where a plan's stores have no price for an item but some
 * other store does, it is counted at the dearest known price: a shop is never
 * made to look cheap by what is not known about it.
 *
 * An item nobody has a price for goes where it was last bought. Leaving that
 * store out is charged `minSaving` per item, so habit is worth a stop unless
 * prices say otherwise. With no past shop either it is left without a store:
 * putting it in one would read as advice there is nothing behind.
 */
export function planSplits(
  items: SplitItem[],
  stores: string[],
  prices: PriceRecord[],
  minSaving: number,
): SplitPlan[] {
  if (!items.length) return [];
  const pinned = [...new Set(items.map((i) => i.pinned).filter((s): s is string => !!s))];
  const all = [...new Set([...stores, ...pinned])];
  if (!all.length) return [];

  const costs = items.map((item) => {
    const byStore = new Map<string, number>();
    for (const p of latestByStore(prices, item.key, item.need?.unit)) {
      const cost = costOf(item.need, p);
      if (cost !== null && all.includes(p.store)) byStore.set(p.store, cost);
    }
    // "1 pack" cannot be costed, but a lower price per pound is still lower.
    return byStore.size
      ? { byStore, exact: true }
      : { byStore: ratesByStore(prices, item.key, all), exact: false };
  });

  const build = (chosen: string[]): SplitPlan => {
    const assignments: Assignment[] = [];
    const unknown: number[] = [];
    let total = 0;
    let score = 0;
    let priced = 0;
    let offHabit = 0;
    items.forEach((item, i) => {
      const { byStore: known, exact } = costs[i]!;
      let store = item.pinned;
      if (!store) {
        for (const s of chosen) {
          const cost = known.get(s);
          if (cost !== undefined && (!store || cost < known.get(store)!)) store = s;
        }
      }
      const cost = store ? known.get(store) : undefined;
      if (cost !== undefined) {
        score += cost;
        if (exact) {
          total += cost;
          priced += 1;
        }
      } else if (known.size) score += Math.max(...known.values());
      if (!store && !known.size) {
        const usual = item.usual && all.includes(item.usual) ? item.usual : "";
        if (usual && !chosen.includes(usual)) offHabit += 1;
        else store = usual;
      }
      if (store === undefined) unknown.push(i);
      assignments.push({
        itemId: item.id,
        store: store ?? "",
        cost: exact ? (cost ?? null) : null,
      });
    });
    // What this route has no answer for, though another would: habit if that
    // store is on it, or the stop already doing the most.
    const count = (s: string) => assignments.filter((a) => a.store === s).length;
    const main = [...chosen].sort((a, b) => count(b) - count(a))[0]!;
    for (const i of unknown) {
      const usual = items[i]!.usual;
      assignments[i]!.store = usual && chosen.includes(usual) ? usual : main;
    }
    return {
      // Only stores that ended up with something: a stop with an empty bag is
      // not a stop.
      stores: chosen.filter((s) => assignments.some((a) => a.store === s)),
      assignments,
      total,
      priced,
      score,
      rank: score + offHabit * Math.max(minSaving, 1),
    };
  };

  const best = new Map<number, SplitPlan>();
  const consider = (chosen: string[]) => {
    const plan = build(chosen);
    const held = best.get(plan.stores.length);
    if (
      !held ||
      plan.rank < held.rank - 0.005 ||
      (Math.abs(plan.rank - held.rank) <= 0.005 && plan.priced > held.priced)
    )
      best.set(plan.stores.length, plan);
  };
  const walk = (from: number, chosen: string[]) => {
    if (chosen.length && pinned.every((p) => chosen.includes(p))) consider(chosen);
    if (chosen.length >= Math.max(3, pinned.length)) return;
    for (let i = from; i < all.length; i++) walk(i + 1, [...chosen, all[i]!]);
  };
  walk(0, []);

  return [...best.values()].sort((a, b) => a.stores.length - b.stores.length);
}

/** The plan worth making: another stop has to save at least `minSaving`. */
export function recommend(plans: SplitPlan[], minSaving: number): SplitPlan | null {
  let pick: SplitPlan | null = null;
  for (const plan of plans) {
    if (!pick) {
      pick = plan;
      continue;
    }
    const extra = plan.stores.length - pick.stores.length;
    if (pick.rank - plan.rank >= Math.max(minSaving, 0.01) * extra) pick = plan;
  }
  return pick;
}
