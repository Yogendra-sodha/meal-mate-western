import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Search, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";

import { PageHeader, Screen } from "@/components/app-shell";
import { MissingSizes } from "@/components/cart-beta/missing-sizes";
import { ReceiptUpload } from "@/components/cart-beta/receipt-upload";
import { PastShops } from "@/components/past-shops";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePriceBook } from "@/hooks/use-price-book";
import { type BoughtItem, type Buy, matchesSearch, purchaseHistory } from "@/lib/cart/history";
import type { PriceRecord } from "@/lib/cart/split";
import { formatAmount, money, perUnit } from "@/lib/cart/units";
import { formatQty, parseISODate } from "@/lib/planning";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/bought")({
  head: () => ({
    meta: [
      { title: "Bought — Bachelor Dinner Planner" },
      {
        name: "description",
        content: "Look up anything the house has bought: where, when and what it cost.",
      },
    ],
  }),
  component: Bought,
});

/** Shown at first; a search looks through all of them. */
const PAGE = 40;

const day = (iso: string) =>
  parseISODate(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const amountOf = (p: PriceRecord) => ({ qty: p.baseQty, unit: p.baseUnit });

/**
 * How many packs a purchase was. The receipt's count when it has one, or the
 * filed shop's, which holds bare numbers only for things counted off a receipt.
 */
function countOf({ paid, qty, unit }: Buy): number {
  if (!paid || paid.loose) return 1;
  if (paid.count > 1) return paid.count;
  return unit === "" && qty && Number.isInteger(qty) ? qty : 1;
}

function unitPrice(p: PriceRecord): string | null {
  if (p.baseUnit === "pack") return null;
  const per = perUnit(p.price, amountOf(p));
  return `${money(per.value)}/${per.label}`;
}

function Bought() {
  const book = usePriceBook();
  const trips = useStore().state.trips;
  const [query, setQuery] = useState("");
  const [store, setStore] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);

  const items = useMemo(() => purchaseHistory(book.past, book.prices), [book.past, book.prices]);
  const stores = useMemo(() => {
    const count = new Map<string, number>();
    for (const item of items)
      for (const s of new Set(item.buys.map((b) => b.store).filter(Boolean)))
        count.set(s, (count.get(s) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [items]);

  // Things only ever looked up are left out until searched for: this page is
  // about what was bought.
  const found = items.filter(
    (i) =>
      (i.buys.length > 0 || query.trim() !== "") &&
      (!store || i.buys.some((b) => b.store === store)) &&
      matchesSearch(i, query),
  );
  const shops = book.past.filter((t) => t.store === store);
  const spent = shops.reduce((n, t) => n + (t.total ?? 0), 0);

  return (
    <Screen>
      <PageHeader
        title="Bought"
        subtitle="Where, when and what it cost"
        action={
          <Button
            asChild
            variant="secondary"
            size="icon"
            className="h-11 w-11 rounded-full"
            aria-label="Household and settings"
          >
            <Link to="/pantry">
              <Settings2 className="h-5 w-5" />
            </Link>
          </Button>
        }
      />

      {book.missing || book.loading ? null : (
        <div className="mb-4">
          <ReceiptUpload book={book} />
        </div>
      )}

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search what was bought"
          placeholder="Paneer, dhana, tomato…"
          className="h-12 rounded-full pl-10"
        />
      </div>

      {stores.length > 1 ? (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Store">
          {["", ...stores].map((s) => (
            <button
              key={s || "all"}
              type="button"
              aria-pressed={store === s}
              onClick={() => setStore(s)}
              className={cn(
                "rounded-full px-3 py-1.5 text-xs font-bold",
                store === s
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface-2 text-muted-foreground",
              )}
            >
              {s || "All stores"}
            </button>
          ))}
        </div>
      ) : null}

      {store && shops.length ? (
        <p className="mb-4 text-sm text-muted-foreground">
          {shops.length} saved {shops.length === 1 ? "shop" : "shops"} at {store}
          {spent > 0 ? `, ${money(spent)} in all` : ""}.
        </p>
      ) : null}

      <MissingSizes prices={book.prices.filter((p) => p.baseUnit === "pack")} book={book} />

      {book.failed ? (
        <div className="surface-card mb-4 flex items-center justify-between gap-3 p-4 text-sm">
          <p>Could not load what was bought.</p>
          <Button size="sm" variant="secondary" onClick={book.retry}>
            Try again
          </Button>
        </div>
      ) : found.length ? (
        <ul className="surface-card divide-y divide-border overflow-hidden">
          {found.slice(0, limit).map((item) => (
            <li key={item.key}>
              <ItemEntry
                item={item}
                store={store}
                open={open === item.key}
                onToggle={() => setOpen(open === item.key ? null : item.key)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="surface-card p-6 text-center text-sm text-muted-foreground">
          {book.loading
            ? "Loading…"
            : query || store
              ? "Nothing bought by that name here."
              : "Nothing yet. Scan a receipt in Cart beta, or upload old ones above."}
        </p>
      )}
      {found.length > limit ? (
        <Button
          variant="outline"
          className="mt-3 w-full rounded-full"
          onClick={() => setLimit(limit + PAGE)}
        >
          Show more ({found.length - limit})
        </Button>
      ) : null}

      <PastShops trips={trips} className="mt-5" />
    </Screen>
  );
}

function ItemEntry({
  item,
  store,
  open,
  onToggle,
}: {
  item: BoughtItem;
  /** when set, the summary is of this store's purchases */
  store: string;
  open: boolean;
  onToggle: () => void;
}) {
  const last = item.buys.find((b) => !store || b.store === store);
  const best = item.cheapest;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0">
          <span className="block truncate font-bold">{item.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {last
              ? `${last.store || "Store not noted"} • ${day(last.on)}${
                  item.buys.length > 1 ? ` • ${item.buys.length} trips` : ""
                }`
              : "Not bought, only looked up"}
          </span>
          {best ? (
            <span className="block truncate text-xs font-semibold text-primary">
              Cheapest: {best.store} {unitPrice(best)}
            </span>
          ) : null}
        </span>
        <span className="text-right tabular-nums">
          {last?.paid ? (
            <>
              <span className="block font-bold">
                {money(last.paid.price)}
                {countOf(last) > 1 ? ` × ${countOf(last)}` : ""}
              </span>
              <span className="block text-xs text-muted-foreground">
                {unitPrice(last.paid) ?? "size?"}
              </span>
            </>
          ) : null}
        </span>
        <ChevronRight
          className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div className="space-y-3 bg-surface-2 px-4 py-3 text-sm">
          {item.buys.length ? (
            <ul className="space-y-2">
              {item.buys.map((b, i) => (
                <BuyLine key={i} buy={b} />
              ))}
            </ul>
          ) : null}
          {item.seen.length ? (
            <div>
              <p className="mb-1 text-xs font-bold text-muted-foreground">Seen, not bought</p>
              <ul className="space-y-2">
                {item.seen.slice(0, 5).map((p) => (
                  <BuyLine key={p.id} buy={{ on: p.seenOn, store: p.store, paid: p }} />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function BuyLine({ buy }: { buy: Buy }) {
  const { paid } = buy;
  const count = countOf(buy);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
      <span className="min-w-0">
        <span className="block font-semibold">{buy.store || "Store not noted"}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {day(buy.on)}
          {paid?.printedName ? ` • ${paid.printedName}` : ""}
        </span>
      </span>
      <span className="text-right tabular-nums">
        {paid ? (
          <>
            <span className="block font-semibold">
              {money(paid.price)}
              {paid.baseUnit === "pack" ? "" : ` for ${formatAmount(amountOf(paid))}`}
              {count > 1 ? ` × ${count}` : ""}
            </span>
            <span className="block text-xs text-muted-foreground">
              {unitPrice(paid) ?? "pack size not known"}
              {count > 1 ? ` • ${money(paid.price * count)} in all` : ""}
            </span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            {buy.qty ? formatQty(buy.qty, buy.unit ?? "") : ""}, price not saved
          </span>
        )}
      </span>
    </li>
  );
}
