import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  readWalmartResults,
  WALMART_BATCH,
  type WalmartMatch,
  walmartQuery,
  type WalmartRefusal,
} from "@/lib/cart/walmart-results";

export type WalmartResult =
  | { ok: true; found: { name: string; matches: WalmartMatch[] }[]; refusal?: WalmartRefusal }
  | { ok: false; refusal: WalmartRefusal };

const inputSchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        /** the shopper's own words, in place of the ones worked out here */
        query: z.string().trim().min(1).max(100).optional(),
        unit: z.enum(["g", "ml", "each", "pack"]).nullable(),
      }),
    )
    .min(1)
    .max(WALMART_BATCH),
});

class SearchError extends Error {
  constructor(readonly refusal: WalmartRefusal) {
    super(refusal);
  }
}

/**
 * Looks items up on Walmart through SerpApi, one metered search each.
 *
 * On the server because of the key, which travels in the query string: no
 * error here may log the URL. Household membership is checked so that a bare
 * account cannot spend the month's searches.
 *
 * A search that fails does not lose the others, which have been paid for.
 */
export const walmartSearch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => inputSchema.parse(data))
  .handler(async ({ data, context }): Promise<WalmartResult> => {
    const key = process.env["SERPAPI_KEY"]?.trim();
    if (!key) return { ok: false, refusal: "not_configured" };

    const { data: member } = await context.supabase
      .from("household_members")
      .select("household_id")
      .limit(1);
    if (!member?.length) return { ok: false, refusal: "no_household" };

    const base = process.env["SERPAPI_BASE_URL"] ?? "https://serpapi.com";
    const storeId = process.env["SERPAPI_WALMART_STORE_ID"]?.trim();

    const search = async (item: (typeof data.items)[number]) => {
      const query = item.query ?? walmartQuery(item.name);
      const url = new URL("/search.json", base);
      url.searchParams.set("engine", "walmart");
      url.searchParams.set("query", query);
      if (storeId) url.searchParams.set("store_id", storeId);
      url.searchParams.set("api_key", key);
      let response: Response;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      } catch {
        throw new SearchError("search_error");
      }
      if (response.status === 401 || response.status === 403) throw new SearchError("bad_key");
      if (response.status === 429) throw new SearchError("out_of_searches");
      if (!response.ok) {
        console.error(`[walmart] search returned ${response.status}`);
        throw new SearchError("search_error");
      }
      const payload: unknown = await response.json().catch(() => null);
      return { name: item.name, matches: readWalmartResults(payload, query, item.unit) };
    };

    const settled = await Promise.allSettled(data.items.map(search));
    const found = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    const reasons = settled.flatMap((s) =>
      s.status === "rejected"
        ? [s.reason instanceof SearchError ? s.reason.refusal : ("search_error" as const)]
        : [],
    );
    // The one that will not fix itself by carrying on, if there is one.
    const refusal = reasons.find((r) => r !== "search_error") ?? reasons[0];
    if (!found.length && refusal) return { ok: false, refusal };
    return { ok: true, found, ...(refusal ? { refusal } : {}) };
  });
