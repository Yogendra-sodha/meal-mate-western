import { useState } from "react";
import { toast } from "sonner";

import {
  likelyUnit,
  readSize,
  SizeFields,
  sizeText,
  type SizeText,
} from "@/components/cart-beta/size-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PriceBook } from "@/hooks/use-price-book";
import type { ReceiptLine } from "@/lib/ai/receipt-schema";
import { storeName } from "@/lib/cart/names";
import type { PriceRecord } from "@/lib/cart/split";
import { groupReceiptLines, type ReceiptGroup } from "@/lib/cart/receipt-lines";
import { money, perUnit } from "@/lib/cart/units";
import { toISODate } from "@/lib/planning";

export interface PriceReview {
  source: "receipt" | "flyer";
  store: string;
  lines: ReceiptLine[];
  /** the date it is from, "" when it could not be read; absent for today */
  date?: string;
}

interface Entry {
  name: string;
  printed: string;
  price: string;
  size: SizeText;
  loose: boolean;
  /** how many were bought, as typed */
  count: string;
  keep: boolean;
  /** where a size came from when the paper did not give one */
  guess?: "remembered" | "estimated" | undefined;
}

/** A till's spelling of a weight, as the size field offers it. */
const FIELD_UNIT: Record<string, string> = {
  g: "g",
  gm: "g",
  kg: "kg",
  kgs: "kg",
  lb: "lb",
  lbs: "lb",
  oz: "oz",
  ml: "ml",
  l: "L",
};

/** At least one, whatever is typed: it was on the receipt. */
const readCount = (text: string) => Math.min(999, Math.max(1, Math.round(Number(text)) || 1));

/**
 * A pack size for a line that prints none: what this store's same product was
 * confirmed as last time, or failing that what the model thinks is usual.
 */
function fillSize(
  line: ReceiptLine,
  store: string,
  prices: PriceRecord[],
): Pick<Entry, "size" | "guess"> | null {
  const printed = line.name.toLowerCase().trim();
  const before = prices.find(
    (p) =>
      p.store === store &&
      !p.loose &&
      p.baseUnit !== "pack" &&
      p.printedName.toLowerCase().trim() === printed,
  );
  if (before)
    return { size: sizeText({ qty: before.baseQty, unit: before.baseUnit }), guess: "remembered" };
  const unit = likelyUnit(line.likelyUnit);
  return unit && line.likelySize > 0
    ? { size: { qty: String(line.likelySize), unit }, guess: "estimated" }
    : null;
}

function toEntry(
  { line, price, amount, loose, count }: ReceiptGroup,
  store: string,
  prices: PriceRecord[],
): Entry {
  // A weighed line reads as the till printed it, not as grams.
  const unit = loose ? FIELD_UNIT[line.unit.toLowerCase().replace(/\./g, "").trim()] : undefined;
  return {
    name: line.matches || line.cleanName || line.name,
    printed: line.name,
    price: price.toFixed(2),
    size: unit ? { qty: String(line.qty), unit } : sizeText(amount),
    loose,
    count: String(count),
    keep: true,
    ...(amount.unit === "pack" ? fillSize(line, store, prices) : null),
  };
}

/**
 * What a photo said things cost, to look over before it is remembered.
 *
 * A step rather than a silent save, because a misread price quietly steers
 * every later shop, and because the one thing a till often leaves out — how
 * big the pack was — is easy to fill in while the bag is still in hand.
 */
