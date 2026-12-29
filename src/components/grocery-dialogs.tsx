import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { GroceryListState } from "@/hooks/use-grocery-list";
import { formatQty } from "@/lib/planning";
import { type Category, CATEGORIES } from "@/lib/types";

// The dialogs both versions of the grocery page open: the current one and the
// beta. They work on one list, so they share one set.

/** Stands in for "not tied to a dish"; Radix Select rejects an empty value. */
const NO_DISH = "__none__";

/** Offered when saving a shop; the field stays free text for anywhere else. */
const STORE_SUGGESTIONS = [
  "Patel Grocery",
  "JFK Grocery",
  "Stop and Shop",
  "ShopRite",
  "Walmart",
  "Costco",
  "Instacart",
];

/** Suggested units; the field stays free text so anything else can be typed. */
const UNIT_SUGGESTIONS = [
  "kg",
  "g",
  "lbs",
  "oz",
  "L",
  "ml",
  "pcs",
  "pieces",
  "pack",
  "bunch",
  "cup",
  "tbsp",
  "tsp",
];

export function EditAmountDialog({
  row,
  onClose,
  onSave,
  onResetToComputed,
}: {
  row: {
    name: string;
    qty: number;
    unit: string;
    edited?: boolean;
    computed?: { qty: number; unit: string };
  };
  onClose: () => void;
  onSave: (qty: number, unit: string) => void;
  onResetToComputed?: (() => void) | undefined;
}) {
  const [qty, setQty] = useState(String(row.qty));
  const [unit, setUnit] = useState(row.unit);

  const save = () => {
    const n = Number(qty);
    if (!Number.isFinite(n) || n <= 0) {
      toast.error("Enter an amount greater than zero");
      return;
    }
    if (!unit.trim()) {
      toast.error("Enter a unit");
      return;
    }
    onSave(n, unit.trim());
    onClose();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{row.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-qty">Amount</Label>
              <Input
                id="edit-qty"
                type="number"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-unit">Unit</Label>
              <Input
                id="edit-unit"
                list="unit-suggestions"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="kg"
              />
              <datalist id="unit-suggestions">
                {UNIT_SUGGESTIONS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
          </div>

          {row.computed ? (
            <p className="text-xs text-muted-foreground">
              The plan works out to {formatQty(row.computed.qty, row.computed.unit)}. Setting your
              own amount pins it, so it stops changing when the plan or servings change.
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button className="flex-1" size="lg" onClick={save}>
              Save
            </Button>
            {row.edited && onResetToComputed ? (
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  onResetToComputed();
                  onClose();
                }}
              >
                Use plan amount
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AddItemDialog({
  open,
  onOpenChange,
  onAdd,
  defaultCategory = "vegetables",
  onOpenDefault,
  dishes = [],
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onAdd: (item: {
    name: string;
    qty: number;
    unit: string;
    category: Category;
    recipeTitle?: string;
  }) => void;
  /** category to preselect, set by whichever section's "+" opened this */
  defaultCategory?: Category;
  /** resets the caller's category when opened from the list-wide button */
  onOpenDefault?: (() => void) | undefined;
  /** dishes planned this week, offered to tag the item against */
  dishes?: string[];
}) {
  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("kg");
  const [category, setCategory] = useState<Category>(defaultCategory);
  // Radix Select cannot carry an empty value, so "not tied to a dish" needs a
  // sentinel rather than "".
  const [dish, setDish] = useState(NO_DISH);

  // Follow the section that opened the dialog, but leave the field free to
  // change once it is open.
  useEffect(() => {
    if (open) setCategory(defaultCategory);
  }, [open, defaultCategory]);

  const reset = () => {
    setName("");
    setQty("");
    setUnit("kg");
    setCategory(defaultCategory);
    setDish(NO_DISH);
  };

  const submit = () => {
    const qtyNum = Number(qty);
    if (!name.trim() || !qtyNum || qtyNum <= 0) {
      toast.error("Enter an item name and quantity");
      return;
    }
    onAdd({
      name: name.trim(),
      qty: qtyNum,
      unit,
      category,
      ...(dish !== NO_DISH ? { recipeTitle: dish } : {}),
    });
    toast.success(`${name.trim()} added to cart`);
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button className="w-full rounded-full" size="lg" onClick={() => onOpenDefault?.()}>
          <Plus className="mr-1.5 h-5 w-5" /> Add item to cart
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add item to cart</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="add-name">Item name</Label>
            <Input
              id="add-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Tomatoes, Paneer, Bread"
              autoFocus
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-qty">Quantity</Label>
              <Input
                id="add-qty"
                type="number"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                placeholder="2"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-unit">Unit</Label>
              <Input
                id="add-unit"
                list="unit-suggestions"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="kg"
              />
              <datalist id="unit-suggestions">
                {UNIT_SUGGESTIONS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>For which dish?</Label>
            <Select value={dish} onValueChange={setDish}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_DISH}>Other — not for a dish</SelectItem>
                {dishes.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {dishes.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No dishes planned this week yet — the item will be filed under Other.
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={category} onValueChange={(v) => setCategory(v as Category)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.emoji} {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button className="w-full" size="lg" onClick={submit}>
            Add to cart
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Files the ticked items as a shop, with an optional store and bill total. */
export function FinishShopDialog({ list }: { list: GroceryListState }) {
  const {
    rows,
    bought,
    finishOpen,
    setFinishOpen,
    finishing,
    storeName: store_,
    setStoreName: setStore,
    total,
    setTotal,
    finishShopping,
  } = list;
  return (
    <Dialog open={finishOpen} onOpenChange={setFinishOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Shopping done?</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          <p className="text-sm text-muted-foreground">
            {bought === rows.length
              ? `All ${rows.length} items are ticked off.`
              : `${bought} of ${rows.length} ticked off — the other ${rows.length - bought} stay on the list for next time.`}{" "}
            Saving files the ticked ones under past shops and takes them off this week's list.
            Anything added to the plan afterwards still shows up.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="finish-store">Store (optional)</Label>
              <Input
                id="finish-store"
                list="store-suggestions"
                value={store_}
                onChange={(e) => setStore(e.target.value)}
                placeholder="Patel Grocery"
              />
              <datalist id="store-suggestions">
                {STORE_SUGGESTIONS.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="finish-total">Bill total (optional)</Label>
              <Input
                id="finish-total"
                type="number"
                inputMode="decimal"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                placeholder="0.00"
              />
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              className="flex-1"
              size="lg"
              onClick={() => void finishShopping()}
              disabled={finishing}
            >
              Yes, save it
            </Button>
            <Button variant="outline" size="lg" onClick={() => setFinishOpen(false)}>
              Not yet
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
