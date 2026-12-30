import { createFileRoute } from "@tanstack/react-router";
import { Check, Database, Settings2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { PageHeader, Screen } from "@/components/app-shell";
import { FlyerScanner } from "@/components/cart-beta/flyer-scanner";
import { ItemDialog } from "@/components/cart-beta/item-dialog";
import { NudgeList } from "@/components/cart-beta/nudge-list";
import { PriceReviewDialog, type PriceReview } from "@/components/cart-beta/price-review-dialog";
import { ReceiptUpload } from "@/components/cart-beta/receipt-upload";
import { StoreActions } from "@/components/cart-beta/store-actions";
import { WalmartPrices } from "@/components/cart-beta/walmart-prices";
import { StoresDialog } from "@/components/cart-beta/stores-dialog";
import { AddItemDialog, EditAmountDialog, FinishShopDialog } from "@/components/grocery-dialogs";
import { GroceryVersionSwitch } from "@/components/grocery-version-switch";
import { PastShops } from "@/components/past-shops";
import { ReceiptScanner, type ScannedReceipt } from "@/components/receipt-scanner";
import { Staples } from "@/components/staples";
import { SwipeToDelete } from "@/components/swipe-to-delete";
import { Button } from "@/components/ui/button";
import { type GroceryRow, useGroceryList } from "@/hooks/use-grocery-list";
import { CART_MIGRATION, usePriceBook } from "@/hooks/use-price-book";
import { itemKey } from "@/lib/cart/names";
import { priceNudges, restockNudges } from "@/lib/cart/nudges";
import { habitBuys } from "@/lib/cart/staples";
import {
  type Assignment,
  daysBetween,
  latestByStore,
  planSplits,
  recommend,
  STALE_DAYS,
} from "@/lib/cart/split";
import { money, perUnit, toBase } from "@/lib/cart/units";
import { formatQty, toISODate, weekRangeLabel } from "@/lib/planning";
import type { Category } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/grocery-beta")({
  validateSearch: (search: Record<string, unknown>) => ({
    week: Number(search["week"] ?? 0) || 0,
  }),
  head: () => ({
    meta: [
      { title: "Cart beta — Bachelor Dinner Planner" },
      {
        name: "description",
        content: "The week's groceries split across stores by price, ready to send to each one.",
      },
    ],
  }),
  component: CartBeta,
});