export function PriceReviewDialog({
  review,
  book,
  onSaved,
  onClose,
}: {
  review: PriceReview;
  book: PriceBook;
  onSaved: (count: number, store: string) => void;
  /** closed without saving */
  onClose: () => void;
}) {
  const [store, setStore] = useState(storeName(review.store));
  const today = toISODate(new Date());
  const [date, setDate] = useState(review.date ?? today);
  const [saving, setSaving] = useState(false);
  const [entries, setEntries] = useState<Entry[]>(() =>
    groupReceiptLines(review.lines).map((g) => toEntry(g, storeName(review.store), book.prices)),
  );

  const patch = (i: number, p: Partial<Entry>) =>
    setEntries((list) => list.map((e, j) => (j === i ? { ...e, ...p } : e)));

  const kept = entries.filter((e) => e.keep);
  const estimated = kept.filter((e) => e.guess === "estimated").length;
  const unsized = kept.filter((e) => e.size.unit === "pack").length;

  const save = async () => {
    if (!store.trim()) {
      toast.error("Which store is this from?");
      return;
    }
    if (!date || date > today) {
      toast.error("What date is on the receipt?");
      return;
    }
    const prices = kept.flatMap((e) => {
      const price = Number(e.price);
      const amount = readSize(e.size);
      return e.name.trim() && price > 0 && amount
        ? [
            {
              name: e.name,
              printedName: e.printed,
              store,
              price,
              amount,
              loose: e.loose,
              // An advertised "2 for $5" was not bought twice.
              count: review.source === "receipt" ? readCount(e.count) : 1,
              source: review.source,
              seenOn: date,
            },
          ]
        : [];
    });
    if (prices.length < kept.length) {
      toast.error("Some lines are missing a name, price or size. Fix them or untick them.");
      return;
    }
    setSaving(true);
    const ok = await book.savePrices(prices);
    setSaving(false);
    if (!ok) return;
    onSaved(prices.length, storeName(store));
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Remember these prices?</DialogTitle>
          <DialogDescription>
            Check them against the {review.source}.
            {estimated
              ? ` It did not print ${estimated} pack ${estimated === 1 ? "size" : "sizes"}, so those are estimates: fix any that differ from the pack.`
              : ""}
            {unsized
              ? ` ${unsized} still ${unsized === 1 ? "says" : "say"} “size?” and cannot be compared until you add one.`
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="review-store">Store</Label>
          <Input
            id="review-store"
            list="review-stores"
            value={store}
            onChange={(e) => setStore(e.target.value)}
            placeholder="Patel Grocery"
          />
          <datalist id="review-stores">
            {book.stores.map((s) => (
              <option key={s.name} value={s.name} />
            ))}
          </datalist>
        </div>

        {review.source === "receipt" ? (
          <div className="space-y-1.5">
            <Label htmlFor="review-date">Bought on</Label>
            <Input
              id="review-date"
              type="date"
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            {date ? null : (
              <p className="text-xs font-semibold text-primary">
                The date could not be read. Set it, so the price is filed in the right place.
              </p>
            )}
          </div>
        ) : null}

        {entries.length ? (
          <ul className="space-y-2">
            {entries.map((e, i) => {
              const amount = readSize(e.size);
              const per =
                amount && amount.unit !== "pack" && Number(e.price) > 0
                  ? perUnit(Number(e.price), amount)
                  : null;
              return (
                <li key={i} className="rounded-xl bg-surface-2 p-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-primary"
                      checked={e.keep}
                      aria-label={`Remember ${e.name}`}
                      onChange={(ev) => patch(i, { keep: ev.target.checked })}
                    />
                    <Input
                      value={e.name}
                      aria-label="Item name"
                      onChange={(ev) => patch(i, { name: ev.target.value })}
                    />
                    {e.keep && !e.loose && review.source === "receipt" ? (
                      <label className="flex shrink-0 items-center gap-1 text-sm font-bold text-muted-foreground">
                        ×
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={e.count}
                          aria-label={`${e.name}: how many`}
                          className="w-14 text-center text-foreground"
                          onChange={(ev) => patch(i, { count: ev.target.value })}
                        />
                      </label>
                    ) : null}
                  </div>
                  {e.keep ? (
                    <div className="mt-2 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                      <Input
                        type="number"
                        inputMode="decimal"
                        value={e.price}
                        aria-label={`${e.name}: price in dollars`}
                        onChange={(ev) => patch(i, { price: ev.target.value })}
                      />
                      <SizeFields
                        label={e.name}
                        value={e.size}
                        onChange={(size) => patch(i, { size, guess: undefined })}
                      />
                    </div>
                  ) : null}
                  {e.keep && e.guess ? (
                    <p className="mt-1.5 text-xs font-semibold text-primary">
                      {e.guess === "estimated"
                        ? "≈ Size is an estimate, check the pack"
                        : "✓ Same size as last time"}
                    </p>
                  ) : null}
                  <p className="mt-1.5 truncate text-xs text-muted-foreground">
                    {e.printed}
                    {per ? ` • ${money(per.value)}/${per.label}` : ""}
                    {readCount(e.count) > 1 && review.source === "receipt"
                      ? ` • ${money(Number(e.price) * readCount(e.count))} in all`
                      : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No prices could be read from that photo.</p>
        )}

        <div className="flex gap-2">
          <Button
            className="flex-1"
            size="lg"
            disabled={saving || !kept.length}
            onClick={() => void save()}
          >
            Remember {kept.length}
          </Button>
          <Button variant="outline" size="lg" onClick={onClose}>
            Skip
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
