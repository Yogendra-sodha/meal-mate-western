import { ImagePlus, Images, Loader2, ScrollText, X } from "lucide-react";
import { useRef, useState } from "react";

import { type PriceReview, PriceReviewDialog } from "@/components/cart-beta/price-review-dialog";
import { SCAN_MESSAGES } from "@/components/receipt-scanner";
import { canRetry, type FailedScan, ScanFailed } from "@/components/scan-failed";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PriceBook } from "@/hooks/use-price-book";
import { type ScanRefusal, scanReceipt } from "@/lib/ai/receipt.functions";
import { MAX_PAGES } from "@/lib/ai/receipt-schema";
import { toPages } from "@/lib/images";

/** Each photo is one metered call, so a whole camera roll is not taken at once. */
const MAX_PHOTOS = 10;

/** What the host takes in one request, with room for the rest of it. */
const MAX_UPLOAD = 4_200_000;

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
function useReceiptUpload(book: PriceBook) {
  const input = useRef<HTMLInputElement | null>(null);
  const nextId = useRef(0);
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [queue, setQueue] = useState<Pending[]>([]);
  const [skipped, setSkipped] = useState<Pending[]>([]);
  const [failed, setFailed] = useState<(FailedScan & { id: number; parts: File[] })[]>([]);
  const [saved, setSaved] = useState({ receipts: 0, prices: 0 });
  const [note, setNote] = useState("");
  /** several photos picked, and not yet known whether they are one receipt */
  const [asking, setAsking] = useState<File[] | null>(null);

  /** `together` when the photos are parts of one receipt, not one each */
  const run = async (files: File[], together = false) => {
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
    const fail = (message: string, parts: File[] | null) =>
      setFailed((list) => [
        ...list,
        { id: nextId.current++, message, file: parts?.[0] ?? null, parts: parts ?? [] },
      ]);

    const receipts = together ? [photos.slice(0, MAX_PAGES)] : photos.map((f) => [f]);
    if (together && files.length > MAX_PAGES) setNote(`Only the first ${MAX_PAGES} were read.`);
    for (const [i, parts] of receipts.entries()) {
      setProgress({ at: i + 1, of: receipts.length });
      try {
        const pages: Awaited<ReturnType<typeof toPages>> = [];
        for (const part of parts)
          if (pages.length < MAX_PAGES)
            pages.push(...(await toPages(part, MAX_PAGES - pages.length)));
        if (pages.reduce((n, p) => n + p.base64.length, 0) > MAX_UPLOAD) {
          fail("Those photos are too big to send together. Try fewer at a time.", null);
          continue;
        }
        const [first, ...rest] = pages;
        const result = await scanReceipt({
          data: {
            imageBase64: first!.base64,
            mimeType: first!.mimeType,
            morePages: rest.map((p) => ({ data: p.base64, mimeType: p.mimeType })),
            listNames: names,
          },
        });
        if (!result.ok) {
          fail(SCAN_MESSAGES[result.refusal], canRetry(result.refusal) ? parts : null);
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
        fail("The scan was cut off before it finished.", parts);
      }
    }
    setProgress(null);
  };

  const current = queue[0];
  const next = () => setQueue((list) => list.slice(1));

  return {
    progress,
    note,
    pick: () => input.current?.click(),
    input: (
      // No `capture`: that would open the camera instead of the photo library.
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
          if (files.length > 1) setAsking(files);
          else void run(files);
        }}
      />
    ),
    /** what became of the photos, and the check of each; empty when idle */
    results: (
      <>
        {failed.map((f) => (
          <ScanFailed
            key={f.id}
            failed={f}
            onRetry={() => {
              setFailed((list) => list.filter((x) => x.id !== f.id));
              void run(f.parts, f.parts.length > 1);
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
              <div className="flex items-center justify-between gap-3">
                <p>
                  ✅ {saved.prices} {saved.prices === 1 ? "price" : "prices"} saved from{" "}
                  {saved.receipts} {saved.receipts === 1 ? "receipt" : "receipts"}
                </p>
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setSaved({ receipts: 0, prices: 0 })}
                  className="grid h-7 w-7 shrink-0 place-items-center text-muted-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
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

        {asking ? (
          <Dialog open onOpenChange={(v) => !v && setAsking(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{asking.length} photos</DialogTitle>
                <DialogDescription>Are they parts of one receipt?</DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-2">
                {[true, false].map((together) => (
                  <Button
                    key={String(together)}
                    size="lg"
                    variant="outline"
                    className="h-24 flex-col gap-2"
                    onClick={() => {
                      setAsking(null);
                      void run(asking, together);
                    }}
                  >
                    {together ? <ScrollText className="h-6 w-6" /> : <Images className="h-6 w-6" />}
                    {together ? "One receipt" : `${asking.length} receipts`}
                  </Button>
                ))}
              </div>
            </DialogContent>
          </Dialog>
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
      </>
    ),
  };
}

/** The full-width button, for among the other ways to scan. */
export function ReceiptUpload({ book }: { book: PriceBook }) {
  const { progress, note, pick, input, results } = useReceiptUpload(book);
  return (
    <div>
      {input}
      <Button
        type="button"
        variant="secondary"
        className="h-11 w-full rounded-full"
        disabled={!!progress}
        onClick={pick}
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
      {results}
    </div>
  );
}

/**
 * The same as a round button for a page header, with its progress and results
 * handed back to go below it.
 */
export function useReceiptUploadButton(book: PriceBook) {
  const { progress, note, pick, input, results } = useReceiptUpload(book);
  return {
    button: (
      <>
        {input}
        <Button
          type="button"
          size="icon"
          className="h-10 w-10 rounded-full"
          disabled={!!progress || book.missing || book.loading}
          onClick={pick}
          aria-label="Upload old receipts"
        >
          {progress ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <ImagePlus className="h-5 w-5" />
          )}
        </Button>
      </>
    ),
    below: (
      <div className="mb-3 empty:hidden">
        {progress ? (
          <div role="status" className="flex items-center gap-3 text-xs font-bold">
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
              <span
                className="block h-full rounded-full bg-primary transition-all"
                style={{ width: `${((progress.at - 0.5) / progress.of) * 100}%` }}
              />
            </span>
            {progress.at}/{progress.of}
          </div>
        ) : null}
        {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
        {results}
      </div>
    ),
  };
}