function CartBeta() {
  const { week } = Route.useSearch();
  const list = useGroceryList(week);
  const book = usePriceBook();
  const { rows, bought, store, state } = list;
  const today = toISODate(new Date());

  const [review, setReview] = useState<PriceReview | null>(null);
  /** what became of the last scan, on screen until dismissed */
  const [outcome, setOutcome] = useState<
    { saved: number; store: string } | { unsaved: PriceReview } | null
  >(null);
  const [storesOpen, setStoresOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [editing, setEditing] = useState<GroceryRow | null>(null);
  /** how many stops, once chosen by hand; null follows the recommendation */
  const [stops, setStops] = useState<number | null>(null);

  const enabled = useMemo(
    () => book.stores.filter((s) => s.enabled).map((s) => s.name),
    [book.stores],
  );

  // Where each thing was last bought, newest shop first, among the stores
  // being considered: a one-off trip elsewhere should not hide the usual one.
  const usual = useMemo(() => {
    const map = new Map<string, string>();
    for (const trip of book.past) {
      if (!trip.store || !enabled.includes(trip.store)) continue;
      for (const item of trip.items) {
        const key = itemKey(item.name);
        if (!map.has(key)) map.set(key, trip.store);
      }
    }
    return map;
  }, [book.past, enabled]);

  // Ticked items stay in the plan. Leaving them out would re-plan the rest
  // with every tick, and move things between stores halfway down an aisle.
  const plans = useMemo(
    () =>
      planSplits(
        rows.map((r) => {
          const key = itemKey(r.name);
          return {
            id: r.id,
            key,
            need: toBase(r.qty, r.unit),
            pinned: book.prefs[key]?.pinnedStore,
            // Failing a past shop, somewhere known to sell it: a price that
            // cannot be compared still says that much.
            usual:
              usual.get(key) ??
              latestByStore(book.prices, key).find((p) => enabled.includes(p.store))?.store,
          };
        }),
        enabled,
        book.prices,
        book.minSaving,
      ),
    [rows, book.prefs, enabled, book.prices, book.minSaving, usual],
  );
  const best = useMemo(() => recommend(plans, book.minSaving), [plans, book.minSaving]);
  const plan = plans.find((p) => p.stores.length === stops) ?? best;
  const oneStop = plans.find((p) => p.stores.length === 1);
  const saving = plan && oneStop && plan !== oneStop ? oneStop.score - plan.score : 0;

  // Prices that can be compared, even where an amount cannot be costed.
  const keys = new Set(rows.map((r) => itemKey(r.name)));
  const comparable = book.prices.some(
    (p) => keys.has(p.itemKey) && p.baseUnit !== "pack" && enabled.includes(p.store),
  );

  const nudges = useMemo(() => {
    const onList = new Set(rows.map((r) => itemKey(r.name)));
    const have = new Set([
      ...onList,
      ...state.inventory.filter((i) => i.qty > 0).map((i) => itemKey(i.name)),
    ]);
    return [
      ...restockNudges(habitBuys(book.past, book.prices), have, today),
      ...priceNudges(book.prices, onList, today),
    ];
  }, [rows, state.inventory, book.past, book.prices, today]);

  const names = rows.map((r) => r.name);

  const onReceipt = async (result: ScannedReceipt) => {
    setOutcome(null);
    const added = await list.applyReceipt(result);
    if (!book.missing && result.printed.some((l) => l.price > 0))
      setReview({
        source: "receipt",
        store: result.store,
        lines: result.printed,
        // Just scanned at the shop, so today is a fair guess where none was read.
        date: result.purchasedOn || today,
      });
    return added;
  };

  const openRow = rows.find((r) => r.id === openItem);

  return (
    <Screen>
      <PageHeader
        title="Cart beta"
        subtitle={weekRangeLabel(list.dates[0]!, list.dates[list.dates.length - 1]!)}
        action={
          <Button
            variant="secondary"
            size="icon"
            className="h-11 w-11 rounded-full"
            onClick={() => setStoresOpen(true)}
            disabled={book.missing || book.loading}
            aria-label="Your stores"
          >
            <Settings2 className="h-5 w-5" />
          </Button>
        }
      />

      <GroceryVersionSwitch current="beta" week={week} />
      <Staples rows={rows} />

      {book.missing ? (
        <div className="surface-card mb-4 flex gap-3 p-4 text-sm">
          <Database className="h-5 w-5 shrink-0 text-primary" />
          <p>
            <span className="font-bold">One step left: the database update.</span> Run{" "}
            <code className="break-all">{CART_MIGRATION}</code> in Supabase, then reload. Until then
            prices, stores and Walmart products cannot be saved.
          </p>
        </div>
      ) : null}
      {book.failed ? (
        <div className="surface-card mb-4 flex items-center justify-between gap-3 p-4 text-sm">
          <p>Could not load your prices.</p>
          <Button size="sm" variant="secondary" onClick={book.retry}>
            Try again
          </Button>
        </div>
      ) : null}

      <div className="mb-4 space-y-2.5 rounded-2xl bg-primary-container px-4 py-3 text-primary-container-foreground">
        <p className="text-sm font-bold">
          {bought}/{rows.length} items picked up
        </p>
        <ReceiptScanner
          listNames={names}
          onScanned={onReceipt}
          label="Scan a receipt, remember prices"
        />
        {book.missing ? null : <ReceiptUpload book={book} />}
        {book.missing ? null : (
          <FlyerScanner
            listNames={names}
            onScanned={(r) => setReview({ source: "flyer", store: r.store, lines: r.printed })}
          />
        )}
        {!book.missing && !book.loading && rows.length && enabled.includes("Walmart") ? (
          <WalmartPrices rows={rows} book={book} today={today} />
        ) : null}
        {bought > 0 ? (
          <Button
            className="h-10 w-full rounded-full"
            onClick={() => list.setFinishOpen(true)}
            disabled={list.finishing}
          >
            <Check className="mr-1 h-4 w-4" />
            Done shopping ({bought} {bought === 1 ? "item" : "items"})
          </Button>
        ) : null}
      </div>

      {outcome ? (
        <div role="status" className="surface-card mb-4 flex items-center gap-3 p-4 text-sm">
          <p className="min-w-0 flex-1 font-bold">
            {"saved" in outcome
              ? `✅ ${outcome.saved} ${outcome.saved === 1 ? "price" : "prices"} saved from ${outcome.store}`
              : "⚠️ Prices from that scan are not saved"}
          </p>
          {"unsaved" in outcome ? (
            <Button
              size="sm"
              className="rounded-full"
              onClick={() => {
                setReview(outcome.unsaved);
                setOutcome(null);
              }}
            >
              Review them
            </Button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setOutcome(null)}
            className="grid h-8 w-8 shrink-0 place-items-center text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      <NudgeList
        nudges={nudges}
        onAdd={(n) => {
          store.addToCart({
            name: n.name,
            qty: n.last.qty,
            unit: n.last.unit,
            category: n.last.category as Category,
          });
          toast.success(`${n.name} added`);
        }}
      />

      {plan ? (
        <section className="surface-card mb-4 p-4">
          <h2 className="font-bold">
            {plan.stores.length
              ? plan.stores
                  .map((s) => `${s} for ${plan.assignments.filter((a) => a.store === s).length}`)
                  .join(", ")
              : "No stores picked yet"}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {plan.priced === 0
              ? comparable
                ? "Lowest price first. Set an amount like 2 lb to see the cost."
                : "No prices saved yet, so items go where you last bought them. Scan a receipt from each store, or get Walmart prices, to compare."
              : `About ${money(plan.total)} for the ${plan.priced} of ${rows.length} items with a price there.${
                  saving >= 0.01 ? ` Saves about ${money(saving)} over one stop.` : ""
                }`}
          </p>
          {plans.length > 1 ? (
            <div className="mt-3 flex gap-2" role="group" aria-label="Number of stops">
              {plans.map((p) => (
                <button
                  key={p.stores.length}
                  type="button"
                  aria-pressed={p === plan}
                  onClick={() => setStops(p === best ? null : p.stores.length)}
                  className={cn(
                    "flex-1 rounded-xl border px-2 py-2 text-center text-xs font-semibold",
                    p === plan
                      ? "border-primary bg-primary-container text-primary-container-foreground"
                      : "border-border",
                  )}
                >
                  {p.stores.length} {p.stores.length === 1 ? "stop" : "stops"}
                  <span className="block font-normal">{p === best ? "Best" : "\u00a0"}</span>
                </button>
              ))}
            </div>
          ) : null}
        </section>
      ) : (
        <p className="surface-card mb-4 p-6 text-center text-sm text-muted-foreground">
          {list.shoppedTrip
            ? "Everything for this week is bought."
            : "Nothing to buy — plan some dinners first, or add an item below."}
        </p>
      )}

      <div className="space-y-4">
        {/* "" gathers what has no store yet, and shows only when something does. */}
        {[...(plan?.stores ?? []), ""].map((name) => {
          const here = (plan?.assignments ?? []).flatMap((a) => {
            const row = a.store === name ? rows.find((r) => r.id === a.itemId) : undefined;
            return row ? [{ row, assignment: a }] : [];
          });
          if (!here.length) return null;
          const subtotal = here.reduce((n, h) => n + (h.assignment.cost ?? 0), 0);
          return (
            <section key={name || "none"} className="surface-card overflow-hidden">
              <div className="flex items-center justify-between gap-3 bg-surface-2 px-4 py-2.5">
                <h2 className="min-w-0 truncate text-sm font-bold">
                  {name ? `🛒 ${name}` : "❔ No store yet"} ({here.length})
                </h2>
                {subtotal > 0 ? (
                  <span className="shrink-0 text-sm font-bold text-primary">
                    ~{money(subtotal)}
                  </span>
                ) : null}
              </div>
              <ul>
                {here.map(({ row, assignment }) => (
                  <li key={row.id} className="border-b border-border last:border-0">
                    <SwipeToDelete onDelete={() => list.removeRow(row)}>
                      <ItemRow
                        row={row}
                        assignment={assignment}
                        prices={latestByStore(
                          book.prices,
                          itemKey(row.name),
                          toBase(row.qty, row.unit)?.unit,
                        )}
                        today={today}
                        onOpen={() => setOpenItem(row.id)}
                        onEdit={() => setEditing(row)}
                      />
                    </SwipeToDelete>
                  </li>
                ))}
              </ul>
              <StoreActions
                store={name}
                rows={here.filter((h) => !h.row.done).map((h) => h.row)}
                book={book}
                onPickProduct={(row) => setOpenItem(row.id)}
              />
            </section>
          );
        })}
      </div>

      <div className="mt-4">
        <AddItemDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          onAdd={store.addToCart}
          dishes={list.weekDishes}
        />
      </div>

      <PastShops
        trips={state.trips}
        className="mt-5"
        onlyWeek={list.weekStart}
        title="Shops for this week"
      />

      {/* One question at a time: the prices first, then whether the shop is done. */}
      {review ? (
        <PriceReviewDialog
          review={review}
          book={book}
          onSaved={(saved, from) => {
            setOutcome({ saved, store: from });
            setReview(null);
          }}
          onClose={() => {
            setOutcome({ unsaved: review });
            setReview(null);
          }}
        />
      ) : (
        <FinishShopDialog list={list} />
      )}
      {storesOpen ? <StoresDialog book={book} onClose={() => setStoresOpen(false)} /> : null}
      {openRow ? (
        <ItemDialog
          key={openRow.id}
          row={openRow}
          book={book}
          onRemove={() => list.removeRow(openRow)}
          onClose={() => setOpenItem(null)}
        />
      ) : null}
      {editing ? (
        <EditAmountDialog
          row={editing}
          onClose={() => setEditing(null)}
          onSave={(qty, unit) => list.saveAmount(editing, qty, unit)}
          {...(editing.source === "planned" && editing.key
            ? { onResetToComputed: () => store.clearLineOverride(editing.key!) }
            : {})}
        />
      ) : null}
    </Screen>
  );
}

function ItemRow({
  row,
  assignment,
  prices,
  today,
  onOpen,
  onEdit,
}: {
  row: GroceryRow;
  assignment: Assignment;
  prices: ReturnType<typeof latestByStore>;
  today: string;
  onOpen: () => void;
  onEdit: () => void;
}) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 bg-background px-4 py-3">
      <button
        type="button"
        aria-label={`Mark ${row.name} as bought`}
        onClick={row.toggle}
        className={cn(
          "grid h-6 w-6 shrink-0 place-items-center rounded-md border-2",
          row.done ? "border-success bg-success text-success-foreground" : "border-border",
        )}
      >
        {row.done ? <Check className="h-4 w-4" /> : null}
      </button>
      <button type="button" onClick={onOpen} className="min-w-0 text-left">
        <span className={cn("block font-semibold", row.done && "line-through opacity-60")}>
          {row.name}
        </span>
        {prices.length ? (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {prices.slice(0, 3).map((p) => {
              const per = perUnit(p.price, { qty: p.baseQty, unit: p.baseUnit });
              const age = daysBetween(p.seenOn, today);
              return (
                <span
                  key={p.store}
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-xs",
                    p.store === assignment.store
                      ? "bg-primary-container font-bold text-primary-container-foreground"
                      : "bg-surface-2 text-muted-foreground",
                  )}
                >
                  {p.store} {money(per.value)}/{per.label}
                  {age > STALE_DAYS ? " (old)" : ""}
                </span>
              );
            })}
          </span>
        ) : (
          <span className="block text-xs text-muted-foreground">
            {assignment.store ? "No price yet, tap to add" : "Tap to pick a store or add a price"}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Edit amount for ${row.name}`}
        className="shrink-0 text-right"
      >
        <span className="block font-bold text-primary">{formatQty(row.qty, row.unit)}</span>
        {assignment.cost !== null ? (
          <span className="block text-xs text-muted-foreground">~{money(assignment.cost)}</span>
        ) : null}
      </button>
    </div>
  );
}
