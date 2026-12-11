"use client";

import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

// Dev only. Site time is server.js's clock, so the browser can't restart a day by itself.
// This button asks tools/dev/site-control.mjs (which runs server.js as a child) to restart
// the recording. It stays hidden unless a control URL is configured, either
// NEXT_PUBLIC_SITE_CONTROL in .env.development.local (read by `next dev`, not `next build`)
// or ?control=<url|1> on the page. A normal production build has neither, so the button
// never renders and never makes a request.

function controlUrl(): string | null {
  try {
    const q = new URLSearchParams(window.location.search).get("control");
    if (q) return q === "1" ? `${window.location.protocol}//${window.location.hostname}:8766` : q;
  } catch {}
  return process.env.NEXT_PUBLIC_SITE_CONTROL || null;
}

export function RestartDay({ size = "sm" }: { size?: "sm" | "default" }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "confirm" | "busy" | "error">("idle");
  useEffect(() => setUrl(controlUrl()), []);
  // An unconfirmed "Restart the day?" (or an error) quietly goes back to idle after 4 s.
  useEffect(() => {
    if (state !== "confirm" && state !== "error") return;
    const t = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(t);
  }, [state]);
  if (!url) return null;

  const run = async () => {
    if (state === "idle" || state === "error") return setState("confirm");
    if (state !== "confirm") return;
    setState("busy");
    try {
      const r = await fetch(`${url.replace(/\/$/, "")}/restart`, { method: "POST" });
      if (!r.ok) throw new Error(String(r.status));
      // A new day is a new clock and a new event sequence: start the page over with it.
      window.location.reload();
    } catch {
      setState("error");
    }
  };

  return (
    <Button
      variant={state === "confirm" ? "destructive" : "outline"}
      size={size}
      onClick={run}
      disabled={state === "busy"}
      title="Dev only: restart the recording from site time 0 (tools/dev/site-control.mjs)"
    >
      <RotateCcw
        className={state === "busy" ? "animate-spin [animation-direction:reverse]" : undefined}
      />
      {state === "confirm"
        ? "Restart the day?"
        : state === "busy"
          ? "Restarting…"
          : state === "error"
            ? "Helper not running"
            : "Restart day"}
    </Button>
  );
}
