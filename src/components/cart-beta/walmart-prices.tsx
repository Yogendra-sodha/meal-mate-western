import { Loader2, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { readSize, SizeFields, type SizeText } from "@/components/cart-beta/size-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { GroceryRow } from "@/hooks/use-grocery-list";
import type { NewPrice, PriceBook } from "@/hooks/use-price-book";
import { itemKey } from "@/lib/cart/names";
import { daysBetween } from "@/lib/cart/split";
import { formatAmount, money, perUnit, toBase } from "@/lib/cart/units";
import { WALMART_BATCH, type WalmartMatch } from "@/lib/cart/walmart-results";
import { walmartSearch, type WalmartRefusal } from "@/lib/cart/walmart.functions";

/** A looked-up price is good for a week, which is what keeps this free. */
const FRESH_DAYS = 7;
/** One tap's worth, under the free plan's fifty searches an hour. */
const MAX_PER_TAP = 40;
const SKIPPED_KEY = "bdp.walmart-skipped";

const MESSAGES: Record<WalmartRefusal, string> = {
  not_configured: "Walmart prices need a SerpApi key: add SERPAPI_KEY in Vercel, then redeploy.",
  no_household: "Join a household first.",
  bad_key: "SerpApi did not accept the key. Check SERPAPI_KEY in Vercel.",
  out_of_searches: "Out of free searches for this hour or this month. Try again later.",
  search_error: "Some Walmart searches did not answer. Tap again to retry those.",
};

interface Found {
  name: string;
  matches: WalmartMatch[];
}

/** Items passed over, and when: not asked about again until prices are due. */
function readSkipped(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SKIPPED_KEY) ?? "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function toPrice(name: string, match: WalmartMatch, size: WalmartMatch["size"]): NewPrice {
  return {
    name,
    printedName: match.title,
    store: "Walmart",
    price: match.price,
    amount: size ?? { qty: 1, unit: "pack" },
    loose: false,
    // Advertised rather than paid, the same as a price off a flyer.
    source: "flyer",
  };
}

/** Looks up what the list costs at Walmart, and which products they are. */
export function WalmartPrices({
  rows,
  book,
  today,
}: {
  rows: GroceryRow[];
  book: PriceBook;
  today: string;
}) {
  const [skipped, setSkipped] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [review, setReview] = useState<Found[] | null>(null);
  useEffect(() => setSkipped(readSkipped()), []);

  const skip = (names: string[]) => {
    const kept = Object.entries({
      ...readSkipped(),
      ...Object.fromEntries(names.map((n) => [itemKey(n), today])),
    }).filter(([, on]) => daysBetween(on, today) < FRESH_DAYS);
    const next = Object.fromEntries(kept);
    setSkipped(next);
    try {
      localStorage.setItem(SKIPPED_KEY, JSON.stringify(next));
    } catch {
      /* remembered for this visit only */
    }
  };

  const fresh = new Set(
    book.prices
      .filter((p) => p.store === "Walmart" && daysBetween(p.seenOn, today) < FRESH_DAYS)
      .map((p) => p.itemKey),
  );
  // One search per thing: the same item can be on the list for two dishes.
  const due = new Map<string, GroceryRow>();
  for (const row of rows) {
    const key = itemKey(row.name);
    const passed = skipped[key];
    if (row.done || fresh.has(key) || due.has(key)) continue;
    if (passed && daysBetween(passed, today) < FRESH_DAYS) continue;
    due.set(key, row);
  }
  const asking = [...due.values()].slice(0, MAX_PER_TAP);

  const run = async () => {
    const found: Found[] = [];
    let refusal: WalmartRefusal | undefined;
    setProgress({ done: 0, of: asking.length });
    try {
      for (let i = 0; i < asking.length; i += WALMART_BATCH) {
        const result = await walmartSearch({
          data: {
            items: asking.slice(i, i + WALMART_BATCH).map((r) => ({
              name: r.name.slice(0, 120),
              unit: toBase(r.qty, r.unit)?.unit ?? null,
            })),
          },
        });
        if (result.ok) found.push(...result.found);
        if (result.refusal) refusal = result.refusal;
        // Anything but a slow answer will be the same for the next batch.
        if (refusal && refusal !== "search_error") break;
        setProgress({ done: Math.min(i + WALMART_BATCH, asking.length), of: asking.length });
      }
    } catch (error) {
      console.error("[walmart] lookup failed:", error);
      refusal = "search_error";
    }

    // A product already chosen needs no second look, only today's price.
    const known: NewPrice[] = [];
    const toReview: Found[] = [];
    for (const f of found) {
      const pref = book.prefs[itemKey(f.name)];
      const same = pref?.walmartId && f.matches.find((m) => m.id === pref.walmartId);
      if (same) known.push(toPrice(f.name, same, pref.walmartPack ?? same.size));
      else if (f.matches.length) toReview.push(f);
    }
    const nothing = found.filter((f) => !f.matches.length).map((f) => f.name);
    if (nothing.length) skip(nothing);
    if (known.length && (await book.savePrices(known)))
      toast.success(`Updated ${known.length} Walmart ${known.length === 1 ? "price" : "prices"}`);
    setProgress(null);
    if (refusal) toast.error(MESSAGES[refusal], { duration: 8000 });
    if (toReview.length) setReview(toReview);
    else if (!refusal && !known.length) toast("Walmart had no match for these");
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="h-11 w-full rounded-full"
        disabled={!!progress || !asking.length}
        onClick={() => void run()}
      >
        {progress ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Search className="mr-2 h-4 w-4" />
        )}
        {progress
          ? `Looking up ${progress.done} of ${progress.of}…`
          : asking.length
            ? `Get Walmart prices (${asking.length})`
            : "Walmart prices are up to date"}
      </Button>
      {review ? (
        <WalmartReview found={review} book={book} onSkip={skip} onClose={() => setReview(null)} />
      ) : null}
    </>
  );
}

