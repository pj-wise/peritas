"use client";

import { useEffect, useRef, useState } from "react";
import { BayTile, SIDE_K } from "./BayTile";
import { TileErrorBoundary } from "./TileErrorBoundary";

const GAP = 12;
/** The picture slot is 16:9: most cameras are, and a portrait camera letterboxes inside it. */
const SLOT = 9 / 16;
/** Header + footer height as a fraction of tile width (their type scales with the tile, cqw). */
const CHROME_K = 0.225;
/** Fixed part of the chrome (borders), px. */
const CHROME_PX = 4;

/** Header height as a fraction of tile width, for the side-column layout (no footer). */
const HEADER_K = 0.09;

type Layout = { cols: number; rows: number; tw: number; th: number; side: boolean };

/** Columns x rows that maximise the picture for n tiles in w x h (D-412). Every tile is exactly
 *  as wide as its 16:9 picture, so feeds fill their tile edge to edge and all match; spare width
 *  centres the grid, spare height goes to black above and below the picture, never to empty
 *  page under the grid. */
export function layoutFor(n: number, w: number, h: number): Layout {
  let best = { cols: 1, rows: n, pw: 0, tw: 0, side: false };
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c);
    const colW = (w - GAP * (c - 1)) / c;
    const rowH = (h - GAP * (r - 1)) / r;
    // Stacked: header, picture, footer. Picture as wide as the tile.
    const stacked = Math.min(colW, (rowH - CHROME_PX) / (SLOT + CHROME_K));
    // Side: header, then picture | count column. Wins when the row is the tight side, i.e. the
    // window has width to spare (tall or narrow screens): the footer's height goes to the picture.
    const side = Math.min(
      colW / (1 + SIDE_K),
      (rowH - CHROME_PX) / (SLOT + HEADER_K * (1 + SIDE_K)),
    );
    if (stacked > best.pw) best = { cols: c, rows: r, pw: stacked, tw: stacked, side: false };
    if (side > best.pw * 1.03)
      best = { cols: c, rows: r, pw: side, tw: side * (1 + SIDE_K), side: true };
  }
  const rowH = (h - GAP * (best.rows - 1)) / best.rows;
  return {
    cols: best.cols,
    rows: best.rows,
    tw: Math.floor(best.tw),
    th: Math.floor(rowH),
    side: best.side,
  };
}

export function BayGrid({
  ids,
  desk,
  showShadow,
  focus,
  onFocus,
}: {
  ids: string[];
  desk: boolean;
  showShadow: boolean;
  focus: string | null;
  onFocus: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setSize({ w: e.contentRect.width, h: e.contentRect.height }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const L = layoutFor(Math.max(1, ids.length), size.w, size.h);
  return (
    <div ref={ref} className="min-h-0 flex-1">
      {size.w > 0 && (
        <div
          className="grid h-full content-start justify-center"
          style={{
            gap: GAP,
            gridTemplateColumns: `repeat(${L.cols}, ${L.tw}px)`,
            gridAutoRows: `${L.th}px`,
          }}
        >
          {ids.map((id) => (
            <TileErrorBoundary key={id} label={id}>
              <BayTile
                id={id}
                desk={desk}
                showShadow={showShadow}
                focused={focus === id}
                onFocus={onFocus}
                side={L.side}
              />
            </TileErrorBoundary>
          ))}
        </div>
      )}
    </div>
  );
}
