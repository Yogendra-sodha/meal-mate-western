import { ExternalLink, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { readSize, SizeFields, sizeText } from "@/components/cart-beta/size-fields";
import { WalmartSearch } from "@/components/cart-beta/walmart-search";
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
import type { GroceryRow } from "@/hooks/use-grocery-list";
import type { PriceBook } from "@/hooks/use-price-book";
import { walmartId, walmartSearchUrl } from "@/lib/cart/links";
import { itemKey } from "@/lib/cart/names";
import { formatAmount, money, perUnit } from "@/lib/cart/units";
import type { WalmartMatch } from "@/lib/cart/walmart-results";
import { formatQty, shortDayLabel } from "@/lib/planning";

/** Everything known about one item: its prices, its store, its Walmart product. */
export function ItemDialog({
  row,
  book,
  onRemove,
  onClose,
}: {
  row: GroceryRow;
  book: PriceBook;
  onRemove: () => void;
  onClose: () => void;
}) {
  const key = itemKey(row.name);
  const pref = book.prefs[key] ?? {};
  const history = book.prices.filter((p) => p.itemKey === key);
  const enabled = book.stores.filter((s) => s.enabled);

  const [store, setStore] = useState(enabled[0]?.name ?? "");
  const [price, setPrice] = useState("");
  const [size, setSize] = useState({ qty: "1", unit: "lb" });
  const [product, setProduct] = useState(pref.walmartId ?? "");
  const [pack, setPack] = useState(() => sizeText(pref.walmartPack));

  const [matches, setMatches] = useState<WalmartMatch[]>([]);
  const [saving, setSaving] = useState(false);
  const current = history.find((p) => p.store === "Walmart" && p.source === "flyer");

  const pick = async (match: WalmartMatch) => {
    setSaving(true);
    const ok = await book.saveWalmartPicks([{ name: row.name, match, size: match.size }]);
    setSaving(false);
    if (!ok) return;
    setMatches([]);
    setProduct(match.id);
    setPack(sizeText(match.size ?? undefined));
    toast.success("Walmart product and price saved");
  };

  const addPrice = async () => {
    const amount = readSize(size);
    if (!(Number(price) > 0) || !amount || !store) {
      toast.error("Enter a price and the size it is for");
      return;
    }
    const ok = await book.savePrices([
      // Sold by the pound is loose; "4 lb bag" is a pack. One of a unit is how
      // shelves write the first.
      {
        name: row.name,
        store,
        price: Number(price),
        amount,
        loose: Number(size.qty) === 1 && (size.unit === "lb" || size.unit === "kg"),
        source: "manual",
      },
    ]);
    if (ok) {
      setPrice("");
      toast.success("Price saved");
    }
  };

  const saveProduct = async () => {
    const id = product.trim() ? walmartId(product) : null;
    if (product.trim() && !id) {
      toast.error("Paste the link of a product page on walmart.com");
      return;
    }
    const amount = readSize(pack);
    const ok = await book.savePref(key, {
      ...pref,
      walmartId: id ?? undefined,
      walmartPack: id && amount ? amount : undefined,
    });
    if (ok) toast.success(id ? "Walmart will remember this one" : "Walmart product cleared");
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row.name}</DialogTitle>
          <DialogDescription>
            {formatQty(row.qty, row.unit)}
            {row.note ? ` • ${row.note}` : ""}
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-1.5">
          <Label htmlFor="item-pin">Buy it at</Label>
          <select
            id="item-pin"
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={pref.pinnedStore ?? ""}
            onChange={(e) =>
              void book.savePref(key, { ...pref, pinnedStore: e.target.value || undefined })
            }
          >
            <option value="">Wherever is cheapest</option>
            {book.stores.map((s) => (
              <option key={s.name} value={s.name}>
                Always {s.name}
              </option>
            ))}
          </select>
        </section>

        <section>
          <h3 className="text-sm font-bold">Prices seen</h3>
          {history.length ? (
            <ul className="mt-1.5 max-h-52 divide-y divide-border overflow-y-auto rounded-xl bg-surface-2 px-3">
              {history.slice(0, 30).map((p) => {
                const amount = { qty: p.baseQty, unit: p.baseUnit };
                const per = perUnit(p.price, amount);
                return (
                  <li
                    key={p.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 py-2 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{p.store}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {shortDayLabel(p.seenOn)} • {money(p.price)} for {formatAmount(amount)}
                      </span>
                    </span>
                    <span className="font-bold tabular-nums">
                      {money(per.value)}/{per.label}
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete the ${p.store} price`}
                      className="grid h-8 w-8 place-items-center text-muted-foreground"
                      onClick={() => void book.removePrice(p.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              None yet. Scan a receipt that has it, or type one below.
            </p>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select
              aria-label="Store for the new price"
              className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
              value={store}
              onChange={(e) => setStore(e.target.value)}
            >
              {book.stores.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
            <Input
              type="number"
              inputMode="decimal"
              aria-label="Price in dollars"
              placeholder="$ price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <div className="col-span-2">
              <SizeFields label="New price" value={size} onChange={setSize} />
            </div>
            <Button variant="secondary" className="col-span-2 h-9" onClick={() => void addPrice()}>
              Add price
            </Button>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-bold">Walmart product</h3>
          <p className="text-sm text-muted-foreground">
            {pref.walmartId
              ? (current?.printedName ?? `Product ${pref.walmartId}`)
              : "None picked yet. Search, then tap the right one."}
          </p>
          <WalmartSearch name={row.name} qty={row.qty} unit={row.unit} onResults={setMatches} />
          {matches.length ? (
            <ul className="divide-y divide-border rounded-xl bg-surface-2 px-3">
              {matches.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void pick(m)}
                    className="grid w-full grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2.5 py-2 text-left text-sm"
                  >
                    {m.image ? (
                      <img
                        src={m.image}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-lg bg-white object-contain"
                      />
                    ) : (
                      <span className="h-10 w-10 rounded-lg bg-background" />
                    )}
                    <span className="line-clamp-2">{m.title}</span>
                    <span className="font-bold tabular-nums">{money(m.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-primary">
              Paste a link instead
            </summary>
            <div className="mt-2 space-y-2">
              <a
                href={walmartSearchUrl(row.name)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm font-semibold text-primary"
              >
                Find it <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <p className="text-xs text-muted-foreground">
                Open the one you like, copy its link and paste it here once. With the pack size, the
                cart also gets the right number of packs.
              </p>
              <Input
                value={product}
                aria-label="Walmart product link"
                placeholder="walmart.com/ip/…"
                onChange={(e) => setProduct(e.target.value)}
              />
              <div className="grid gap-2">
                <SizeFields
                  label="Walmart pack"
                  value={pack}
                  onChange={setPack}
                  allowPack={false}
                />
                <Button variant="secondary" className="h-9" onClick={() => void saveProduct()}>
                  Save product
                </Button>
              </div>
            </div>
          </details>
        </section>

        <Button
          variant="ghost"
          className="text-destructive"
          onClick={() => {
            onRemove();
            onClose();
          }}
        >
          <Trash2 className="mr-1.5 h-4 w-4" /> Remove from the list
        </Button>
      </DialogContent>
    </Dialog>
  );
}