interface Choice {
  name: string;
  matches: WalmartMatch[];
  /** which match, or "" when it is none of them */
  id: string;
  /** typed in, for a product whose size could not be read */
  size: SizeText;
}

/**
 * Asks once which product each item really is.
 *
 * Worth a look rather than taking the first result: "paneer" can come back as
 * a paneer curry, and whatever is accepted here goes into the cart from then on.
 */
function WalmartReview({
  found,
  book,
  onSkip,
  onClose,
}: {
  found: Found[];
  book: PriceBook;
  onSkip: (names: string[]) => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<Choice[]>(() =>
    found.map((f) => ({ ...f, id: f.matches[0]!.id, size: { qty: "", unit: "g" } })),
  );
  const [saving, setSaving] = useState(false);
  const patch = (i: number, p: Partial<Choice>) =>
    setChoices((list) => list.map((c, j) => (j === i ? { ...c, ...p } : c)));

  const picked = choices.flatMap((c) => {
    const match = c.matches.find((m) => m.id === c.id);
    return match ? [{ name: c.name, match, size: match.size ?? readSize(c.size) }] : [];
  });

  const save = async () => {
    setSaving(true);
    const ok =
      !picked.length ||
      ((await book.savePrices(picked.map((p) => toPrice(p.name, p.match, p.size)))) &&
        (await book.saveWalmartProducts(
          picked.map((p) => ({ key: itemKey(p.name), id: p.match.id, pack: p.size })),
        )));
    setSaving(false);
    if (!ok) return;
    onSkip(choices.filter((c) => !c.id).map((c) => c.name));
    if (picked.length)
      toast.success(
        `Saved ${picked.length} Walmart ${picked.length === 1 ? "product" : "products"}`,
      );
    onClose();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Are these the right products?</DialogTitle>
          <DialogDescription>
            Swap any that are wrong. The app remembers your pick, and uses it to fill the Walmart
            cart.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {choices.map((c, i) => {
            const match = c.matches.find((m) => m.id === c.id);
            const per = match?.size ? perUnit(match.price, match.size) : null;
            return (
              <li key={c.name} className="rounded-xl bg-surface-2 p-3">
                <div className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3">
                  {match?.image ? (
                    <img
                      src={match.image}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 rounded-lg bg-white object-contain"
                    />
                  ) : (
                    <span className="h-12 w-12 rounded-lg bg-background" />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold">{c.name}</p>
                    {match ? (
                      <>
                        <p className="line-clamp-2 text-sm">{match.title}</p>
                        <p className="text-sm font-semibold text-primary">
                          {money(match.price)}
                          {match.size ? ` for ${formatAmount(match.size)}` : ""}
                          {per ? ` • ${money(per.value)}/${per.label}` : ""}
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">Not buying this at Walmart</p>
                    )}
                  </div>
                </div>
                <select
                  aria-label={`Walmart product for ${c.name}`}
                  className="mt-2 h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={c.id}
                  onChange={(e) => patch(i, { id: e.target.value })}
                >
                  {c.matches.map((m) => (
                    <option key={m.id} value={m.id}>
                      {money(m.price)} — {m.title}
                    </option>
                  ))}
                  <option value="">None of these</option>
                </select>
                {match && !match.size ? (
                  <div className="mt-2">
                    <p className="mb-1 text-xs text-muted-foreground">
                      How much is in it? Needed to compare its price.
                    </p>
                    <SizeFields
                      label={c.name}
                      value={c.size}
                      onChange={(size) => patch(i, { size })}
                      allowPack={false}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div className="flex gap-2">
          <Button className="flex-1" size="lg" disabled={saving} onClick={() => void save()}>
            Save {picked.length}
          </Button>
          <Button variant="outline" size="lg" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
