import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type InstacartResult =
  | { ok: true; url: string }
  | { ok: false; refusal: "not_configured" | "instacart_error"; detail?: string };

const inputSchema = z.object({
  title: z.string().min(1).max(120),
  items: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        qty: z.number().positive().max(100000),
        unit: z.enum(["g", "ml", "each"]),
      }),
    )
    .min(1)
    .max(100),
});

/**
 * Turns a list into an Instacart page to shop from.
 *
 * Instacart answers with a link and nothing else: no prices, and no way to say
 * which store. The shopper picks the store and adds the items there. Runs on
 * the server because the key must not reach the browser.
 */
export const instacartList = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => inputSchema.parse(data))
  .handler(async ({ data }): Promise<InstacartResult> => {
    const key = process.env["INSTACART_API_KEY"];
    if (!key) return { ok: false, refusal: "not_configured" };
    const base = process.env["INSTACART_BASE_URL"] ?? "https://connect.instacart.com";
    try {
      const response = await fetch(`${base.replace(/\/$/, "")}/idp/v1/products/products_link`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          title: data.title,
          link_type: "shopping_list",
          expires_in: 30,
          line_items: data.items.map((i) => ({
            name: i.name.replace(/[()]/g, " ").replace(/\s+/g, " ").trim(),
            display_text: i.name,
            line_item_measurements: [{ quantity: Math.ceil(i.qty), unit: i.unit }],
          })),
        }),
        signal: AbortSignal.timeout(15000),
      });
      const body = (await response.json().catch(() => null)) as {
        products_link_url?: string;
      } | null;
      const url = body?.products_link_url;
      if (!response.ok || !url?.startsWith("https://")) {
        console.error(`[instacart] returned ${response.status}`);
        return { ok: false, refusal: "instacart_error", detail: `status ${response.status}` };
      }
      return { ok: true, url };
    } catch (error) {
      console.error("[instacart] could not build the list:", error);
      return { ok: false, refusal: "instacart_error" };
    }
  });
