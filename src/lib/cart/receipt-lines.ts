import type { ReceiptLine } from "@/lib/ai/receipt-schema";

import { itemKey } from "./names";
import { type Amount, priceOnLine } from "./units";

/** One thing on a receipt, however many lines the till spent on it. */
export interface ReceiptGroup {
  /** the first of its lines, for its names and printed text */
  line: ReceiptLine;
  /** of one pack, or of all of it when sold by weight */
  price: number;
  amount: Amount;
  loose: boolean;
  /** how many packs; always 1 for something weighed */
  count: number;
}

/**
 * Folds a till's repeated lines into one with a quantity.
 *
 * Five jars scanned one at a time are five lines at one price, and nobody
 * wants to check the same jar five times. Only what is truly the same is
 * folded: another price or another size stays its own entry, since merging
 * those would leave a price that was never on any shelf. Two weighings of one
 * thing at one price per pound add up instead.
 */
export function groupReceiptLines(lines: ReceiptLine[]): ReceiptGroup[] {
  const groups: ReceiptGroup[] = [];
  for (const line of lines) {
    if (!(line.price > 0)) continue;
    const { price, amount, loose } = priceOnLine(line);
    const count = loose ? 1 : Math.min(999, Math.max(1, Math.round(line.qty)));
    const key = itemKey(line.matches || line.cleanName || line.name);
    const same = groups.find((g) => {
      if (g.loose !== loose || g.amount.unit !== amount.unit) return false;
      if (itemKey(g.line.matches || g.line.cleanName || g.line.name) !== key) return false;
      if (!loose) return g.price === price && g.amount.qty === amount.qty;
      // Tills round each weighing to a cent, so the rates agree only nearly.
      return Math.abs(price / amount.qty / (g.price / g.amount.qty) - 1) < 0.02;
    });
    if (!same) groups.push({ line, price, amount: { ...amount }, loose, count });
    else if (loose) {
      same.price = Math.round((same.price + price) * 100) / 100;
      same.amount.qty += amount.qty;
      // Kept in the till's own unit where both lines used it.
      same.line =
        same.line.unit === line.unit
          ? { ...same.line, qty: Math.round((same.line.qty + line.qty) * 1000) / 1000 }
          : { ...same.line, qty: Math.round(same.amount.qty), unit: same.amount.unit };
    } else same.count = Math.min(999, same.count + count);
  }
  return groups;
}
