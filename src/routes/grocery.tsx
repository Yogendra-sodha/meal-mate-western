import { createFileRoute } from "@tanstack/react-router";
import { Check, Plus, RotateCcw, Share2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader, Screen } from "@/components/app-shell";
import { EditedBy } from "@/components/edited-by";
import { AddItemDialog, EditAmountDialog, FinishShopDialog } from "@/components/grocery-dialogs";
import { GroceryVersionSwitch } from "@/components/grocery-version-switch";
import { PastShops } from "@/components/past-shops";
import { ReceiptScanner } from "@/components/receipt-scanner";
import { Staples } from "@/components/staples";
import { SwipeToDelete } from "@/components/swipe-to-delete";
import { Button } from "@/components/ui/button";
import { type GroceryRow, useGroceryList } from "@/hooks/use-grocery-list";
import { formatQty, weekRangeLabel } from "@/lib/planning";
import { type Category, CATEGORIES } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/grocery")({
  validateSearch: (search: Record<string, unknown>) => ({
    week: Number(search["week"] ?? 0) || 0,
  }),
  head: () => ({
    meta: [
      { title: "Grocery List — Bachelor Dinner Planner" },
      {
        name: "description",
        content:
          "Auto-generated grocery list with merged quantities by vegetables, dairy, grains, spices and pantry for the whole week.",
      },
      { property: "og:title", content: "Grocery List" },
      {
        property: "og:description",
        content: "Exactly what to buy and how much, already adjusted for what's in the pantry.",
      },
    ],
  }),
  component: Grocery,
});

