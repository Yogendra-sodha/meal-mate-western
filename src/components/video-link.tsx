import { ExternalLink, Youtube } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * A saved video, as one large tap target that opens it.
 *
 * Opens in a new tab so the YouTube app or player takes over without losing
 * the recipe page underneath — the cook comes back to the steps afterwards.
 */
export function VideoLink({
  url,
  title,
  className,
}: {
  url: string;
  /** the dish, when several videos are listed together */
  title?: string;
  className?: string;
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className={cn(
        "flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3 transition-colors hover:bg-accent",
        className,
      )}
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#ff0000] text-white">
        <Youtube className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold">
          {title ? `Watch ${title}` : "Watch the video"}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{hostOf(url)}</span>
      </span>
      <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
    </a>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
