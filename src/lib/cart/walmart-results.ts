import { itemKey } from "./names";
import { type Amount, type BaseUnit, packSizeIn, toBase } from "./units";

/** Few enough at once that a slow search still fits one request's time. */
export const WALMART_BATCH = 4;

/** One Walmart product that might be the thing on the list. */
export interface WalmartMatch {
  id: string;
  title: string;
  price: number;
  /** null when neither the title nor the unit price gives it away */
  size: Amount | null;
  image: string;
}

/** What an American shelf calls things the recipes name otherwise. */
const SEARCH_AS: Record<string, string> = Object.fromEntries(
  Object.entries({
    bhindi: "fresh okra",
    brinjal: "fresh eggplant",
    dudhi: "opo squash",
    capsicum: "fresh green bell pepper",
    "coriander leaves": "fresh cilantro",
    "mint leaves": "fresh mint",
    "green chilli": "fresh serrano pepper",
    "french beans": "fresh green beans",
    maida: "all purpose flour",
    "whole wheat flour": "atta whole wheat flour",
    besan: "besan chickpea flour",
    cornflour: "corn starch",
    "kabuli chana": "dry chickpeas",
    rajma: "dry red kidney beans",
    "toor dal": "toor dal",
    yoghurt: "plain whole milk yogurt",
    "cooking oil": "vegetable oil",
    "cumin seeds": "cumin seed",
    turmeric: "ground turmeric",
    asafoetida: "hing asafoetida",
    tomato: "fresh roma tomato",
    potato: "fresh russet potatoes",
    cabbage: "fresh green cabbage",
    cauliflower: "fresh cauliflower",
    carrot: "fresh carrots",
    ginger: "fresh ginger root",
    lemon: "fresh lemon",
    "sweet corn": "frozen sweet corn",
    "green peas": "frozen green peas",
  }).map(([name, query]) => [itemKey(name), query]),
);

/** What to type into Walmart's search box for an item on the list. */
export function walmartQuery(name: string): string {
  const known = SEARCH_AS[itemKey(name)];
  if (known) return known;
  return name
    .replace(/\((?:optional|for [^)]*)\)/gi, " ")
    .replace(/[()/]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

/** "9.9 ¢/oz" as dollars for one ounce, in base units. */
function unitPrice(text: unknown): { dollars: number; per: Amount } | null {
  const m = /(\$)?\s*(\d+(?:\.\d+)?)\s*(¢)?\s*\/\s*([a-z. ]+)$/i.exec(String(text ?? "").trim());
  if (!m || (!m[1] && !m[3])) return null;
  const per = toBase(1, m[4]!);
  const dollars = Number(m[2]) / (m[3] ? 100 : 1);
  return per && dollars > 0 ? { dollars, per } : null;
}

/**
 * How much is in the pack.
 *
 * Read off the title when Walmart's own unit price agrees with it. When they
 * disagree the unit price wins, because titles mislead on multipacks: "15 oz,
 * Pack of 4" is sixty ounces, and only the arithmetic says so.
 */
function sizeOf(title: string, price: number, perUnit: unknown): Amount | null {
  const named = packSizeIn(title);
  const unit = unitPrice(perUnit);
  if (!unit) return named;
  const worked: Amount = { qty: (price / unit.dollars) * unit.per.qty, unit: unit.per.unit };
  // A tenth of slack: unit prices are rounded to a tenth of a cent.
  if (named?.unit === worked.unit && Math.abs(named.qty / worked.qty - 1) < 0.1) return named;
  return { ...worked, qty: Math.round(worked.qty * 10) / 10 };
}

const words = (s: string) =>
  new Set(
    itemKey(s)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2),
  );

/**
 * The likeliest few products from a search reply, best first.
 *
 * Walmart's order is kept within each tier. Above it go products that share
 * the words searched for, that Walmart itself sells (a marketplace seller's
 * price is rarely the shelf's), that are sized in the unit the list uses, and
 * that nobody paid to put there.
 */
export function readWalmartResults(
  payload: unknown,
  query: string,
  unit: BaseUnit | null,
): WalmartMatch[] {
  const list = (payload as { organic_results?: unknown } | null)?.organic_results;
  if (!Array.isArray(list)) return [];
  const wanted = [...words(query)].filter((w) => w !== "fresh");

  const scored = list.flatMap((raw: unknown, order) => {
    if (!raw || typeof raw !== "object") return [];
    const r = raw as Record<string, unknown>;
    const id = String(r["us_item_id"] ?? "");
    const title = String(r["title"] ?? "")
      .trim()
      .slice(0, 200);
    const offer = r["primary_offer"] as Record<string, unknown> | null | undefined;
    const price = Number(offer?.["offer_price"]);
    if (!/^\d{3,20}$/.test(id) || !title || !(price > 0) || r["out_of_stock"] === true) return [];
    const perUnit = (r["price_per_unit"] as Record<string, unknown> | null | undefined)?.["amount"];
    const size = sizeOf(title, price, perUnit);
    const image = String(r["thumbnail"] ?? "");
    const has = words(title);
    const hits = wanted.filter((w) => has.has(w)).length;
    const score =
      (hits * 2 >= wanted.length ? 8 : 0) +
      (r["seller_name"] === "Walmart.com" ? 4 : 0) +
      (unit && size?.unit === unit ? 2 : 0) +
      (r["sponsored"] === true ? 0 : 1);
    return [
      {
        score,
        order,
        match: {
          id,
          title,
          price,
          size,
          image: image.startsWith("https://i5.walmartimages.com/") ? image : "",
        },
      },
    ];
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 6)
    .map((s) => s.match);
}
