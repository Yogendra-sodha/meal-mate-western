import { itemKey } from "./names";
import { daysBetween, type PriceRecord } from "./split";
import { perUnit } from "./units";

export interface PastBuy {
  doneOn: string;
  store?: string | undefined;
  /** the bill, when it was noted */
  total?: number | undefined;
  items: { name: string; qty: number; unit: string; category: string }[];
}

export type Nudge =
  | {
      kind: "restock";
      id: string;
      name: string;
      everyDays: number;
      sinceDays: number;
      last: { qty: number; unit: string; category: string };
    }
  | { kind: "price"; id: string; name: string; store: string; percent: number; now: string };

const median = (ns: number[]) => {
  const s = [...ns].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** Three buys make two gaps, the fewest that can be called a habit. */
const MIN_BUYS = 3;

/**
 * Things usually bought by now that are neither on the list nor in the pantry.
 *
 * The median gap rather than the mean, so one missed month does not stretch
 * the habit. Anything overdue by more than three times its gap has been given
 * up on, and is left alone.
 */
export function restockNudges(past: PastBuy[], have: Set<string>, today: string): Nudge[] {
  const buys = new Map<string, { name: string; dates: Set<string>; last: PastBuy["items"][0] }>();
  for (const trip of [...past].sort((a, b) => a.doneOn.localeCompare(b.doneOn))) {
    for (const item of trip.items) {
      const key = itemKey(item.name);
      const seen = buys.get(key) ?? { name: item.name, dates: new Set<string>(), last: item };
      seen.dates.add(trip.doneOn);
      seen.last = item;
      seen.name = item.name;
      buys.set(key, seen);
    }
  }
  const out: (Nudge & { kind: "restock" })[] = [];
  for (const [key, { name, dates, last }] of buys) {
    if (have.has(key) || dates.size < MIN_BUYS) continue;
    const days = [...dates];
    const every = Math.round(median(days.slice(1).map((d, i) => daysBetween(days[i]!, d))));
    const since = daysBetween(days[days.length - 1]!, today);
    if (every < 5 || since < every || since > every * 3) continue;
    out.push({
      kind: "restock",
      id: `restock:${key}:${days[days.length - 1]}`,
      name,
      everyDays: every,
      sinceDays: since,
      last: { qty: last.qty, unit: last.unit, category: last.category },
    });
  }
  return out.sort((a, b) => b.sinceDays / b.everyDays - a.sinceDays / a.everyDays);
}

/** Moves of a tenth or more since the time before, at the same store. */
export function priceNudges(prices: PriceRecord[], onList: Set<string>, today: string): Nudge[] {
  const series = new Map<string, PriceRecord[]>();
  for (const p of prices) {
    if (!onList.has(p.itemKey)) continue;
    const id = `${p.itemKey}|${p.store}|${p.baseUnit}`;
    series.set(id, [...(series.get(id) ?? []), p]);
  }
  const out: (Nudge & { kind: "price" })[] = [];
  for (const [id, list] of series) {
    const [now, before] = [...list].sort((a, b) => b.seenOn.localeCompare(a.seenOn));
    if (!now || !before || daysBetween(now.seenOn, today) > 30) continue;
    const change = now.price / now.baseQty / (before.price / before.baseQty) - 1;
    if (Math.abs(change) < 0.1) continue;
    const per = perUnit(now.price, { qty: now.baseQty, unit: now.baseUnit });
    out.push({
      kind: "price",
      id: `price:${id}:${now.seenOn}`,
      name: now.itemName,
      store: now.store,
      percent: Math.round(change * 100),
      now: `$${per.value.toFixed(2)}/${per.label}`,
    });
  }
  return out.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent));
}
