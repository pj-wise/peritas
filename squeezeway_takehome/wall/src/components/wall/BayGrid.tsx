"use client";

import { useEffect, useRef, useState } from "react";
import { BayTile, SIDE_K } from "./BayTile";
import { TileErrorBoundary } from "./TileErrorBoundary";

const GAP = 12;
/** The picture slot is 16:9: most cameras are, and a portrait camera letterboxes inside it. */
const SLOT = 9 / 16;
/** Header + footer height as a fraction of tile width. Their type is sized in cqw, so this
 *  scales with the tile rather than being a fixed pixel height. */
const CHROME_K = 0.225;
/** The fixed part of the chrome (borders), in px. */
const CHROME_PX = 4;

/** Header height as a fraction of tile width, for the side-column layout (no footer). */
const HEADER_K = 0.09;

type Layout = { cols: number; rows: number; tw: number; th: number; side: boolean };

/** Picks the columns x rows that give the biggest picture for n tiles in a w x h area.
 *  Every tile is exactly as wide as its 16:9 picture, so all feeds fill their tile edge to
 *  edge and match each other. Spare width centres the grid; spare height becomes black above
 *  and below the picture rather than an empty strip of page under the grid. */
export function layoutFor(n: number, w: number, h: number): Layout {
  let best = { cols: 1, rows: n, pw: 0, tw: 0, side: false };
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c);
    const colW = (w - GAP * (c - 1)) / c;
    const rowH = (h - GAP * (r - 1)) / r;
    // Stacked: header, picture, footer, with the picture as wide as the tile.
    const stacked = Math.min(colW, (rowH - CHROME_PX) / (SLOT + CHROME_K));
    // Side: header, then the picture with the count in a column beside it. This wins when
    // height is the tight side (the window has width to spare), because the footer's height
    // goes to the picture instead. It has to beat stacked by 3% to be worth the switch.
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
