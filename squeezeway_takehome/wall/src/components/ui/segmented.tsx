"use client";

import { cn } from "@/lib/utils";

/** A pill-shaped segmented control: an inset track with the chosen option raised on a card-coloured pill. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = "sm",
  className,
  "aria-label": ariaLabel,
}: {
  value: T;
  options: Array<{ value: T; label: React.ReactNode; title?: string }>;
  onChange: (v: T) => void;
  size?: "sm" | "default";
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full border border-border bg-inset p-0.5",
        className,
      )}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            onClick={() => !on && onChange(o.value)}
            className={cn(
              "rounded-full border font-bold whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              size === "sm" ? "h-6 px-3 text-xs" : "h-8 px-4 text-sm",
              on
                ? "border-foreground/25 bg-card text-foreground shadow-[0_0_0_1px_rgb(0_0_0/0.4)]"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
