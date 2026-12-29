import type { Amount } from "./units";

/** The item id in a pasted Walmart link, or the bare number itself. */
export function walmartId(input: string): string | null {
  const text = input.trim();
  if (/^\d{3,20}$/.test(text)) return text;
  try {
    const url = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
    if (!/(^|\.)walmart\.com$/i.test(url.hostname)) return null;
    return /\/ip\/(?:[^/]+\/)?(\d{3,20})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** How many packs cover the need; one when either size is unknown. */
export function packsFor(need: Amount | null, pack: Amount | null): number {
  if (!need || !pack || need.unit !== pack.unit) return 1;
  return Math.min(99, Math.max(1, Math.ceil(need.qty / pack.qty - 0.05)));
}

/**
 * Walmart's own add-to-cart link, documented at
 * walmart.io/docs/atc/v1/add-to-cart: ids separated by commas, with _qty after
 * any that is more than one. It opens the shopper's own cart, filled; nothing
 * is bought until they check out.
 */
export function walmartCartUrl(items: { id: string; count: number }[]): string {
  const byId = new Map<string, number>();
  for (const { id, count } of items) byId.set(id, (byId.get(id) ?? 0) + count);
  const list = [...byId].map(([id, n]) => (n > 1 ? `${id}_${n}` : id)).join(",");
  return `https://www.walmart.com/sc/cart/addToCart?items=${list}`;
}

export const walmartSearchUrl = (name: string) =>
  `https://www.walmart.com/search?q=${encodeURIComponent(name.replace(/[()]/g, " ").trim())}`;

/** WhatsApp, to the store when its number is known and to a picker when not. */
export function whatsappUrl(text: string, phone = ""): string {
  let digits = phone.replace(/\D/g, "");
  // A ten-digit number is a US one written without its country code.
  if (digits.length === 10) digits = `1${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
