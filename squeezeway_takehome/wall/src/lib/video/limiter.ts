// One shared concurrency limiter for every video byte fetch on the page (D-201).
// server.js is HTTP/1.1 and Chromium allows 6 sockets per host; the SSE stream and the
// /manifest poll must always find a free socket, so video gets at most VIDEO_SLOTS.

export const VIDEO_SLOTS = 3;

type Waiter = {
  resolve: (release: () => void) => void;
  reject: (e: unknown) => void;
  signal?: AbortSignal;
};

export interface Limiter {
  acquire(signal?: AbortSignal): Promise<() => void>;
  readonly active: number;
  readonly queued: number;
}

export function createLimiter(slots: number): Limiter {
  let active = 0;
  const queue: Waiter[] = [];

  const makeRelease = () => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      active--;
      pump();
    };
  };

  function pump() {
    while (active < slots && queue.length) {
      const w = queue.shift()!;
      if (w.signal?.aborted) {
        w.reject(new DOMException("aborted", "AbortError"));
        continue;
      }
      active++;
      w.resolve(makeRelease());
    }
  }

  return {
    acquire(signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
        const w: Waiter = { resolve, reject, signal };
        queue.push(w);
        signal?.addEventListener(
          "abort",
          () => {
            const i = queue.indexOf(w);
            if (i >= 0) {
              queue.splice(i, 1);
              reject(new DOMException("aborted", "AbortError"));
            }
          },
          { once: true },
        );
        pump();
      });
    },
    get active() {
      return active;
    },
    get queued() {
      return queue.length;
    },
  };
}

export const videoLimiter = createLimiter(VIDEO_SLOTS);

/** Bays measured slower than their own bitrate (slow uplink) fetch through this lane only,
 *  so one starved camera can never hold the healthy bays' slots (D-206). 3 + 1 video
 *  sockets still leaves 2 of Chromium's 6 for SSE and /manifest. */
export const slowLimiter = createLimiter(1);