function Grocery() {
  const { week } = Route.useSearch();
  const list = useGroceryList(week);
  const {
    store,
    state,
    dates,
    weekStart,
    weekDishes,
    shoppedTrip,
    showPast,
    setShowPast,
    pastOnlyCount,
    rows,
    removeRow,
    bought,
    setFinishOpen,
    finishing,
    applyReceipt,
    saveAmount,
  } = list;

  const [addOpen, setAddOpen] = useState(false);
  // Category the Add dialog opens on, set by whichever "+" was tapped.
  const [addCategory, setAddCategory] = useState<Category>("vegetables");
  const [editing, setEditing] = useState<GroceryRow | null>(null);

  /**
   * Shares whatever the list currently holds: copies it, then hands it to
   * WhatsApp with the message already written.
   *
   * Both the copy and the hand-off start synchronously inside the click,
   * because awaiting the clipboard first ends the user gesture — iOS then
   * refuses the write and blocks the new tab.
   */
  const shareList = () => {
    if (!rows.length) {
      toast("Nothing to share yet");
      return;
    }

    const heading = `Grocery list — ${weekRangeLabel(dates[0]!, dates[dates.length - 1]!)}`;

    const body = CATEGORIES.map(({ id, label }) => {
      const items = rows.filter((r) => r.category === id);
      if (!items.length) return "";
      // Picked-up items stay in, ticked, so whoever reads it sees the whole
      // list and still knows what is left.
      const itemLines = items.map(
        (r) => `${r.done ? "✅" : "•"} ${r.name} — ${formatQty(r.qty, r.unit)}`,
      );
      return `*${label}*\n${itemLines.join("\n")}`;
    })
      .filter(Boolean)
      .join("\n\n");

    const text = `*${heading}*\n\n${body}`;

    navigator.clipboard?.writeText(text).catch(() => {
      // WhatsApp still gets the full list, so a failed copy is not worth a toast.
    });

    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    // Falls back to navigating in place where a new tab is blocked.
    if (!window.open(url, "_blank", "noopener,noreferrer")) window.location.href = url;
    toast.success("List copied — opening WhatsApp");
  };

  return (
    <Screen>
      <PageHeader
        title="Grocery list"
        subtitle={weekRangeLabel(dates[0]!, dates[dates.length - 1]!)}
        action={
          <Button
            variant="secondary"
            size="icon"
            className="h-11 w-11 rounded-full"
            onClick={shareList}
            aria-label="Share list on WhatsApp"
          >
            <Share2 className="h-5 w-5" />
          </Button>
        }
      />

      <GroceryVersionSwitch current="current" week={week} />
      <Staples rows={rows} />

      <div className="mb-4 rounded-2xl bg-primary-container px-4 py-3 text-primary-container-foreground">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-bold">
            {bought}/{rows.length} items picked up
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => store.clearPurchased()}
          >
            <RotateCcw className="mr-1 h-4 w-4" /> Reset
          </Button>
        </div>
        {/*
          Always here, including on an empty list. A shop nobody planned is
          exactly when scanning earns its keep: with nothing to tick off, every
          line on the slip is added, and the week gets a record it would
          otherwise never have had.
        */}
        <div className="mt-2.5">
          <ReceiptScanner listNames={rows.map((r) => r.name)} onScanned={applyReceipt} />
        </div>
        {bought > 0 ? (
          <Button
            className="mt-2.5 h-10 w-full rounded-full"
            onClick={() => setFinishOpen(true)}
            disabled={finishing}
          >
            <Check className="mr-1 h-4 w-4" />
            Done shopping ({bought} {bought === 1 ? "item" : "items"})
          </Button>
        ) : null}
      </div>

      {shoppedTrip ? (
        <div className="surface-card mb-4 flex items-center justify-between gap-3 p-4">
          <p className="min-w-0 text-sm">
            <span className="font-bold">Shopped for this week</span>
            <span className="block text-xs text-muted-foreground">
              {shoppedTrip.items.length} items on{" "}
              {new Date(shoppedTrip.doneOn + "T00:00:00").toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              })}
              . Anything added to the plan since shows below.
            </span>
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 rounded-full"
            onClick={() => {
              if (
                !window.confirm(
                  "Bring this week's list back? Items you added by hand were cleared when the shop was saved and will not return.",
                )
              )
                return;
              void store.undoShopping(shoppedTrip.id);
            }}
          >
            Undo
          </Button>
        </div>
      ) : null}

      {pastOnlyCount > 0 || showPast ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-2.5">
          <p className="min-w-0 text-sm text-muted-foreground">
            {showPast
              ? "Showing days that have already gone."
              : `${pastOnlyCount} ${pastOnlyCount === 1 ? "item was" : "items were"} only for days that have gone.`}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 rounded-full"
            onClick={() => setShowPast((v) => !v)}
          >
            {showPast ? "Hide" : "Show"}
          </Button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="surface-card p-6 text-center text-sm text-muted-foreground">
          {shoppedTrip
            ? "Everything for this week is bought."
            : "Nothing to buy — plan some dinners first, or add an item below."}
        </p>
      ) : (
        <div className="space-y-4">
          {CATEGORIES.map(({ id, label, emoji }) => {
            const items = rows.filter((r) => r.category === id);
            if (!items.length) return null;
            return (
              <section key={id} className="surface-card overflow-hidden">
                <div className="flex items-center justify-between gap-3 bg-surface-2 px-4 py-2.5">
                  <h2 className="text-sm font-bold">
                    {emoji} {label}
                  </h2>
                  <button
                    type="button"
                    aria-label={`Add an item to ${label}`}
                    onClick={() => {
                      setAddCategory(id);
                      setAddOpen(true);
                    }}
                    className="grid h-7 w-7 place-items-center rounded-full bg-background text-primary"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                <ul>
                  {items.map((row) => (
                    <li key={row.id} className="border-b border-border last:border-0">
                      <SwipeToDelete onDelete={() => removeRow(row)}>
                        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 bg-background px-4 py-3">
                          <button
                            type="button"
                            aria-label={`Mark ${row.name} as bought`}
                            onClick={row.toggle}
                            className={cn(
                              "grid h-6 w-6 shrink-0 place-items-center rounded-md border-2",
                              row.done
                                ? "border-success bg-success text-success-foreground"
                                : "border-border",
                            )}
                          >
                            {row.done ? <Check className="h-4 w-4" /> : null}
                          </button>
                          <span className="min-w-0">
                            <span
                              className={cn(
                                "block font-semibold",
                                row.done && "line-through opacity-60",
                              )}
                            >
                              {row.name}
                            </span>
                            {row.note ? (
                              <span className="block truncate text-xs text-muted-foreground">
                                {row.note}
                              </span>
                            ) : null}
                            <EditedBy userId={row.updatedBy} className="block truncate" />
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditing(row)}
                            aria-label={`Edit amount for ${row.name}`}
                            className={cn(
                              "shrink-0 rounded-full px-2 py-1 font-bold text-primary",
                              row.edited && "underline decoration-dotted underline-offset-4",
                            )}
                          >
                            {formatQty(row.qty, row.unit)}
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${row.name}`}
                            onClick={() => removeRow(row)}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted-foreground"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </SwipeToDelete>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      <div className="mt-4">
        <AddItemDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          onAdd={store.addToCart}
          defaultCategory={addCategory}
          onOpenDefault={() => setAddCategory("vegetables")}
          dishes={weekDishes}
        />
      </div>

      <PastShops
        trips={state.trips}
        className="mt-5"
        onlyWeek={weekStart}
        title="Shops for this week"
      />

      <FinishShopDialog list={list} />

      {editing ? (
        <EditAmountDialog
          row={editing}
          onClose={() => setEditing(null)}
          onSave={(qty, unit) => saveAmount(editing, qty, unit)}
          {...(editing.source === "planned" && editing.key
            ? { onResetToComputed: () => store.clearLineOverride(editing.key!) }
            : {})}
        />
      ) : null}
    </Screen>
  );
}
