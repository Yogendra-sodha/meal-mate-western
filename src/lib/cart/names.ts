/**
 * Everyday names that mean one thing, mapped to the spelling the recipes use.
 *
 * Only true synonyms belong here. "Thick yoghurt" is yoghurt when buying it;
 * basmati is not idli rice, however alike the words look.
 */
const SAME: Record<string, string[]> = {
  yoghurt: ["yogurt", "curd", "dahi", "plain yogurt", "thick yoghurt", "sour yoghurt"],
  bhindi: ["okra"],
  // Dhana on its own is the leaves in this house; the seeds and the powder are
  // always written out in full.
  "coriander leaves": [
    "cilantro",
    "coriander",
    "fresh coriander",
    "fresh cilantro",
    "dhana",
    "dhania",
    "dhaniya",
    "lila dhana",
    "green dhana",
    "kothmir",
    "dhania leaves",
    "dhana leaves",
  ],
  "methi leaves": ["methi", "fresh methi", "lili methi", "fenugreek leaves"],
  "kasuri methi": ["kasoori methi", "dried fenugreek leaves"],
  capsicum: ["bell pepper", "green bell pepper", "green pepper"],
  cabbage: ["green cabbage"],
  "green chilli": [
    "small chilli",
    "chilli small",
    "long green chilli",
    "thai chilli",
    "indian chilli",
    "green chilli pepper",
    "chilli pepper",
  ],
  maida: ["all purpose flour", "all-purpose flour"],
  "whole wheat flour": ["atta", "chapati flour", "chakki atta", "wheat flour"],
  besan: ["gram flour", "chickpea flour"],
  brinjal: ["eggplant", "indian eggplant", "aubergine", "ringan"],
  dudhi: ["bottle gourd", "lauki", "long squash"],
  "toor dal": ["tur dal", "arhar dal", "tuvar dal"],
  "cumin seeds": ["jeera", "cumin", "cumin seed"],
  asafoetida: ["hing"],
  rajma: ["kidney beans", "red kidney beans"],
  "kabuli chana": ["chickpeas", "garbanzo beans", "chick peas"],
  "cooking oil": ["oil", "vegetable oil", "canola oil", "sunflower oil"],
  turmeric: ["haldi", "turmeric powder"],
  "red chilli powder": ["chilli powder"],
  "mozzarella cheese": ["mozzarella"],
  "mint leaves": ["mint"],
  "curry leaves": ["curry leaf", "kadi patta"],
  "fresh cream": ["heavy cream", "heavy whipping cream"],
  "french beans": ["green beans"],
  cornflour: ["corn starch", "cornstarch"],
  jaggery: ["gur", "gol"],
  potato: ["russet potato", "potatoes"],
};

/** A name in lower-case singular words, before any synonym is applied. */
export function baseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9%&/ -]/g, " ")
    .replace(/\bchil+(?:ies|i|y|e|es|is)\b/g, "chilli")
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => {
      if (w.length < 4 || /ss$/.test(w)) return w;
      if (/ies$/.test(w)) return `${w.slice(0, -3)}y`;
      if (/oes$/.test(w)) return w.slice(0, -2);
      return w.replace(/s$/, "");
    })
    .join(" ")
    .trim();
}

const LOOKUP = new Map<string, string>();
for (const [main, others] of Object.entries(SAME)) {
  for (const other of others) LOOKUP.set(baseName(other), baseName(main));
}

/** What two spellings of the same thing have in common. */
export function itemKey(name: string): string {
  const key = baseName(name) || name.toLowerCase().trim();
  return (LOOKUP.get(key) ?? key).slice(0, 120);
}

const STORES: [RegExp, string][] = [
  [/wal[\s*-]*mart/i, "Walmart"],
  [/shop\s*-?\s*rite/i, "ShopRite"],
  [/stop\s*(?:&|and|n)\s*shop/i, "Stop and Shop"],
  [/patel/i, "Patel Grocery"],
  [/\bjfk\b/i, "JFK Grocery"],
  [/costco/i, "Costco"],
  [/restaurant\s*de/i, "Restaurant Depot"],
];

const INSTACART = /\s*\((?:via )?instacart\)\s*$/i;

/** True for a store's prices as Instacart charges them. */
export const isInstacart = (store: string) => INSTACART.test(store);

/** The store itself, whichever way it was shopped. */
export const withoutInstacart = (store: string) => store.replace(INSTACART, "");

/**
 * One spelling per store, so "SHOPRITE OF HOBOKEN" files with "ShopRite".
 *
 * A store shopped through Instacart stays apart from the store itself, because
 * Instacart's prices are often not the shelf's.
 */
export function storeName(raw: string): string {
  const trimmed = raw.trim().slice(0, 80);
  if (isInstacart(trimmed)) return `${storeName(withoutInstacart(trimmed))} (Instacart)`;
  return STORES.find(([re]) => re.test(trimmed))?.[1] ?? trimmed;
}
