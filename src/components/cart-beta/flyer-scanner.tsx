import { Loader2, Newspaper } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { SCAN_MESSAGES } from "@/components/receipt-scanner";
import { Button } from "@/components/ui/button";
import type { ParsedReceipt } from "@/lib/ai/receipt-schema";
import { scanReceipt } from "@/lib/ai/receipt.functions";
import { shrinkImage } from "@/lib/images";

const MESSAGES = {
  ...SCAN_MESSAGES,
  bad_image: "That file is not a photo. Pick a picture of the flyer.",
  not_a_receipt: "No grocery prices in that picture. Try a flyer page or a shelf tag.",
  unreadable: "Could not read it. Try one page at a time, closer and in more light.",
};

/** Reads advertised prices off a flyer, a shelf tag or a screenshot of either. */
export function FlyerScanner({
  listNames,
  onScanned,
}: {
  listNames: string[];
  onScanned: (result: ParsedReceipt) => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const { base64, mimeType } = await shrinkImage(file);
      const result = await scanReceipt({
        data: { imageBase64: base64, mimeType, listNames, kind: "flyer" },
      });
      if (result.ok) onScanned(result.receipt);
      else toast.error(MESSAGES[result.refusal] ?? "Could not read the flyer.");
    } catch (error) {
      console.error("[flyer] scan failed:", error);
      toast.error("Could not scan that photo");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <>
      {/* No `capture`: flyers are as often a saved screenshot as a photo. */}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <Button
        type="button"
        variant="secondary"
        className="h-11 w-full rounded-full"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Newspaper className="mr-2 h-4 w-4" />
        )}
        {busy ? "Reading prices…" : "Scan a flyer or shelf tag"}
      </Button>
    </>
  );
}
