import { Pencil, Plus, ShoppingCart } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { GroceryRow } from "@/hooks/use-grocery-list";
import { usePriceBook } from "@/hooks/use-price-book";
import { itemKey } from "@/lib/cart/names";
import { dueStaples, habitBuys, isOut, isStaple, SUGGESTED_STAPLES } from "@/lib/cart/staples";
import { toISODate } from "@/lib/planning";
import { useStore } from "@/lib/store";
import type { Category, InventoryItem } from "@/lib/types";
import { cn } from "@/lib/utils";

const span = (days: number) => (days < 14 ? `${days} days` : `${Math.round(days / 7)} weeks`);

/**
 * What the house always keeps, to tap when it is finished.
 *
 * Only there-or-finished, never how much: nobody in a shared house logs what
 * they ate, but whoever empties the atta notices. A tap puts it on the list,
 * and saving a shop that has it puts it back.
 */
export function Staples({ rows }: { rows: GroceryRow[] }) {
  const store = useStore();
  const book = usePriceBook();
  const [editing, setEditing] = useState(false);
  const today = toISODate(new Date());

  const staples = useMemo(
    () =>
      store.state.inventory
        .filter(isStaple)
        .sort((a, b) => Number(isOut(b)) - Number(isOut(a)) || a.name.localeCompare(b.name)),
    [store.state.inventory],
  );
  const buys = useMemo(() => habitBuys(book.past, book.prices), [book.past, book.prices]);
  const due = useMemo(() => dueStaples(staples, buys, today)[0], [staples, buys, today]);

  const finish = (item: InventoryItem) => {
    const key = itemKey(item.name);
    store.setStaples([item.id], false);
    if (rows.some((r) => itemKey(r.name) === key && !r.done)) {
      toast.success(`${item.name} is already on the list`);
      return;
    }
    // As much as last time, or a pack where that is not known.
    const last = buys
      .filter((b) => itemKey(b.items[0]!.name) === key)
      .sort((a, b) => b.doneOn.localeCompare(a.doneOn))[0]?.items[0];
    store.addToCart({
      name: item.name,
      qty: last?.qty ?? 1,
      unit: last?.unit ?? "pack",
      category: item.category,
    });
    toast.success(`${item.name} added to the list`);
  };

  const undo = (item: InventoryItem) => {
    store.setStaples([item.id], true);
    const row = rows.find(
      (r) => r.source === "added" && !r.done && itemKey(r.name) === itemKey(item.name),
    );
    if (row?.item) store.removeCartItem(row.item.id);
  };

  if (!store.hydrated) return null;

  return (
    <section aria-label="Staples" className="mb-4">
      {staples.length ? (
        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <span className="shrink-0 text-sm font-bold">Finished?</span>
          {staples.map((item) => {
            const out = isOut(item);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={out}
                onClick={() => (out ? undo(item) : finish(item))}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold",
                  out
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-muted-foreground",
                )}
              >
                {out ? <ShoppingCart className="h-3.5 w-3.5" aria-hidden /> : null}
                {item.name}
              </button>
            );
          })}
          <button
            type="button"
            aria-label="Edit staples"
            onClick={() => setEditing(true)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted-foreground"
          >
            <Pencil className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-border text-sm font-bold text-muted-foreground"
        >
          <Plus className="h-4 w-4" /> Set up staples
        </button>
      )}

      {due ? (
        <div className="surface-card mt-2.5 flex items-center gap-2 py-2 pl-4 pr-2">
          <p className="min-w-0 flex-1 text-sm">
            <span className="block truncate font-bold">{due.item.name} finished?</span>
            <span className="block truncate text-xs text-muted-foreground">
              Every {span(due.nudge.everyDays)}, been {span(due.nudge.sinceDays)}
            </span>
          </p>
          <Button size="sm" className="rounded-full" onClick={() => finish(due.item)}>
            Yes
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="rounded-full"
            onClick={() => store.setStaples([due.item.id], true)}
          >
            Still have it
          </Button>
        </div>
      ) : null}

      {editing ? (
        <EditStaples
          staples={staples}
          bought={new Set(buys.map((b) => itemKey(b.items[0]!.name)))}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </section>
  );
}

function EditStaples({
  staples,
  bought,
  onClose,
}: {
  staples: InventoryItem[];
  /** keys of everything bought before, to start the list from */
  bought: Set<string>;
  onClose: () => void;
}) {
  const store = useStore();
  const [options, setOptions] = useState<{ name: string; category: Category }[]>(() => {
    const have = new Set(staples.map((s) => itemKey(s.name)));
    return [...staples, ...SUGGESTED_STAPLES.filter((s) => !have.has(itemKey(s.name)))];
  });
  const [chosen, setChosen] = useState<Set<string>>(
    () =>
      new Set(
        staples.length
          ? staples.map((s) => itemKey(s.name))
          : SUGGESTED_STAPLES.map((s) => itemKey(s.name)).filter((k) => bought.has(k)),
      ),
  );
  const [typed, setTyped] = useState("");
  const [saving, setSaving] = useState(false);

  const add = () => {
    const name = typed.trim().slice(0, 80);
    if (!name) return;
    const key = itemKey(name);
    if (!options.some((o) => itemKey(o.name) === key))
      setOptions([...options, { name, category: "pantry" }]);
    setChosen(new Set([...chosen, key]));
    setTyped("");
  };

  const save = async () => {
    const have = new Set(staples.map((s) => itemKey(s.name)));
    setSaving(true);
    const ok = await store.editStaples(
      options.filter((o) => chosen.has(itemKey(o.name)) && !have.has(itemKey(o.name))),
      staples.filter((s) => !chosen.has(itemKey(s.name))).map((s) => s.id),
    );
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Staples</DialogTitle>
          <DialogDescription>What you always keep at home</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {options.map((o) => {
            const key = itemKey(o.name);
            const on = chosen.has(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const next = new Set(chosen);
                  if (on) next.delete(key);
                  else next.add(key);
                  setChosen(next);
                }}
                className={cn(
                  "h-9 rounded-full border px-3 text-xs font-bold",
                  on
                    ? "border-primary bg-primary-container text-primary-container-foreground"
                    : "border-border text-muted-foreground",
                )}
              >
                {o.name}
              </button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            aria-label="Another staple"
            placeholder="Another"
          />
          <Button variant="secondary" size="icon" onClick={add} aria-label="Add staple">
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <Button size="lg" disabled={saving} onClick={() => void save()}>
          Save {chosen.size}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
