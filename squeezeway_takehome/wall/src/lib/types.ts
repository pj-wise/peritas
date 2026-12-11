// Shapes of what the site server sends. These mirror INSTRUCTIONS.md; the brief is
// the authority if they ever disagree. Records on the wire can be malformed, so
// treat these as what a well-formed record looks like, not as a guarantee.

export type Segment = { file_t: number; site_t: number; duration: number };

export type StreamSpec = {
  id: string;
  url: string;
  width: number;
  height: number;
  fps: number; // nominal
  segments: Segment[];
};

export type Manifest = {
  site: string;
  t0_ms: number;
  server_time_ms: number;
  duration: number;
  model_input: { width: number; height: number; fit: "letterbox" };
  defaults: string[];
  streams: StreamSpec[];
};

export type DetBox = {
  cls: string;
  conf: number;
  track: number;
  bbox: [number, number, number, number];
};

export type DetRecord = {
  type: "det";
  stream: string;
  model: string;
  frame_idx: number;
  t: number;
  boxes: DetBox[];
};

export type PourRecord = {
  type: "pour";
  id: string;
  stream: string;
  model: string;
  t_start: number;
  t_end: number;
  size: "S" | "M" | "L";
};

export type VerdictRecord = {
  type: "verdict";
  pour: string;
  status: "void" | "ok" | "relabel";
  decided_at: number;
  reason?: string;
  size?: "S" | "M" | "L";
};

export type StreamAddedRecord = { type: "stream_added"; stream: string; manifest: StreamSpec };
export type StreamRemovedRecord = { type: "stream_removed"; stream: string };

export type SiteRecord =
  DetRecord | PourRecord | VerdictRecord | StreamAddedRecord | StreamRemovedRecord;
