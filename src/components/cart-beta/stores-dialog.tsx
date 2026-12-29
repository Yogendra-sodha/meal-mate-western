import { Plus } from "lucide-react";
import { useState } from "react";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { PriceBook } from "@/hooks/use-price-book";
import { storeName } from "@/lib/cart/names";

/** Which stores to plan across, their WhatsApp numbers, and what a stop is worth. */
export function StoresDialog({ book, onClose }: { book: PriceBook; onClose: () => void }) {
  const [stores, setStores] = useState(book.stores);
  const [minSaving, setMinSaving] = useState(String(book.minSaving));
  const [adding, setAdding] = useState("");
  const [saving, setSaving] = useState(false);

  const add = () => {
    const name = storeName(adding);
    if (!name) return;
    if (!stores.some((s) => s.name.toLowerCase() === name.toLowerCase()))
      setStores([...stores, { name, enabled: true, phone: "" }]);
    setAdding("");
  };

  const save = async () => {
    const amount = Number(minSaving);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error("Enter what a second stop has to save, in dollars");
      return;
    }
    if (!stores.some((s) => s.enabled)) {
      toast.error("Keep at least one store on");
      return;
    }
    setSaving(true);
    const ok = await book.saveSettings(stores, amount);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Your stores</DialogTitle>
          <DialogDescription>
            Turn off any you will not go to this time. A WhatsApp number sends that store's list
            straight to them.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {stores.map((s, i) => (
            <li key={s.name} className="rounded-xl bg-surface-2 p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate font-semibold">{s.name}</span>
                <Switch
                  checked={s.enabled}
                  aria-label={`Shop at ${s.name}`}
                  onCheckedChange={(enabled) =>
                    setStores(stores.map((x, j) => (j === i ? { ...x, enabled } : x)))
                  }
                />
              </div>
              {s.enabled ? (
                <Input
                  className="mt-2"
                  type="tel"
                  value={s.phone}
                  aria-label={`${s.name} WhatsApp number`}
                  placeholder="WhatsApp number (optional)"
                  onChange={(e) =>
                    setStores(stores.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Input
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            aria-label="Another store"
            placeholder="Another store"
          />
          <Button variant="secondary" size="icon" onClick={add} aria-label="Add store">
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="min-saving">An extra stop has to save at least ($)</Label>
          <Input
            id="min-saving"
            type="number"
            inputMode="decimal"
            value={minSaving}
            onChange={(e) => setMinSaving(e.target.value)}
          />
        </div>
        <Button size="lg" disabled={saving} onClick={() => void save()}>
          Save
        </Button>
      </DialogContent>
    </Dialog>
  );
}
