import { Images, Loader2 } from "lucide-react";
import { useRef, useState } from "react";

import { type PriceReview, PriceReviewDialog } from "@/components/cart-beta/price-review-dialog";
import { SCAN_MESSAGES } from "@/components/receipt-scanner";
import { canRetry, type FailedScan, ScanFailed } from "@/components/scan-failed";
import { Button } from "@/components/ui/button";
import type { PriceBook } from "@/hooks/use-price-book";
import { type ScanRefusal, scanReceipt } from "@/lib/ai/receipt.functions";
import { shrinkImage } from "@/lib/images";

/** Each photo is one metered call, so a whole camera roll is not taken at once. */
const MAX_PHOTOS = 10;

/** Refusals that would meet every photo after this one as well. */
const STOPS = new Set<ScanRefusal>([
  "not_configured",
  "no_household",
  "disabled",
  "daily_limit",
  "monthly_cap",
]);

interface Pending {
  id: number;
  review: PriceReview;
}

/**
 * Old receipts, from photos already taken.
 *
 * Kept apart from the scan button because an old receipt is about a shop that
 * is over: it says what things cost and when, and must not tick anything off
 * this week's list or add to it.
 *
 * Each is offered for checking as soon as it is read, while the rest carry on
 * behind it.
 */
export function ReceiptUpload({ book }: { book: PriceBook }) {
  const input = useRef<HTMLInputElement | null>(null);
  const nextId = useRef(0);
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [queue, setQueue] = useState<Pending[]>([]);
  const [skipped, setSkipped] = useState<Pending[]>([]);
  const [failed, setFailed] = useState<(FailedScan & { id: number })[]>([]);
  const [saved, setSaved] = useState({ receipts: 0, prices: 0 });
  const [note, setNote] = useState("");

  const run = async (files: File[]) => {
    if (!files.length) return;
    const photos = files.slice(0, MAX_PHOTOS);
    setNote(
      files.length > MAX_PHOTOS
        ? `Reading the first ${MAX_PHOTOS}. Pick the other ${files.length - MAX_PHOTOS} after these.`
        : "",
    );
    // Names the house already uses, so "TOM PLUM LB" joins the tomatoes bought
    // before instead of starting a history of its own.
    const names = [...new Set(book.prices.map((p) => p.itemName))].slice(0, 100);
    const fail = (message: string, file: File | null) =>
      setFailed((list) => [...list, { id: nextId.current++, message, file }]);

    for (const [i, file] of photos.entries()) {
      setProgress({ at: i + 1, of: photos.length });
      try {
        const { base64, mimeType } = await shrinkImage(file);
        const result = await scanReceipt({
          data: { imageBase64: base64, mimeType, listNames: names },
        });
        if (!result.ok) {
          fail(SCAN_MESSAGES[result.refusal], canRetry(result.refusal) ? file : null);
          if (STOPS.has(result.refusal)) break;
          continue;
        }
        const { store, printed, purchasedOn } = result.receipt;
        const id = nextId.current++;
        setQueue((list) => [
          ...list,
          { id, review: { source: "receipt", store, lines: printed, date: purchasedOn } },
        ]);
      } catch (error) {
        console.error("[receipt] upload failed:", error);
        fail("The scan was cut off before it finished.", file);
      }
    }
    setProgress(null);
  };

  const current = queue[0];
  const next = () => setQueue((list) => list.slice(1));

  return (
    <div>
      {/* No `capture`: that would open the camera instead of the photo library. */}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-label="Old receipt photos"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void run(files);
        }}
      />
      <Button
        type="button"
        variant="secondary"
        className="h-11 w-full rounded-full"
        disabled={!!progress}
        onClick={() => input.current?.click()}
      >
        {progress ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Images className="mr-2 h-4 w-4" />
        )}
        {progress ? `Reading receipt ${progress.at} of ${progress.of}…` : "Upload old receipts"}
      </Button>
      <p className="mt-1.5 text-center text-xs text-muted-foreground">
        {note || "Saves prices under the receipt's own date. This week's list is not changed."}
      </p>

      {failed.map((f) => (
        <ScanFailed
          key={f.id}
          failed={f}
          onRetry={(file) => {
            setFailed((list) => list.filter((x) => x.id !== f.id));
            void run([file]);
          }}
          onDismiss={() => setFailed((list) => list.filter((x) => x.id !== f.id))}
        />
      ))}

      {!current && !progress && (saved.receipts || skipped.length) ? (
        <div
          role="status"
          className="mt-2.5 rounded-2xl bg-background p-3 text-sm font-bold text-foreground"
        >
          {saved.receipts ? (
            <p>
              ✅ {saved.prices} {saved.prices === 1 ? "price" : "prices"} saved from{" "}
              {saved.receipts} {saved.receipts === 1 ? "receipt" : "receipts"}
            </p>
          ) : null}
          {skipped.length ? (
            <div className="flex items-center justify-between gap-3">
              <p>
                ⚠️ {skipped.length} {skipped.length === 1 ? "receipt" : "receipts"} not saved
              </p>
              <Button
                size="sm"
                className="rounded-full"
                onClick={() => {
                  setQueue(skipped);
                  setSkipped([]);
                }}
              >
                Review
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {current ? (
        <PriceReviewDialog
          key={current.id}
          review={current.review}
          book={book}
          onSaved={(count) => {
            setSaved((s) => ({ receipts: s.receipts + 1, prices: s.prices + count }));
            next();
          }}
          onClose={() => {
            setSkipped((list) => [...list, current]);
            next();
          }}
        />
      ) : null}
    </div>
  );
}
