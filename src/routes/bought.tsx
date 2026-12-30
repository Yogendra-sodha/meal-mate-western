import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, Search, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";

import { PageHeader, Screen } from "@/components/app-shell";
import { MissingSizes } from "@/components/cart-beta/missing-sizes";
import { useReceiptUploadButton } from "@/components/cart-beta/receipt-upload";
import { PastShops } from "@/components/past-shops";
import { StoreBadge } from "@/components/store-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePriceBook } from "@/hooks/use-price-book";
import {
  type BoughtItem,
  type Buy,
  groupByShop,
  instacartMarkup,
  matchesSearch,
  purchaseHistory,
} from "@/lib/cart/history";
import { storeName } from "@/lib/cart/names";
import type { PriceRecord } from "@/lib/cart/split";
import { formatAmount, money, perUnit } from "@/lib/cart/units";
import { parseISODate } from "@/lib/planning";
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

/** Shops shown at first; the rest follow on asking. */
const PAGE = 8;

function day(iso: string): string {
  const date = parseISODate(iso);
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    // Only when it is not the obvious one.
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
}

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

/**
 * What was bought, laid out as a statement: a block per shop, and in it one
 * line per item with the money down the right-hand side. Everything beyond
 * that is behind a tap on the item.
 */
function Bought() {
  const book = usePriceBook();
  const trips = useStore().state.trips;
  const upload = useReceiptUploadButton(book);
  const [view, setView] = useState<"items" | "shops">("items");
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

  const found = items.filter((i) => matchesSearch(i, query));
  const groups = groupByShop(found, store);
  // Things only ever looked up are left out until searched for: this page is
  // about what was bought.
  const lookedUp = query.trim() && !store ? found.filter((i) => !i.buys.length) : [];

  const row = (item: BoughtItem, buy: Buy) => (
    <ItemRow
      key={item.key}
      item={item}
      buy={buy}
      open={open === item.key}
      onToggle={() => setOpen(open === item.key ? null : item.key)}
    />
  );

  return (
    <Screen>
      <PageHeader
        title="Bought"
        action={
          <div className="flex items-center gap-2">
            {upload.button}
            <Button
              asChild
              variant="ghost"
              size="icon"
              className="h-10 w-10 rounded-full bg-surface-2"
              aria-label="Household and settings"
            >
              <Link to="/pantry">
                <Settings2 className="h-5 w-5" />
              </Link>
            </Button>
          </div>
        }
      />
      {upload.below}

      <div
        role="tablist"
        aria-label="View"
        className="mb-3 grid grid-cols-2 gap-1 rounded-full bg-surface-2 p-1"
      >
        {(["items", "shops"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={cn(
              "rounded-full py-2 text-sm font-bold capitalize transition-colors",
              view === v ? "bg-background shadow-sm" : "text-muted-foreground",
            )}
          >
            {v}
          </button>
        ))}
      </div>

      {view === "items" ? (
        <div className="mb-3 flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search what was bought"
              placeholder="Search"
              className="h-11 rounded-full pl-10"
            />
          </div>
          <MissingSizes prices={book.prices.filter((p) => p.baseUnit === "pack")} book={book} />
        </div>
      ) : null}

      {stores.length > 1 ? (
        // One line that scrolls, out to the screen's edges, rather than a block
        // that grows a row with every new store.
        <div
          role="group"
          aria-label="Store"
          className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {["", ...stores].map((s) => (
            <button
              key={s || "all"}
              type="button"
              aria-pressed={store === s}
              onClick={() => setStore(s)}
              className={cn(
                "flex h-9 shrink-0 items-center gap-1.5 rounded-full border text-xs font-bold",
                s ? "pl-1.5 pr-3" : "px-4",
                store === s
                  ? "border-primary bg-primary-container text-primary-container-foreground"
                  : "border-border text-muted-foreground",
              )}
            >
              {s ? <StoreBadge store={s} size="sm" /> : null}
              {s || "All"}
            </button>
          ))}
        </div>
      ) : null}

      {view === "shops" ? (
        <PastShops trips={trips.filter((t) => !store || storeName(t.store ?? "") === store)} />
      ) : book.failed ? (
        <div className="surface-card flex items-center justify-between gap-3 p-4 text-sm">
          <p>Could not load what was bought.</p>
          <Button size="sm" variant="secondary" onClick={book.retry}>
            Try again
          </Button>
        </div>
      ) : groups.length || lookedUp.length ? (
        <div className="space-y-3">
          {groups.slice(0, limit).map((g) => (
            <section key={`${g.on}|${g.store}`} className="surface-card overflow-hidden">
              <h2 className="flex items-center gap-2.5 bg-surface-2 px-4 py-2">
                <StoreBadge store={g.store} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold">
                  {g.store || "Store not noted"}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">{day(g.on)}</span>
              </h2>
              <ul className="divide-y divide-border">
                {g.entries.map(({ item, buy }) => row(item, buy))}
              </ul>
            </section>
          ))}
          {lookedUp.length ? (
            <section className="surface-card overflow-hidden">
              <h2 className="bg-surface-2 px-4 py-3 text-sm font-bold">Not bought yet</h2>
              <ul className="divide-y divide-border">
                {lookedUp.map((item) => {
                  const seen = item.seen[0]!;
                  return row(item, { on: seen.seenOn, store: seen.store, paid: seen });
                })}
              </ul>
            </section>
          ) : null}
          {groups.length > limit ? (
            <Button
              variant="outline"
              className="w-full rounded-full"
              onClick={() => setLimit(limit + PAGE)}
            >
              Show more
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="surface-card p-6 text-center text-sm text-muted-foreground">
          {book.loading
            ? "Loading…"
            : query || store
              ? "Nothing found"
              : "Scan or upload a receipt to start"}
        </p>
      )}
    </Screen>
  );
}

/** One item: what it is on the left, what it cost on the right. */
function ItemRow({
  item,
  buy,
  open,
  onToggle,
}: {
  item: BoughtItem;
  buy: Buy;
  open: boolean;
  onToggle: () => void;
}) {
  const { paid } = buy;
  const count = countOf(buy);
  const best = item.compare[0];
  // Against what was paid where that compares, and by enough to matter: the
  // same price somewhere else is not a saving.
  const saves =
    !!best &&
    (!paid ||
      paid.baseUnit !== best.baseUnit ||
      best.price / best.baseQty < (paid.price / paid.baseQty) * 0.99);
  const cheaper = best && best.store !== buy.store && saves ? best : null;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-left"
      >
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-semibold">{item.name}</span>
            {count > 1 ? (
              <span className="shrink-0 rounded-md bg-surface-2 px-1.5 text-xs font-bold text-muted-foreground">
                ×{count}
              </span>
            ) : null}
          </span>
          {cheaper ? (
            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-success/15 py-0.5 pl-0.5 pr-2 text-xs font-bold text-success">
              <StoreBadge store={cheaper.store} size="sm" />
              <ArrowDown className="h-3 w-3" aria-hidden />
              <span className="sr-only">Cheaper at {cheaper.store}: </span>
              {unitPrice(cheaper)}
            </span>
          ) : null}
        </span>
        <span className="text-right tabular-nums">
          <span className={cn("block font-bold", !paid && "text-muted-foreground")}>
            {paid ? money(paid.price) : "—"}
          </span>
          {paid && unitPrice(paid) ? (
            <span className="block text-xs text-muted-foreground">{unitPrice(paid)}</span>
          ) : null}
        </span>
      </button>
      {open ? <ItemDetail item={item} /> : null}
    </li>
  );
}

function ItemDetail({ item }: { item: BoughtItem }) {
  const rate = (p: PriceRecord) => p.price / p.baseQty;
  const dearest = item.compare.at(-1);
  const markup = instacartMarkup(item.compare);
  // Looked-up prices are already in the bars where they can be compared.
  const lines = [
    ...item.buys,
    ...(item.compare.length
      ? []
      : item.seen.map((p): Buy => ({ on: p.seenOn, store: p.store, paid: p }))),
  ];
  return (
    <div className="space-y-4 bg-surface-2/60 px-4 py-3.5">
      {dearest ? (
        <ul className="space-y-1.5" aria-label="Price by store">
          {item.compare.map((p, i) => (
            <li
              key={p.id}
              className="grid grid-cols-[1.25rem_minmax(0,1fr)_4.75rem] items-center gap-2.5"
            >
              <StoreBadge store={p.store} size="sm" />
              <span className="h-2 overflow-hidden rounded-full bg-border/60">
                <span
                  className={cn(
                    "block h-full rounded-full",
                    i === 0 ? "bg-success" : "bg-muted-foreground/45",
                  )}
                  style={{ width: `${Math.max(4, (rate(p) / rate(dearest)) * 100)}%` }}
                />
              </span>
              <span
                className={cn(
                  "text-right text-xs font-bold tabular-nums",
                  i === 0 ? "text-success" : "text-muted-foreground",
                )}
              >
                <span className="sr-only">{p.store} </span>
                {unitPrice(p)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {markup && markup.percent !== 0 ? (
        <p
          className={cn(
            "text-xs font-bold",
            markup.percent > 0 ? "text-destructive" : "text-success",
          )}
        >
          Instacart {markup.percent > 0 ? "+" : "−"}
          {Math.abs(markup.percent)}% vs {markup.store}
        </p>
      ) : null}
      <ul className="space-y-2" aria-label="History">
        {lines.map((buy, i) => {
          const { paid } = buy;
          const count = countOf(buy);
          return (
            <li
              key={i}
              className="grid grid-cols-[1.25rem_4.75rem_minmax(0,1fr)_auto] items-center gap-2.5 text-xs"
            >
              <StoreBadge store={buy.store} size="sm" />
              <span className="font-semibold">
                <span className="sr-only">{buy.store} </span>
                {day(buy.on)}
              </span>
              <span className="truncate text-muted-foreground">
                {paid && paid.baseUnit !== "pack" ? formatAmount(amountOf(paid)) : ""}
                {count > 1 ? ` ×${count}` : ""}
              </span>
              <span className="text-right font-bold tabular-nums">
                {paid ? money(paid.price * count) : "—"}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
