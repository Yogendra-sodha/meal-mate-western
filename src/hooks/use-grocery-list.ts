import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { ScannedReceipt } from "@/components/receipt-scanner";
import { buildGroceryList, formatQty, toISODate, weekDates } from "@/lib/planning";
import { itemKey } from "@/lib/cart/names";
import { isOut, isStaple } from "@/lib/cart/staples";
import { useStore } from "@/lib/store";
import type { CartItem, Category } from "@/lib/types";

/**
 * One row shape for both kinds of item, so the list renders and behaves
 * identically whether a line came from the meal plan or was added by hand.
 * Planned lines are derived, so removing one flags it as dismissed rather
 * than deleting a row.
 */
export type GroceryRow = {
  id: string;
  name: string;
  qty: number;
  unit: string;
  category: Category;
  note: string;
  done: boolean;
  updatedBy?: string | undefined;
  /** true when a manual amount is pinned over the computed one */
  edited?: boolean;
  /** what the meal plan works out to, for the "back to computed" action */
  computed?: { qty: number; unit: string };
  toggle: () => void;
  source: "planned" | "added";
  key?: string;
  item?: CartItem;
};

/**
 * This week's shopping list and everything that can be done to it.
 *
 * Shared by the current grocery page and the beta one. They are two views of
 * one list — ticking an item in either ticks it in both — so the rules for
 * what is on it live here once rather than in each page.
 */
