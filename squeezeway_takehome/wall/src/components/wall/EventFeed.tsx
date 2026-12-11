"use client";

import { useShallow } from "zustand/react/shallow";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useWall } from "@/lib/runtime";
import { selectFeed } from "@/lib/selectors";
import type { FeedItem } from "@/lib/contracts";
import { cn } from "@/lib/utils";
import { siteToFile } from "@/lib/video/segments";
import type { Bay } from "@/lib/contracts";

function describe(
  f: FeedItem,
  bays: Record<string, Bay>,
): { text: string; tone: "accent" | "bad" | "warn" | "muted" | "plain" } {
  switch (f.kind) {
    case "pour": {
      if (!f.primary) return { text: `Shadow pour (${f.model}) · not counted`, tone: "muted" };
      // A cup that ended while the camera had no footage still counts; flag it so the operator
      // knows why nobody saw it on screen.
      const b = f.bay ? bays[f.bay] : undefined;
      const unseen = b && b.segments.length > 0 && siteToFile(b.segments, f.siteT) == null;
      return { text: `Cup ${f.size}${unseen ? " · no footage" : ""}`, tone: "accent" };
    }
    case "verdict":
      if (f.superseded) return { text: `Older verdict (${f.status}) · ignored`, tone: "muted" };
      if (f.status === "void")
        return {
          text: `Voided${f.reason ? ` · ${f.reason}` : ""}${f.changedMind ? " · changed" : ""}`,
          tone: "bad",
        };
      if (f.status === "relabel")
        return {
          text: `Relabel ${f.fromSize ?? "?"} → ${f.toSize ?? "?"}${f.changedMind ? " · changed" : ""}`,
          tone: "plain",
        };
      return { text: `Approved${f.changedMind ? " · reinstated" : ""}`, tone: "plain" };
    case "stream_added":
      return { text: "Bay added", tone: "plain" };
    case "stream_removed":
      return { text: "Bay removed", tone: "warn" };
    case "camera":
      return { text: `Camera ${f.state}${f.detail ? ` · ${f.detail}` : ""}`, tone: "warn" };
  }
}

const TONE = {
  accent: "text-site-accent",
  bad: "text-bad",
  warn: "text-warn",
  muted: "text-muted-foreground",
  plain: "text-foreground",
};

export function EventFeed({
  desk,
  bay,
  onClear,
}: {
  desk: boolean;
  bay: string | null;
  onClear: () => void;
}) {
  const all = useWall(useShallow(selectFeed(desk ? 60 : 16, desk ? bay : null)));
  const bays = useWall((s) => s.bays);
  // The wall view only lists what changes the count or needs attention. Shadow pours and
  // superseded verdicts are desk detail.
  const items = desk
    ? all
    : all
        .filter(
          (f) => !(f.kind === "pour" && !f.primary) && !(f.kind === "verdict" && f.superseded),
        )
        .slice(0, 14);
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b px-4",
          desk ? "h-9" : "h-12",
        )}
      >
        <h2 className={cn("caps", desk ? "text-[0.6rem]" : "text-xs")}>
          {desk && bay ? `Events · ${bay}` : "Recent events"}
        </h2>
        {desk && bay && (
          <Button variant="ghost" size="xs" onClick={onClear} aria-label="Show all bays">
            All bays <X />
          </Button>
        )}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ol className="divide-y divide-border">
          {items.length === 0 && <li className="px-4 py-3 text-muted-foreground">Nothing yet</li>}
          {items.map((f) => {
            const d = describe(f, bays);
            return (
              <li
                key={f.key}
                className={cn(
                  "flex items-baseline gap-3 px-4 transition-colors hover:bg-inset/70",
                  desk ? "py-1.5 text-sm" : "py-2.5 text-lg",
                )}
              >
                <span
                  className={cn(
                    "shrink-0 text-right font-mono tabular-nums text-muted-foreground",
                    desk ? "w-12 text-xs" : "w-16 text-base",
                  )}
                >
                  {f.siteT.toFixed(1)}s
                </span>
                <span className="min-w-0 shrink-0 font-extrabold tracking-tight">
                  {f.bay ?? "site"}
                </span>
                <span className={cn("min-w-0 truncate font-semibold", TONE[d.tone])} title={d.text}>
                  {d.text}
                  {desk && "pourId" in f && (
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{f.pourId}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      </ScrollArea>
    </section>
  );
}
