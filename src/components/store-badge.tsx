import { isInstacart, withoutInstacart } from "@/lib/cart/names";
import { cn } from "@/lib/utils";

/** Each store's own colour and initials, so a list can be read at a glance. */
const KNOWN: Record<string, [string, string]> = {
  "Patel Grocery": ["P", "#2f7d4f"],
  "JFK Grocery": ["JFK", "#c2571a"],
  ShopRite: ["SR", "#b3261e"],
  "Stop and Shop": ["S&S", "#6d3fa0"],
  Walmart: ["W", "#1f5fbf"],
  Costco: ["C", "#0f6d86"],
  "Restaurant Depot": ["RD", "#8a6100"],
};
const OTHERS = ["#5b6470", "#7a4a5e", "#3f6b6b", "#7b5a3a"];

function look(store: string): [string, string] {
  const known = KNOWN[store];
  if (known) return known;
  const initials = store
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const sum = [...store].reduce((n, c) => n + c.charCodeAt(0), 0);
  return [initials || "?", OTHERS[sum % OTHERS.length]!];
}

/** Decorative: whatever sits beside it, or wraps it, has to name the store. */
export function StoreBadge({ store, size = "md" }: { store: string; size?: "sm" | "md" }) {
  const [initials, color] = look(withoutInstacart(store));
  return (
    <span
      aria-hidden
      style={{
        backgroundColor: color,
        // A carrot-orange ring for the same store shopped through Instacart.
        ...(isInstacart(store)
          ? { boxShadow: "0 0 0 1.5px var(--color-card), 0 0 0 3px #ff7009" }
          : {}),
      }}
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-bold leading-none text-white",
        size === "sm" ? "h-5 w-5" : "h-8 w-8",
        size === "sm"
          ? initials.length > 2
            ? "text-[7px]"
            : "text-[9px]"
          : initials.length > 2
            ? "text-[10px]"
            : "text-xs",
      )}
    >
      {initials}
    </span>
  );
}
