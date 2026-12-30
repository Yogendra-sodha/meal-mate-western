import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { ScanRefusal } from "@/lib/ai/receipt.functions";

export type SizesResult =
  | { ok: true; sizes: { index: number; qty: number; unit: string }[] }
  | { ok: false; refusal: ScanRefusal };

const inputSchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        printed: z.string().max(120),
        store: z.string().max(80),
      }),
    )
    .min(1)
    .max(40),
});

const replySchema = z.object({
  sizes: z.array(z.object({ index: z.number(), size: z.number(), unit: z.string() })),
});

/**
 * Suggests the usual pack size of things already saved without one.
 *
 * One metered call for the lot, on the same allowance as a scan. What comes
 * back is an estimate for a person to check; nothing is saved here.
 */
export const suggestSizes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => inputSchema.parse(data))
  .handler(async ({ data, context }): Promise<SizesResult> => {
    const { completeJson, hasTextModel } = await import("@/lib/ai/provider.server");
    if (!hasTextModel()) return { ok: false, refusal: "not_configured" };

    const { supabase } = context;
    const { data: claim, error } = await supabase.rpc("claim_ai_call");
    if (error) throw new Error(`Could not check the AI allowance: ${error.message}`);
    const claimed = claim as { allowed: boolean; reason?: ScanRefusal; usage_id?: string };
    if (!claimed.allowed) return { ok: false, refusal: claimed.reason ?? "disabled" };

    const record = (outcome: string, model = "", promptTokens = 0, completionTokens = 0) =>
      supabase.rpc("record_ai_call", {
        _usage_id: claimed.usage_id!,
        _model: model,
        _prompt_tokens: promptTokens,
        _completion_tokens: completionTokens,
        _outcome: outcome,
        _source: "receipt",
      });

    const { SIZES_SYSTEM_PROMPT } = await import("@/lib/ai/prompt.server");
    const { parseJsonReply } = await import("@/lib/ai/json-reply");
    try {
      const reply = await completeJson(
        SIZES_SYSTEM_PROMPT,
        JSON.stringify(data.items.map((item, index) => ({ index, ...item }))),
      );
      const json = parseJsonReply(reply.text, { complete: reply.finishReason !== "length" });
      const parsed = json.ok ? replySchema.safeParse(json.value) : null;
      await record(
        parsed?.success ? "ok" : "bad_shape",
        reply.model,
        reply.promptTokens,
        reply.completionTokens,
      );
      if (!parsed?.success) return { ok: false, refusal: "invalid_output" };
      return {
        ok: true,
        sizes: parsed.data.sizes
          .filter((s) => s.size > 0 && s.size < 100000 && data.items[s.index] !== undefined)
          .map((s) => ({ index: s.index, qty: s.size, unit: s.unit.trim() })),
      };
    } catch (failure) {
      const { status } = failure as { status?: number };
      await record(status ? `provider_${status}` : "provider_error");
      console.error("[ai] size suggestions failed:", failure);
      return { ok: false, refusal: "model_busy" };
    }
  });
