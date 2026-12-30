import { Loader2, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toBase } from "@/lib/cart/units";
import { WALMART_MESSAGES, type WalmartMatch, walmartQuery } from "@/lib/cart/walmart-results";
import { walmartSearch } from "@/lib/cart/walmart.functions";

/**
 * Walmart, searched in the shopper's own words, for when the app's were wrong.
 * One metered search a press.
 */
export function WalmartSearch({
  name,
  qty,
  unit,
  onResults,
}: {
  name: string;
  qty: number;
  unit: string;
  onResults: (matches: WalmartMatch[]) => void;
}) {
  const [query, setQuery] = useState(() => walmartQuery(name));
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!query.trim() || busy) return;
    setBusy(true);
    try {
      const result = await walmartSearch({
        data: {
          items: [
            {
              name: name.slice(0, 120),
              query: query.trim().slice(0, 100),
              unit: toBase(qty, unit)?.unit ?? null,
            },
          ],
        },
      });
      if (!result.ok) toast.error(WALMART_MESSAGES[result.refusal]);
      else if (!result.found[0]?.matches.length) toast("Walmart had nothing for that. Try others.");
      else onResults(result.found[0].matches);
    } catch (error) {
      console.error("[walmart] search failed:", error);
      toast.error(WALMART_MESSAGES.search_error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
      <Input
        value={query}
        aria-label={`Search Walmart for ${name}`}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void run()}
      />
      <Button
        type="button"
        variant="secondary"
        size="icon"
        className="h-9 w-9"
        disabled={busy}
        aria-label={`Search again for ${name}`}
        onClick={() => void run()}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
      </Button>
    </div>
  );
}
