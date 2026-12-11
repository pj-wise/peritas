# Squeezeway Site Wall

A live wall for a Squeezeway site. It shows every bay's camera with the detector's boxes drawn
on top, a running cup count per bay, and a clear word on each bay's health. All bays show the
same moment in time, and the page keeps working through camera outages, dropped connections,
bad records and server restarts.

The reasoning behind each decision, and the evidence for it, is in `NOTES.md`. This file covers
how to run the wall and gives a short tour of what it does.

## Running It

You need Node 18 or newer. The site server (`server.js`) and a recording sit one folder up,
as in the take-home bundle.

**The built wall (what you score):**

    npm install
    npm run build                                         # static export to out/
    node ../server.js --data ../data/train_01 --app ./out
    # open http://localhost:8765/app/

**Developing against the live server:**

    cp .env.example .env.local                            # points the dev server at :8765
    node ../server.js --data ../data/train_01 --app ./out # in one terminal
    npm run dev                                           # in another: http://localhost:3000/app/

Stop `npm run dev` before running `npm run build`, because both write to `.next/`.

**Other commands:**

    npm test              # unit tests (vitest)
    npm run lint          # eslint
    npm run format        # prettier

Restarting `server.js` without `--t0` starts the recording, and the day, from zero. To restart
the server without resetting the day, pass the old start time: read `t0_ms` from `/manifest`,
then start the server again with `--t0 <t0_ms>`. The wall picks up either case on its own,
with no reload needed.

## What You'll See

**Header.** The site name, today's cup total, how many bays are live (and which ones aren't),
the site clock, and a Wall/Desk switch.

**Bay tiles.** One per camera, each showing the whole frame. Detector boxes sit on the cups, the
cup count is large enough to read from across the room, and a health pill says Live, Behind,
No footage, Camera down, Detector late, Offline or Removed. Each count is in an element with
`data-bay` and `data-count`.

**Event feed.** Pours and verdicts as they happen, newest first.

**Two views of the same page:**

- **Wall** (the default at 1600 px and wider) is for a big screen read from about 3 m. It has
  bigger counts, a short feed, troubled bays called out by name, and a full-screen button.
- **Desk** (the default on smaller screens) is for settling up close on a laptop. It adds cup
  sizes, void and open pours, pour ids, a settle table you can click to filter the feed by bay
  and download as CSV, and a switch to show the shadow model's boxes.

Your choice of view is remembered in the browser.

## How It Works, Briefly

**Every bay is in step.** Site time comes from the server's clock, not the browser's. Every bay
plays the footage for the same moment: site time minus a 1-second delay. The delay is one
setting, shared by all bays. It gives the detector time to deliver boxes for the frame on
screen, and at 1 second the bays measured within one or two frames of each other.

_Why:_ the brief checks sync by reading the time stamp burned into each frame. A wall where
bays drift apart, or where boxes land on the wrong frame, looks broken.

**Video is streamed by hand.** Each camera is played through Media Source Extensions, using
small range requests for bytes that already exist. All cameras share a small pool of
connections.

_Why:_ the server is HTTP/1.1, and the browser only opens a few connections per host. With
plain `<video>` tags, several cameras plus the event stream used up every connection, and the
counts froze. Small requests that always finish leave room for the event stream and the
manifest.

**Counts are rebuilt from history.** On load the wall asks for every event since the start of
the day, then follows the live stream. When the connection drops, it picks up from the last
event it saw, so nothing is missed or counted twice. A cup counts when it comes from the
primary model and its latest verdict, by decision time rather than arrival order, isn't void.

_Why:_ reloading the page, or opening it mid-afternoon, has to give the same numbers as
watching all day. The host is paid on these counts.

**Boxes land on the right frame.** The detector works on a squared-off (letterboxed) copy of
each frame, so boxes are mapped back onto the real picture. They're matched by site time to the
frame actually on screen. If a frame has no detection, the last boxes stay up for at most
120 ms, then clear. Nothing is ever drawn over the time stamp strip at the top of a frame.

**Health stays calm.** A pill has to see trouble for a full second before it changes, and good
health for a second and a half before it goes green again. Planned connection drops don't make
anything flicker.

_Why:_ a warning that flickers trains people to ignore it.

**Bad input never breaks the page.** Malformed records are dropped and counted ("n bad records
skipped" in the desk view), never thrown. Every tile has its own error boundary, so one broken
bay shows "Display fault" and recovers by itself while the others keep running.

**Real problems are labelled, not hidden:**

| Situation                      | What the wall does                                             |
| ------------------------------ | -------------------------------------------------------------- |
| Camera answers 503             | "Camera down", retries when the server says to                 |
| Slow uplink                    | Plays its own footage, labelled "Behind N s"                   |
| Gap in the footage             | "No footage" and when it resumes; the pour still counts        |
| Detector stalls                | "Detector late"; the video keeps playing                       |
| Bay removed                    | Leaves the grid but keeps its count in a "Removed" strip       |
| Bay added                      | Appears in the grid, no reload                                 |
| Site server down               | One red banner, counts dimmed and marked frozen, tiles Offline |
| Server restarts with a new day | Counts reset and refill; the bays stay on screen               |

**Layout fits the screen.** The grid tries each possible number of columns and picks the one
with the biggest pictures. On wide windows the count moves beside the video. Portrait cameras
are shown whole and narrow, never cropped or stretched. Nothing is hardcoded about bay names,
counts or sizes; everything comes from the server's manifest.

## Where Things Live

    src/app/page.tsx              the page: header, grid, feed, view switch
    src/app/globals.css           colour tokens and theme
    src/components/wall/          header, bay tiles, video, overlay, feed, settle table
    src/components/ui/            shadcn components (Base UI)
    src/lib/clock/                the site clock
    src/lib/video/                streaming, segments, keeping videos in step
    src/lib/events/               event stream, record checks, cup counting
    src/lib/overlay/              box geometry and frame matching
    src/lib/store/                the shared store (zustand)
    src/lib/fixtures/             canned states for designing without a server

## Testing Helpers

None of these change what a normal visit sees:

- `?fixture=<name>` shows a canned state with no server, for example `all-healthy`,
  `one-503`, `one-behind` or `one-removed`.
- `?delay=<seconds>` tries a different display delay (clamped to 0.2-3 s), used to measure
  sync.
- `window.__wall` is a read-only handle for reading the clock from browser tests.
- A "Restart day" button appears only in development, when a local restart helper is set up.
  A normal build never shows it.
