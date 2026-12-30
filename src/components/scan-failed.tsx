import { AlertTriangle, RotateCcw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ScanRefusal } from "@/lib/ai/receipt.functions";

/** Refusals the same photo would only meet again. Everything else may pass. */
const POINTLESS = new Set<ScanRefusal>([
  "not_configured",
  "no_household",
  "disabled",
  "daily_limit",
  "monthly_cap",
  "bad_image",
  "too_large",
  "not_a_receipt",
]);

export const canRetry = (refusal: ScanRefusal) => !POINTLESS.has(refusal);

/** A scan that did not work, still holding its photo. */
export interface FailedScan {
  message: string;
  file: File | null;
}

/**
 * Stays until it is dealt with, unlike a toast: a scan can take a minute, and
 * whoever started it has usually looked away by the time it fails.
 */
export function ScanFailed({
  failed,
  onRetry,
  onDismiss,
}: {
  failed: FailedScan;
  onRetry: (file: File) => void;
  onDismiss: () => void;
}) {
  const { file } = failed;
  return (
    <div
      role="alert"
      className="mt-2.5 rounded-2xl border border-destructive/40 bg-background p-3 text-foreground"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <p className="min-w-0 flex-1 text-sm">
          <span className="block font-bold">Nothing was saved from that photo</span>
          {failed.message}
        </p>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="grid h-7 w-7 shrink-0 place-items-center text-muted-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {file ? (
        <Button
          type="button"
          size="sm"
          className="mt-2.5 w-full rounded-full"
          onClick={() => onRetry(file)}
        >
          <RotateCcw className="mr-1.5 h-4 w-4" /> Try again with the same photo
        </Button>
      ) : null}
    </div>
  );
}
