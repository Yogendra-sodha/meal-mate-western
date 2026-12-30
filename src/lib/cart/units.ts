/**
 * Amounts reduced to one of three base units, which is what makes a 400 g pack
 * and a 5 lb bag comparable at all.
 *
 * Weight and volume are kept apart rather than treated as equal: a till's
 * "OZ" on a bottle is a guess either way, and a wrong comparison is worse than
 * saying two things cannot be compared.
 */
export type BaseUnit =
  | "g"
  | "ml"
  | "each"
  /**
   * A pack whose size nobody has said. Never something a list asks for, so it
   * is never costed against one: ten buns are not ten packs of buns.
   */
  | "pack";

export interface Amount {
  qty: number;
  unit: BaseUnit;
}

const UNITS: Record<string, [BaseUnit, number]> = {
  g: ["g", 1],
  gm: ["g", 1],
  gms: ["g", 1],
  gram: ["g", 1],
  grams: ["g", 1],
  kg: ["g", 1000],
  kgs: ["g", 1000],
  kilo: ["g", 1000],
  lb: ["g", 453.592],
  lbs: ["g", 453.592],
  pound: ["g", 453.592],
  pounds: ["g", 453.592],
  oz: ["g", 28.3495],
  ounce: ["g", 28.3495],
  ounces: ["g", 28.3495],
  ml: ["ml", 1],
  l: ["ml", 1000],
  lt: ["ml", 1000],
  ltr: ["ml", 1000],
  litre: ["ml", 1000],
  litres: ["ml", 1000],
  liter: ["ml", 1000],
  liters: ["ml", 1000],
  "fl oz": ["ml", 29.5735],
  floz: ["ml", 29.5735],
  qt: ["ml", 946.353],
  gal: ["ml", 3785.41],
  gallon: ["ml", 3785.41],
  cup: ["ml", 236.588],
  cups: ["ml", 236.588],
  tbsp: ["ml", 14.7868],
  tsp: ["ml", 4.92892],
};

/** Units that count things. Anything unknown is counted too, never weighed. */
const COUNTED = new Set(["", "pcs", "pc", "piece", "pieces", "ea", "each", "ct", "count"]);

const cleanUnit = (unit: string) => unit.toLowerCase().replace(/\./g, "").trim();

/** The amount in base units, or null when the unit is one with no fixed size. */
export function toBase(qty: number, unit: string): Amount | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const u = cleanUnit(unit);
  const known = UNITS[u];
  if (known) return { qty: qty * known[1], unit: known[0] };
  // "2 packs" says how many but not how much, so it cannot be priced against
  // grams. "sprigs" and "bunch" are the same: a count of something unsized.
  return COUNTED.has(u) ? { qty, unit: "each" } : null;
}

const SIZE =
  /(\d+(?:\.\d+)?)\s*-?\s*(fl\.?\s*oz|kgs?|gms?|grams?|g|lbs?|pounds?|ounces?|oz|ml|ltrs?|lit(?:re|er)s?|lt|l|gal(?:lon)?|qt|ct|count|pcs)\b/i;

/** Reads the pack size out of a printed name: "GV PNR 400G" is 400 g. */
export function packSizeIn(name: string): Amount | null {
  const m = SIZE.exec(name);
  if (!m) return null;
  const unit = m[2]!
    .toLowerCase()
    .replace(/fl\.?\s*oz/, "fl oz")
    .replace(/^ltrs$/, "ltr");
  return toBase(Number(m[1]), unit);
}

/**
 * The price of one pack on a receipt or flyer line, and how much is in it.
 *
 * A weight on the line means it was sold by weight. Otherwise the size comes
 * from the printed name, and the line's price is shared over however many were
 * bought. With no size anywhere it is left for a person to fill in rather than
 * guessed.
 */
export function priceOnLine(line: { name: string; qty: number; unit: string; price: number }): {
  price: number;
  amount: Amount;
  loose: boolean;
} {
  const stated = toBase(line.qty, line.unit);
  if (stated && stated.unit !== "each") return { price: line.price, amount: stated, loose: true };
  const count = line.qty > 0 ? line.qty : 1;
  return {
    price: Math.round((line.price / count) * 100) / 100,
    amount: packSizeIn(line.name) ?? { qty: 1, unit: "pack" },
    loose: false,
  };
}

/** An amount to put on a list, in the units prices are quoted in. */
export function listAmount({ qty, unit }: Amount): { qty: number; unit: string } {
  const round = (n: number) => Math.max(0.1, Math.round(n * 10) / 10);
  if (unit === "g")
    return qty >= 227 ? { qty: round(qty / 453.592), unit: "lb" } : { qty: Math.round(qty), unit };
  if (unit === "ml")
    return qty >= 1000 ? { qty: round(qty / 1000), unit: "L" } : { qty: Math.round(qty), unit };
  return { qty: Math.max(1, Math.round(qty)), unit: unit === "each" ? "pcs" : "pack" };
}

/** The unit prices are quoted in for people: per lb, per litre, or each. */
export function perUnit(price: number, amount: Amount): { value: number; label: string } {
  const each = price / amount.qty;
  if (amount.unit === "g") return { value: each * 453.592, label: "lb" };
  if (amount.unit === "ml") return { value: each * 1000, label: "L" };
  return { value: each, label: amount.unit };
}

export function formatAmount({ qty, unit }: Amount): string {
  const round = (n: number) => String(Math.round(n * 100) / 100);
  if (unit === "g") return qty >= 1000 ? `${round(qty / 1000)} kg` : `${Math.round(qty)} g`;
  if (unit === "ml") return qty >= 1000 ? `${round(qty / 1000)} L` : `${Math.round(qty)} ml`;
  if (unit === "pack") return round(qty) === "1" ? "a pack" : `${round(qty)} packs`;
  return `${round(qty)} pcs`;
}

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });
