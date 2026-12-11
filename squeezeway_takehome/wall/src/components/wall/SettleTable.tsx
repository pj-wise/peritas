"use client";

import { Download } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { useRuntime, useWall } from "@/lib/runtime";
import { EMPTY_COUNTS, selectBayIds } from "@/lib/selectors";
import type { BayCounts } from "@/lib/contracts";
import { cn } from "@/lib/utils";

const COLS: Array<{ key: string; label: string; title: string; get: (c: BayCounts) => number }> = [
  {
    key: "cups",
    label: "Cups",
    title: "Counted: primary-model pours not voided",
    get: (c) => c.counted,
  },
  { key: "void", label: "Void", title: "Voided by the desk (not counted)", get: (c) => c.voided },
  {
    key: "rel",
    label: "Rel",
    title: "Relabelled (still counted, size changed)",
    get: (c) => c.relabeled,
  },
  {
    key: "pend",
    label: "Open",
    title: "Counted, no verdict from the desk yet",
    get: (c) => c.pendingVerdicts,
  },
  { key: "S", label: "S", title: "Counted small", get: (c) => c.bySize.S },
  { key: "M", label: "M", title: "Counted medium", get: (c) => c.bySize.M },
  { key: "L", label: "L", title: "Counted large", get: (c) => c.bySize.L },
];

function Row({
  id,
  focused,
  onFocus,
}: {
  id: string;
  focused: boolean;
  onFocus: (id: string) => void;
}) {
  const c = useWall((s) => s.counts[id] ?? EMPTY_COUNTS);
  const removed = useWall((s) => s.bays[id]?.lifecycle === "removed");
  return (
    <tr
      className={cn(
        "cursor-pointer border-t border-border hover:bg-muted/60",
        removed && "text-muted-foreground",
        focused && "bg-site-accent/15",
      )}
      onClick={() => onFocus(id)}
      title="Show this bay's events"
    >
      <th scope="row" className="truncate py-1 pr-2 text-left font-bold">
        {id}
        {removed && <span className="ml-1 text-xs">(removed)</span>}
      </th>
      {COLS.map((col) => (
        <td
          key={col.key}
          className={cn(
            "py-1 pl-2 text-right tabular-nums",
            col.key === "cups" && "font-extrabold text-foreground",
          )}
        >
          {col.get(c)}
        </td>
      ))}
    </tr>
  );
}

/** A CSV the site host can be paid from: one row per bay (removed bays included), then the total. */
function toCsv(
  site: string | null,
  siteT: number,
  rows: Array<[string, string, BayCounts]>,
): string {
  const head = [
    "bay",
    "status",
    ...COLS.map((c) =>
      c.key === "pend" ? "no_verdict_yet" : c.key === "rel" ? "relabelled" : c.label.toLowerCase(),
    ),
  ];
  const lines = rows.map(([id, life, c]) => [id, life, ...COLS.map((col) => col.get(c))]);
  const total = ["TOTAL", "", ...COLS.map((col) => rows.reduce((n, [, , c]) => n + col.get(c), 0))];
  const esc = (v: unknown) =>
    /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  return (
    [`# site ${site ?? "?"} as of site time ${siteT.toFixed(1)} s`, head, ...lines, total]
      .map((r) => (Array.isArray(r) ? r.map(esc).join(",") : r))
      .join("\n") + "\n"
  );
}

/** Desk view: the per-bay numbers whoever settles the day signs off on. Removed bays stay in
 *  the table because the host is still paid on them. */
export function SettleTable({
  focus,
  onFocus,
}: {
  focus: string | null;
  onFocus: (id: string) => void;
}) {
  const { store, clock } = useRuntime();
  const ids = useWall(useShallow(selectBayIds));
  const exportCsv = () => {
    const s = store.getState();
    const t = clock.displayT();
    const rows = ids.map(
      (id) =>
        [id, s.bays[id]?.lifecycle ?? "", s.counts[id] ?? EMPTY_COUNTS] as [
          string,
          string,
          BayCounts,
        ],
    );
    const blob = new Blob([toCsv(s.site, Number.isFinite(t) ? t : 0, rows)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${s.site ?? "site"}-cups-${Math.floor(Number.isFinite(t) ? t : 0)}s.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const totals = useWall(
    useShallow((s) =>
      COLS.map((col) => ids.reduce((sum, id) => sum + col.get(s.counts[id] ?? EMPTY_COUNTS), 0)),
    ),
  );
  return (
    <section className="rounded-2xl border border-border bg-card px-4 py-3">
      <div className="flex items-center justify-between pb-1">
        <h2 className="caps text-[0.6rem]">Settle the day</h2>
        <Button
          variant="ghost"
          size="xs"
          onClick={exportCsv}
          title="Download the per-bay counts as CSV"
        >
          <Download /> CSV
        </Button>
      </div>
      <table className="w-full table-fixed text-sm">
        <colgroup>
          <col className="w-[30%]" />
        </colgroup>
        <thead className="caps text-[0.6rem]">
          <tr>
            <th className="pb-1 text-left font-bold">Bay</th>
            {COLS.map((col) => (
              <th key={col.key} className="pb-1 pl-2 text-right font-bold" title={col.title}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => (
            <Row key={id} id={id} focused={focus === id} onFocus={onFocus} />
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-border font-extrabold">
            <th scope="row" className="py-1 text-left">
              Total
            </th>
            {totals.map((n, i) => (
              <td key={COLS[i].key} className="py-1 pl-2 text-right tabular-nums">
                {n}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
