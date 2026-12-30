import { ChevronDown, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  likelyUnit,
  readSize,
  SizeFields,
  type SizeText,
} from "@/components/cart-beta/size-fields";
import { SCAN_MESSAGES } from "@/components/receipt-scanner";
import { Button } from "@/components/ui/button";
import type { PriceBook } from "@/hooks/use-price-book";
import { suggestSizes } from "@/lib/ai/sizes.functions";
import type { PriceRecord } from "@/lib/cart/split";
import { money } from "@/lib/cart/units";

const MAX = 40;

/** Prices saved without a pack size, and the quickest way to give them one. */
export function MissingSizes({ prices, book }: { prices: PriceRecord[]; book: PriceBook }) {
  const [open, setOpen] = useState(false);
  const [sizes, setSizes] = useState<Record<string, SizeText & { estimated: boolean }>>({});
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!prices.length) return null;

  const shown = prices.slice(0, MAX);
  const ready = shown.flatMap((price) => {
    const typed = sizes[price.id];
    const amount = typed ? readSize(typed) : null;
    return amount && amount.unit !== "pack" ? [{ price, amount }] : [];
  });

  const suggest = async () => {
    // Only what is still blank, so nothing typed is written over.
    const asking = shown.filter((p) => !sizes[p.id]?.qty);
    if (!asking.length) return;
    setBusy(true);
    try {
      const result = await suggestSizes({
        data: {
          items: asking.map((p) => ({
            name: p.itemName,
            printed: p.printedName.slice(0, 120),
            store: p.store,
          })),
        },
      });
      if (!result.ok) {
        toast.error(
          result.refusal === "model_busy"
            ? "The AI was too busy to answer. Try again in a minute."
            : SCAN_MESSAGES[result.refusal],
        );
        return;
      }
      const filled = result.sizes.flatMap((s) => {
        const unit = likelyUnit(s.unit);
        const price = asking[s.index];
        return unit && price
          ? [[price.id, { qty: String(s.qty), unit, estimated: true }] as const]
          : [];
      });
      setSizes((now) => ({ ...now, ...Object.fromEntries(filled) }));
      if (!filled.length) toast("No sizes it was sure enough of");
    } catch (error) {
      console.error("[sizes] suggestion failed:", error);
      toast.error("Could not get suggestions");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setSaving(true);
    const ok = await book.saveSizes(ready);
    setSaving(false);
    if (ok) toast.success(`Saved ${ready.length} ${ready.length === 1 ? "size" : "sizes"}`);
  };

  return (
    <section className="surface-card mb-4 overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="text-sm">
          <span className="block font-bold">
            {prices.length} {prices.length === 1 ? "price has" : "prices have"} no pack size
          </span>
          <span className="text-muted-foreground">Add them to compare stores</span>
        </span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open ? (
        <div className="space-y-3 border-t border-border p-4">
          <Button
            type="button"
            variant="secondary"
            className="w-full rounded-full"
            disabled={busy}
            onClick={() => void suggest()}
          >
            {busy ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            {busy ? "Working them out…" : "Suggest the usual sizes"}
          </Button>
          <ul className="space-y-3">
            {shown.map((p) => {
              const size = sizes[p.id];
              return (
                <li key={p.id}>
                  <p className="flex justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-semibold">{p.itemName}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {money(p.price)} • {p.store}
                    </span>
                  </p>
                  <div className="mt-1">
                    <SizeFields
                      label={p.itemName}
                      value={size ?? { qty: "", unit: "oz" }}
                      allowPack={false}
                      onChange={(v) => setSizes({ ...sizes, [p.id]: { ...v, estimated: false } })}
                    />
                  </div>
                  {size?.estimated ? (
                    <p className="mt-1 text-xs font-semibold text-primary">
                      ≈ Size is an estimate, check the pack
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Button
            className="w-full"
            size="lg"
            disabled={!ready.length || saving}
            onClick={() => void save()}
          >
            Save {ready.length} {ready.length === 1 ? "size" : "sizes"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
