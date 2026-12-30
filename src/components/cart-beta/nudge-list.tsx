import { RefreshCw, TrendingDown, TrendingUp, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import type { Nudge } from "@/lib/cart/nudges";

const STORAGE_KEY = "bdp.cart-nudges-hidden";
const SHOWN = 4;

function every(days: number): string {
  if (days < 14) return `${days} days`;
  return `${Math.round(days / 7)} weeks`;
}

function priceText(n: Nudge & { kind: "price" }): string {
  const moved = `is ${n.percent > 0 ? "up" : "down"} ${Math.abs(n.percent)}% at ${n.store}`;
  if (!n.compared) return `${moved}, now ${n.rate}.`;
  return n.cheapest === n.store
    ? `${moved}. ${n.percent > 0 ? "Still" : "Now"} the cheapest, ${n.rate}.`
    : `${moved}. ${n.cheapest} is now cheapest, ${n.rate}.`;
}

/**
 * Things worth knowing before shopping. Hiding one hides that occurrence: its
 * id carries the date it is about, so next month's reminder is a new one.
 */
export function NudgeList({
  nudges,
  onAdd,
}: {
  nudges: Nudge[];
  onAdd: (nudge: Nudge & { kind: "restock" }) => void;
}) {
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
      if (Array.isArray(saved)) setHidden(saved.map(String));
    } catch {
      /* nothing hidden, then */
    }
  }, []);

  const hide = (id: string) => {
    const next = [...hidden, id].slice(-200);
    setHidden(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* hidden for this visit only */
    }
  };

  const shown = nudges.filter((n) => !hidden.includes(n.id)).slice(0, SHOWN);
  if (!shown.length) return null;

  return (
    <section className="surface-card mb-4 overflow-hidden">
      <h2 className="bg-surface-2 px-4 py-2.5 text-sm font-bold">💡 Worth knowing</h2>
      <ul className="divide-y divide-border">
        {shown.map((n) => (
          <li
            key={n.id}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-2.5"
          >
            {n.kind === "restock" ? (
              <RefreshCw className="h-4 w-4 text-primary" />
            ) : n.percent > 0 ? (
              <TrendingUp className="h-4 w-4 text-destructive" />
            ) : (
              <TrendingDown className="h-4 w-4 text-success" />
            )}
            <span className="text-sm">
              <span className="font-bold">{n.name}</span>{" "}
              {n.kind === "restock"
                ? `is usually bought every ${every(n.everyDays)}. It has been ${every(n.sinceDays)}.`
                : priceText(n)}
            </span>
            {n.kind === "restock" ? (
              <Button
                size="sm"
                variant="secondary"
                className="rounded-full"
                onClick={() => {
                  onAdd(n);
                  hide(n.id);
                }}
              >
                Add
              </Button>
            ) : (
              <span />
            )}
            <button
              type="button"
              aria-label={`Hide the note about ${n.name}`}
              className="grid h-8 w-8 place-items-center text-muted-foreground"
              onClick={() => hide(n.id)}
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
