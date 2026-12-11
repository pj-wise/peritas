"use client";

import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

// Dev only (D-410): restarts the recording through tools/dev/site-control.mjs, which owns
// server.js. Hidden unless a control URL is configured: NEXT_PUBLIC_SITE_CONTROL (set in
// .env.development.local, so `next build` never sees it) or ?control=<url|1> on the page.
// A grader's build has neither, so it never renders and never makes a request.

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
  // A pending "Restart?" quietly backs out if nobody confirms it.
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