export function useGroceryList(week: number) {
  const store = useStore();
  const { state, recipesById } = store;

  // Held steady across renders rather than rebuilt each time: everything below
  // is derived from these dates, and a fresh array every render makes each of
  // those a dependency that always looks changed.
  const dates = useMemo(() => {
    const anchor = new Date();
    anchor.setDate(anchor.getDate() + week * 7);
    return weekDates(anchor).map(toISODate);
  }, [week]);

  // Every dish planned this week, so an item added on Monday can still be
  // tagged to Saturday's dish.
  const weekDishes = useMemo(() => {
    const titles = new Set<string>();
    for (const iso of dates) {
      for (const id of state.plan[iso]?.recipeIds ?? []) {
        const title = recipesById[id]?.title;
        if (title) titles.add(title);
      }
    }
    return [...titles].sort((a, b) => a.localeCompare(b));
  }, [dates, state.plan, recipesById]);

  const weekStart = dates[0]!;

  /**
   * Shops already done for this week. Their items are matched by name alone,
   * not name+unit, so an amount edited to different units before shopping
   * still counts as bought.
   */
  const handledThisWeek = useMemo(() => {
    const names = new Set<string>();
    for (const trip of state.trips) {
      if (trip.coversWeek !== weekStart) continue;
      for (const item of trip.items) names.add(item.name.toLowerCase());
      // Skipped lines were removed on purpose; finishing the shop clears the
      // dismissal flags, so the trip is what keeps them off this week.
      for (const name of trip.skipped) names.add(name.toLowerCase());
    }
    return names;
  }, [state.trips, weekStart]);

  const shoppedTrip = useMemo(
    () => state.trips.find((t) => t.coversWeek === weekStart) ?? null,
    [state.trips, weekStart],
  );

  /**
   * The days still to cook, which is what there is left to shop for.
   *
   * Yesterday's dinner has happened — with these ingredients or without them —
   * so its ingredients are not shopping any more. Leaving them on meant the
   * list quietly asked you to buy for meals already eaten, and grew all week.
   *
   * Only for the week you are in. An older week is a record and should still
   * read as it did, and a later one has no days gone by to drop.
   */
  const today = toISODate(new Date());
  const upcoming = useMemo(
    () => (week === 0 ? dates.filter((iso) => iso >= today) : dates),
    [dates, week, today],
  );

  // Off by default, because the point is not to see them. The count below is
  // what keeps this from being a disappearance.
  const [showPast, setShowPast] = useState(false);
  const activeDates = showPast ? dates : upcoming;

  const lines = useMemo(
    () => buildGroceryList(activeDates, state, recipesById),
    [activeDates, state, recipesById],
  );

  /**
   * How many lines belong only to days that have gone.
   *
   * Counted rather than inferred from the difference in quantity: an onion
   * wanted by both Sunday and Thursday is still wanted, just less of it, and
   * saying it was dropped would be wrong.
   */
  const pastOnlyCount = useMemo(() => {
    if (showPast || upcoming.length === dates.length) return 0;
    const everything = buildGroceryList(dates, state, recipesById);
    const stillWanted = new Set(lines.map((l) => l.key));
    return everything.filter(
      (l) =>
        l.needed > 0 &&
        !stillWanted.has(l.key) &&
        !state.dismissed[l.key] &&
        !handledThisWeek.has(l.name.toLowerCase()),
    ).length;
  }, [showPast, upcoming, dates, state, recipesById, lines, handledThisWeek]);

  const rows: GroceryRow[] = useMemo(() => {
    const planned: GroceryRow[] = lines
      .filter(
        (l) =>
          l.needed > 0 && !state.dismissed[l.key] && !handledThisWeek.has(l.name.toLowerCase()),
      )
      .map((l) => {
        const override = state.overrides[l.key];
        return {
          id: `planned:${l.key}`,
          name: l.name,
          qty: override ? override.qty : l.needed,
          unit: override ? override.unit : l.unit,
          edited: !!override,
          computed: { qty: l.needed, unit: l.unit },
          category: l.category,
          note:
            l.recipes.join(", ") +
            (l.inStock > 0 ? ` • ${formatQty(l.inStock, l.unit)} in pantry` : ""),
          done: !!state.purchased[l.key],
          toggle: () => store.togglePurchased(l.key),
          source: "planned" as const,
          key: l.key,
        };
      });

    const added: GroceryRow[] = state.cart.map((item) => ({
      id: `added:${item.id}`,
      name: item.name,
      qty: item.qty,
      unit: item.unit,
      edited: false,
      category: item.category,
      note: item.recipeTitle ? `For ${item.recipeTitle}` : "Other",
      done: item.done,
      updatedBy: item.updatedBy,
      toggle: () => store.toggleCartItem(item.id),
      source: "added",
      item,
    }));

    return [...planned, ...added].sort((a, b) => a.name.localeCompare(b.name));
  }, [
    lines,
    state.dismissed,
    state.purchased,
    state.overrides,
    state.cart,
    handledThisWeek,
    store,
  ]);

  // Removal is easy to trigger by accident, so both kinds offer a way back.
  const removeRow = (row: GroceryRow) => {
    if (row.source === "planned" && row.key) {
      const key = row.key;
      store.dismissLine(key);
      toast(`Removed ${row.name}`, {
        action: { label: "Undo", onClick: () => store.restoreLine(key) },
      });
      return;
    }
    const item = row.item;
    if (!item) return;
    store.removeCartItem(item.id);
    toast(`Removed ${item.name}`, {
      action: {
        label: "Undo",
        // Re-adding creates a fresh row, so the tick state is not restored.
        onClick: () =>
          store.addToCart({
            name: item.name,
            qty: item.qty,
            unit: item.unit,
            category: item.category,
            ...(item.recipeTitle !== undefined ? { recipeTitle: item.recipeTitle } : {}),
          }),
      },
    });
  };

  const [finishOpen, setFinishOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [total, setTotal] = useState("");
  const bought = rows.filter((r) => r.done).length;
  const allDone = rows.length > 0 && bought === rows.length;

  // Ask once when the list first becomes complete. Re-arms only after the list
  // is incomplete again, so unticking and reticking one item does not nag.
  const asked = useRef(false);
  useEffect(() => {
    if (!allDone) {
      asked.current = false;
      return;
    }
    if (asked.current) return;
    asked.current = true;
    setFinishOpen(true);
  }, [allDone]);

  /** Bought means it is at home again, whoever had marked it finished. */
  const restock = (names: string[]) => {
    const keys = new Set(names.map(itemKey));
    store.setStaples(
      state.inventory
        .filter((i) => isStaple(i) && isOut(i) && keys.has(itemKey(i.name)))
        .map((i) => i.id),
      true,
    );
  };

  /**
   * Puts the whole receipt onto the list: ticking what was already on it, and
   * adding what was not.
   *
   * The scan used to tick only, and show the rest as a note. That left the
   * shop record describing the list rather than the bill — buy eight things
   * with one of them planned and the history remembered one. Everything on the
   * receipt goes on the list now, so what is filed afterwards is the shop that
   * actually happened.
   *
   * Added lines arrive ticked, because they are already in the bag. An
   * unticked one would read as still to buy, and would never reach the record,
   * which keeps only what was ticked.
   *
   * What stays untouched is the other direction: a list item the receipt does
   * not mention is left unticked, still to buy.
   *
   * Added under the everyday name the model gave, not the till's: "GV PNR
   * 400G" is an honest record and a useless thing to read on a list next week.
   */
  const applyReceipt = async (result: ScannedReceipt) => {
    restock([...result.matched, ...result.extras.map((l) => l.cleanName || l.name)]);
    const wanted = new Set(result.matched.map((n) => n.toLowerCase()));
    for (const row of rows) {
      // Already-ticked rows are skipped rather than toggled, so scanning the
      // same receipt twice does not untick what it ticked the first time.
      if (row.done || !wanted.has(row.name.toLowerCase())) continue;
      row.toggle();
    }

    // Nothing already on the list, under either name. The model missing a
    // match would otherwise put "Tomatoes" alongside the "Tomato" that is
    // already there, and both would go into the record.
    const onList = new Set(rows.map((r) => r.name.toLowerCase().trim()));
    const added = await store.addBoughtItems(
      result.extras
        .filter(
          (line) =>
            !onList.has((line.cleanName || line.name).toLowerCase().trim()) &&
            !onList.has(line.name.toLowerCase().trim()),
        )
        .map((line) => ({
          name: line.cleanName || line.name,
          qty: line.qty > 0 ? line.qty : 1,
          unit: line.unit,
          category: line.category,
        })),
    );

    if (result.store) setStoreName(result.store);
    if (result.total !== null) setTotal(String(result.total));
    return added;
  };

  const finishShopping = async () => {
    setFinishing(true);
    // Only what was actually ticked. Anything left unticked was not bought, so
    // it stays on the list rather than being filed away as purchased — which
    // is what let a part-finished shop archive the whole list.
    const picked = rows.filter((r) => r.done);
    restock(picked.map((r) => r.name));
    const dismissedLines = lines.filter((l) => state.dismissed[l.key]);
    await store.finishShopping(
      picked.map((r) => ({ name: r.name, qty: r.qty, unit: r.unit, category: r.category })),
      weekStart,
      // Lines removed from this week's list: not bought, but not wanted back.
      dismissedLines.map((l) => l.name),
      // What this shop settled. An unticked line is deliberately left out, so
      // an amount pinned onto it survives into the next shop.
      [
        ...picked.flatMap((r) => (r.source === "planned" && r.key ? [r.key] : [])),
        ...dismissedLines.map((l) => l.key),
      ],
      {
        store: storeName.trim() || undefined,
        total: Number(total) > 0 ? Number(total) : undefined,
      },
    );
    setFinishing(false);
    setFinishOpen(false);
    setStoreName("");
    setTotal("");
    const left = rows.length - picked.length;
    toast.success(
      left > 0
        ? `Shop saved — ${picked.length} bought, ${left} still on the list`
        : "Shop saved — the list is ready for next time",
    );
  };

  const saveAmount = (row: GroceryRow, qty: number, unit: string) => {
    if (row.source === "planned" && row.key) store.setLineOverride(row.key, qty, unit);
    else if (row.item) store.updateCartItem(row.item.id, { qty, unit });
  };

  return {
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
    finishOpen,
    setFinishOpen,
    finishing,
    storeName,
    setStoreName,
    total,
    setTotal,
    applyReceipt,
    finishShopping,
    saveAmount,
  };
}

export type GroceryListState = ReturnType<typeof useGroceryList>;
