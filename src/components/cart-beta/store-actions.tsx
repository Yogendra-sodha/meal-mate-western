import { ExternalLink, Loader2, MessageCircle, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { GroceryRow } from "@/hooks/use-grocery-list";
import type { PriceBook } from "@/hooks/use-price-book";
import { instacartList } from "@/lib/cart/instacart.functions";
import { packsFor, walmartCartUrl, whatsappUrl } from "@/lib/cart/links";
import { isInstacart, itemKey } from "@/lib/cart/names";
import { toBase } from "@/lib/cart/units";
import { formatQty } from "@/lib/planning";

/** Stores reached through Instacart, having no cart link of their own. */
const ON_INSTACART = new Set(["ShopRite", "Stop and Shop", "Costco", "Instacart"]);

/** Hands one store its part of the list, however that store can take it. */
export function StoreActions({
  store,
  rows,
  book,
  onPickProduct,
}: {
  store: string;
  /** what is still to buy there */
  rows: GroceryRow[];
  book: PriceBook;
  onPickProduct: (row: GroceryRow) => void;
}) {
  if (!rows.length) return null;
  const phone = book.stores.find((s) => s.name === store)?.phone ?? "";
  const text = `*${store || "Grocery list"}*\n${rows.map((r) => `• ${r.name} — ${formatQty(r.qty, r.unit)}`).join("\n")}`;

  return (
    <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
      {store === "Walmart" ? (
        <WalmartCart rows={rows} book={book} onPickProduct={onPickProduct} />
      ) : null}
      {ON_INSTACART.has(store) || isInstacart(store) ? (
        // Keyed on the list, so a changed list drops the page built for the old one.
        <InstacartPage key={text} store={store} rows={rows} />
      ) : null}
      <Button asChild variant="secondary" size="sm" className="rounded-full">
        <a href={whatsappUrl(text, phone)} target="_blank" rel="noopener noreferrer">
          <MessageCircle className="mr-1.5 h-4 w-4" />
          {phone ? "WhatsApp the store" : "WhatsApp this list"}
        </a>
      </Button>
    </div>
  );
}

function WalmartCart({
  rows,
  book,
  onPickProduct,
}: {
  rows: GroceryRow[];
  book: PriceBook;
  onPickProduct: (row: GroceryRow) => void;
}) {
  const ready: { id: string; count: number }[] = [];
  const unpicked: GroceryRow[] = [];
  for (const row of rows) {
    const pref = book.prefs[itemKey(row.name)];
    if (!pref?.walmartId) unpicked.push(row);
    else
      ready.push({
        id: pref.walmartId,
        count: packsFor(toBase(row.qty, row.unit), pref.walmartPack ?? null),
      });
  }
  return (
    <>
      {ready.length ? (
        <Button asChild size="sm" className="rounded-full">
          <a href={walmartCartUrl(ready)} target="_blank" rel="noopener noreferrer">
            <ShoppingBag className="mr-1.5 h-4 w-4" />
            Fill Walmart cart ({ready.length})
          </a>
        </Button>
      ) : null}
      {unpicked.length ? (
        <Button
          variant="outline"
          size="sm"
          className="rounded-full"
          onClick={() => onPickProduct(unpicked[0]!)}
        >
          Pick product: {unpicked[0]!.name}
          {unpicked.length > 1 ? ` (+${unpicked.length - 1})` : ""}
        </Button>
      ) : null}
    </>
  );
}

function InstacartPage({ store, rows }: { store: string; rows: GroceryRow[] }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  const build = async () => {
    setBusy(true);
    try {
      const result = await instacartList({
        data: {
          title: `${store} list`,
          items: rows.slice(0, 100).map((r) => {
            const amount = toBase(r.qty, r.unit);
            return {
              name: r.name.slice(0, 120),
              qty: amount?.qty ?? 1,
              unit: amount && amount.unit !== "pack" ? amount.unit : ("each" as const),
            };
          }),
        },
      });
      if (result.ok) setUrl(result.url);
      else
        toast.error(
          result.refusal === "not_configured"
            ? "Instacart is not connected yet: it needs an API key. WhatsApp works meanwhile."
            : "Instacart did not answer. Try again in a minute.",
        );
    } catch (error) {
      console.error("[instacart] failed:", error);
      toast.error("Could not reach Instacart");
    } finally {
      setBusy(false);
    }
  };

  // Two taps on purpose: a tab opened after waiting for an answer is a pop-up
  // to iOS, and gets blocked.
  return url ? (
    <Button asChild size="sm" className="rounded-full">
      <a href={url} target="_blank" rel="noopener noreferrer">
        <ExternalLink className="mr-1.5 h-4 w-4" />
        Open in Instacart, pick {store}
      </a>
    </Button>
  ) : (
    <Button size="sm" className="rounded-full" disabled={busy} onClick={() => void build()}>
      {busy ? (
        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
      ) : (
        <ShoppingBag className="mr-1.5 h-4 w-4" />
      )}
      Build Instacart list
    </Button>
  );
}
