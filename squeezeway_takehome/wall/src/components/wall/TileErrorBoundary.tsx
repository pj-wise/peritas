"use client";

import { Component, type ReactNode } from "react";

// One per bay: a bay that throws while rendering shows a quiet fault card and the
// other bays keep running. It retries itself after a few seconds.
export class TileErrorBoundary extends Component<
  { children: ReactNode; label: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  private timer: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[wall] tile ${this.props.label} crashed`, error);
    this.timer = setTimeout(() => this.setState({ error: null }), 5000);
  }

  componentWillUnmount() {
    if (this.timer) clearTimeout(this.timer);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full min-h-24 flex-col items-center justify-center gap-1 rounded-xl bg-card p-4 text-center ring-1 ring-bad/40">
          <span className="text-lg font-semibold">{this.props.label}</span>
          <span className="text-sm text-muted-foreground">Display fault · recovering</span>
        </div>
      );
    }
    return this.props.children;
  }
}
