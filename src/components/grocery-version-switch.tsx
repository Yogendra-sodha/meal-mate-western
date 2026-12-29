import { Link } from "@tanstack/react-router";

import { cn } from "@/lib/utils";

/** Flips between the two versions of the grocery page, keeping the week. */
export function GroceryVersionSwitch({
  current,
  week,
}: {
  current: "current" | "beta";
  week: number;
}) {
  const tab = (active: boolean) =>
    cn(
      "rounded-full py-2 text-center text-sm font-bold transition-colors",
      active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
    );
  return (
    <nav
      aria-label="Grocery version"
      className="mb-4 grid grid-cols-2 gap-1 rounded-full bg-surface-2 p-1"
    >
      <Link
        to="/grocery"
        search={{ week }}
        className={tab(current === "current")}
        aria-current={current === "current" ? "page" : undefined}
      >
        Cart
      </Link>
      <Link
        to="/grocery-beta"
        search={{ week }}
        className={tab(current === "beta")}
        aria-current={current === "beta" ? "page" : undefined}
      >
        Cart beta ✨
      </Link>
    </nav>
  );
}
