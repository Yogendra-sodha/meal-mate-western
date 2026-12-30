import { Input } from "@/components/ui/input";
import { type Amount, toBase } from "@/lib/cart/units";

/** A pack size as typed, before it is turned into a base amount. */
export interface SizeText {
  qty: string;
  unit: string;
}

const UNITS = ["g", "kg", "lb", "oz", "ml", "L", "fl oz", "gal", "each", "pack"];

/** A unit a model named, as this field spells it, or undefined when it is not one. */
export function likelyUnit(unit: string): string | undefined {
  const u = unit.toLowerCase().trim();
  return UNITS.find((known) => known !== "pack" && known.toLowerCase() === u);
}

/** Null when what is typed is not a size: empty, zero, or not a number. */
export function readSize({ qty, unit }: SizeText): Amount | null {
  const n = Number(qty);
  if (!qty.trim() || !Number.isFinite(n) || n <= 0) return null;
  return unit === "pack" ? { qty: n, unit: "pack" } : toBase(n, unit);
}

/** An amount as text to edit, in the unit it is stored in. */
export function sizeText(amount: Amount | undefined): SizeText {
  if (!amount) return { qty: "", unit: "g" };
  return { qty: String(Math.round(amount.qty * 100) / 100), unit: amount.unit };
}

export function SizeFields({
  value,
  onChange,
  label,
  allowPack = true,
}: {
  value: SizeText;
  onChange: (v: SizeText) => void;
  /** what the size belongs to, for a screen reader */
  label: string;
  allowPack?: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5">
      <Input
        type="number"
        inputMode="decimal"
        aria-label={`${label}: size`}
        placeholder="size"
        value={value.qty}
        onChange={(e) => onChange({ ...value, qty: e.target.value })}
      />
      <select
        aria-label={`${label}: unit`}
        value={value.unit}
        onChange={(e) => onChange({ ...value, unit: e.target.value })}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm"
      >
        {UNITS.filter((u) => allowPack || u !== "pack").map((u) => (
          <option key={u} value={u}>
            {u === "pack" ? "pack (size?)" : u}
          </option>
        ))}
      </select>
    </div>
  );
}
