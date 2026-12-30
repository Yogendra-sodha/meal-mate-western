import { isInstacart, itemKey, withoutInstacart } from "./names";
import type { PastBuy } from "./nudges";
import { daysBetween, latestByStore, type PriceRecord } from "./split";
import type { BaseUnit } from "./units";

/** One time something was bought, with as much as is known about it. */
export interface Buy {
  on: string;
  store: string;
  /** absent for a shop saved without a scanned receipt */
  paid?: PriceRecord | undefined;
  /** what the list said, for when there is no receipt to say better */
  qty?: number | undefined;
  unit?: string | undefined;
}

export interface BoughtItem {
  key: string;
  name: string;
  /** newest first */
  buys: Buy[];
  /** prices noticed but not paid: flyers, Walmart look-ups, typed ones */
  seen: PriceRecord[];
  /** each store's latest comparable price, cheapest first; empty below two */
  compare: PriceRecord[];
  /** the newest date anything is known from */
  latest: string;
}

/** A receipt is scanned on the day of the shop or soon after it. */
const SAME_SHOP_DAYS = 3;

/**
 * Everything bought, one entry per item, most recent first.
 *
 * Two records can describe one purchase: the shop that was filed says what was
 * bought, and the receipt says what it cost. They are joined on item, store
 * and nearly the same day, so that a scanned shop is not counted twice.
 */
export function purchaseHistory(past: PastBuy[], prices: PriceRecord[]): BoughtItem[] {
  const items = new Map<string, BoughtItem>();
  const entry = (key: string, name: string) => {
    const held = items.get(key);
    if (held) return held;
    const made: BoughtItem = { key, name, buys: [], seen: [], compare: [], latest: "" };
    items.set(key, made);
    return made;
  };

  const receipts = new Map<string, PriceRecord[]>();
  for (const p of prices) {
    if (p.source === "receipt") receipts.set(p.itemKey, [...(receipts.get(p.itemKey) ?? []), p]);
    else entry(p.itemKey, p.itemName).seen.push(p);
  }

  const used = new Set<string>();
  for (const trip of past) {
    for (const item of trip.items) {
      const key = itemKey(item.name);
      const paid = (receipts.get(key) ?? []).find(
        (p) =>
          !used.has(p.id) &&
          (!trip.store || p.store === trip.store) &&
          Math.abs(daysBetween(p.seenOn, trip.doneOn)) <= SAME_SHOP_DAYS,
      );
      if (paid) used.add(paid.id);
      entry(key, item.name).buys.push({
        on: trip.doneOn,
        store: trip.store ?? paid?.store ?? "",
        paid,
        qty: item.qty,
        unit: item.unit,
      });
    }
  }
  for (const [key, list] of receipts)
    for (const p of list)
      if (!used.has(p.id))
        entry(key, p.itemName).buys.push({ on: p.seenOn, store: p.store, paid: p });

  for (const item of items.values()) {
    item.buys.sort((a, b) => b.on.localeCompare(a.on));
    item.seen.sort((a, b) => b.seenOn.localeCompare(a.seenOn));
    item.latest = item.buys[0]?.on ?? item.seen[0]?.seenOn ?? "";
    item.compare = comparable(prices, item.key);
  }
  return [...items.values()].sort(
    (a, b) =>
      Number(b.buys.length > 0) - Number(a.buys.length > 0) ||
      b.latest.localeCompare(a.latest) ||
      a.name.localeCompare(b.name),
  );
}

function comparable(prices: PriceRecord[], key: string): PriceRecord[] {
  for (const unit of ["g", "ml", "each"] satisfies BaseUnit[]) {
    const found = latestByStore(prices, key, unit).filter((p) => p.baseUnit === unit);
    if (found.length > 1) return found;
  }
  return [];
}

/**
 * How much more Instacart charges for an item than the same store does, in
 * percent: 12 for 12% dearer, below zero when it is cheaper there.
 */
export function instacartMarkup(compare: PriceRecord[]): { store: string; percent: number } | null {
  for (const online of compare) {
    if (!isInstacart(online.store)) continue;
    const shelf = compare.find((p) => p.store === withoutInstacart(online.store));
    if (!shelf) continue;
    const ratio = online.price / online.baseQty / (shelf.price / shelf.baseQty);
    return { store: shelf.store, percent: Math.round((ratio - 1) * 100) };
  }
  return null;
}

/** One trip to one store, and the items last bought on it. */
export interface BoughtGroup {
  on: string;
  store: string;
  entries: { item: BoughtItem; buy: Buy }[];
}

/**
 * Items under the shop they were last bought on, newest shop first.
 *
 * Each item appears once. With a store given, it is that store's purchases
 * being asked about, so an item bought elsewhere since still goes by the last
 * time it was bought there.
 */
export function groupByShop(items: BoughtItem[], store = ""): BoughtGroup[] {
  const groups = new Map<string, BoughtGroup>();
  for (const item of items) {
    const buy = item.buys.find((b) => !store || b.store === store);
    if (!buy) continue;
    const id = `${buy.on}|${buy.store}`;
    const group = groups.get(id) ?? { on: buy.on, store: buy.store, entries: [] };
    group.entries.push({ item, buy });
    groups.set(id, group);
  }
  return [...groups.values()].sort(
    (a, b) => b.on.localeCompare(a.on) || a.store.localeCompare(b.store),
  );
}

/** Finds by any name an item goes by: "dhana" finds coriander leaves. */
export function matchesSearch(item: BoughtItem, query: string): boolean {
  const q = query.toLowerCase().trim();
  if (!q) return true;
  if (item.name.toLowerCase().includes(q) || item.key.includes(itemKey(q))) return true;
  return item.buys.some((b) => b.paid?.printedName.toLowerCase().includes(q));
}
