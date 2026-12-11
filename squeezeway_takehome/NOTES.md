# Notes

## What I Built

- **Every bay shows the same moment.** That moment is the site clock minus one second. There's one delay for the whole wall (`DISPLAY_DELAY_S`), and the clock is anchored to the server, so every bay agrees on what "now" is.
- **Video is fed in small chunks (MSE), not a plain `<video src>`.**
  - Each bay reads the start of its WebM file once to learn where the frames are, then fetches small chunks (128 KB at most) of footage that already exists.
  - All bays share a pool of 3 downloads at a time, plus 1 spare for a slow camera.
  - Every request finishes instead of hanging open at the live edge, so the event stream and `/manifest` always get a connection.
  - I didn't use a player library.
- **Boxes land on the frame that's actually on screen.**
  - The detector reports boxes in its own letterboxed coordinates, which I map onto the frame as drawn.
  - Each box is matched by its timestamp `t`, never by `frame_idx`, and only if it's within 1.5x that bay's usual gap between detections.
  - Boxes are drawn on a canvas that stops below the timestamp strip.
- **Counts are never lost or doubled.**
  - On load the wall asks for every event from the start (`since=-1`). After a dropped connection it picks up from the last event it saw.
  - A cup counts when it came from the `v1` model and its latest verdict (by `decided_at`) isn't void.
  - Each count sits in an element with `data-bay` and `data-count`, including bays that have been removed.
- **Each bay has a status pill** with a colour, an icon and a word: Live, Behind N s, No footage (with when it comes back), Camera down, Detector late or Removed. The header also shows whether the event stream is connected and how many bad records were skipped.
- **One page, two layouts.** It picks one by screen width, and you can switch (it remembers your choice).
  - **Wall** (1600 px and wider), for reading across the room: big counts, any bay in trouble named in the status line with a coloured border, a short event feed, and a full-screen button.
  - **Desk**, for someone sitting down to settle the day: cup sizes, open and voided pours, pour ids, a settle table you can click to filter the feed to one bay, a CSV download, and a switch to show the shadow model's boxes.
- **A server outage is one problem, not six.** You get one red banner ("counts frozen as of mm:ss") and quiet "Offline" tiles. Everything recovers on its own, and the cameras retry as soon as `/manifest` answers again.

## Decisions Where The Brief Was Silent

Each decision is what I chose, followed by why.

### Timing and video

**One second of delay.**
I tried half a second first. The browser never had more than half a second of video buffered ahead, and my estimate of the live edge can be up to 0.43 s off, so healthy bays kept slipping 4-8 frames.

| Delay | Samples within 1 frame    | Worst gap between bays |
| ----- | ------------------------- | ---------------------- |
| 0.5 s | 129 of 172                | 4-8 frames             |
| 1.0 s | 199 of 203 (all within 2) | 1.6 frames             |

Detections almost always arrive within 0.25 s, so the boxes line up either way, and nobody walking past can tell the wall is a second behind. I didn't make the delay long enough to hide bay2's 4-second detector stall, because then the whole wall would be stale all day for the sake of one rare event.

**A camera on a slow connection keeps playing its own footage, labelled "Behind N s".**
If it falls 6 s behind, it skips ahead to the newest keyframe. It gets its own download slot, and other bays' downloads are cut off after 1.2 s, so one bad connection never makes the other bays stutter. The operator always sees real footage that's clearly marked as late, never a frozen picture pretending to be live.

**When there's no footage to show, the video is hidden and the tile says why and when it'll be back.**
That covers not started yet, a gap, a 503 or an error. After a 503 the wall waits as long as the server's Retry-After says, or backs off between 0.5 and 10 s if it doesn't say. The next piece of video is loaded 2.5 s early. The wall never shows footage from the wrong time as if it were now.

**Nothing is drawn over the timestamp strip** (the top 26 px or 4% of the frame, whichever is larger).
Boxes are cut off at that line, and their labels move inside the box. The timestamp stays readable, and a cut-off box still clearly means "cup at the top".

**Missing or late detections.**
If a frame has no detection, or an empty one between frames that have boxes, the last boxes stay up for at most 120 ms and then disappear. If the newest detection is more than 1 s behind the frame on screen, the pill says "Detector late" and the video keeps playing. Blinking boxes look like a fault, a stale box in the wrong place is worse than no box, and the pill makes it clear the detector is behind, not that the cup has gone.

### Counting

**Counts update as soon as the pour or verdict arrives,** not held back to line up with the video.
The count is the number the business runs on, and it shouldn't lag behind what the site already knows.

**Counting edge cases.**

- If the same pour id turns up twice, the first one counts.
- A size correction only applies while it's in effect.
- Pours on removed or unknown bays still count.
- When an older verdict arrives late, the feed marks it `superseded`. When a verdict flips, the feed says "changed mind".

These rules agree with the separate counting script I wrote to check the wall, and the feed always explains why a count went down or came back.

**The shadow model (anything other than `v1`) is never counted.**
Its boxes are hidden unless you turn them on in the desk view. It uses a different record format, which I read properly instead of treating it as junk. The wall shows what's billed; counting the shadow model would make bay6 read 17 instead of 8.

**A pour during a gap in the footage still counts, and the feed marks it "no footage".**
That matches what the desk will see, and it explains why nobody saw the cup. I checked on screen that only `p-bay3-002` gets the marker.

### Bad data

**Bad records are thrown out whole and counted per bay ("n bad records skipped"), with no pop-ups.**
Boxes that poke up to 1% past the edge are trimmed to fit. If a frame gets more than one valid detection, the latest one wins. Junk never changes a count or flashes a box, and normal detector rounding (229 boxes, never more than 1.5 px over) never loses a box.

**Times that can't be right count as bad records.**
That covers negative, backwards or missing pour times, and anything stamped more than 5 s in the future. A device clock that says "before the day started" or "next century" is broken, and paying out on it is worse than flagging it for the desk.

**Boxes with a class I don't recognise are still drawn,** in a neutral colour with their label.
A strange label does no harm; throwing away the cup boxes in the same record would.

### Bays coming and going

**A removed bay leaves the grid, but its count doesn't disappear.**
The other bays keep their places, and the removed one moves to a "Removed" strip with its count and the time it went. It stays in the total and the settle table, and it's rebuilt correctly after a reload. The host gets paid for cups already poured, so a count that vanishes looks like lost money.

**Bays can be added or removed two ways:** through `/manifest` and through `stream_added`/`stream_removed` events.
I compare each manifest with the previous manifest, not with what the wall is currently showing. If an event removes a bay but the manifest still lists it for one more poll, the bay stays removed instead of flickering back and forth.

**After a reload or a server restart, the wall fetches every event from the start again and rebuilds.**
If the server comes back as a new day (a new `t0`), the counts reset but the last known bays stay on screen. Counts after a reload always match counts without one, and the wall never goes blank while it waits.

### What the operator sees

**Trouble has to be visible from across the room.**
The tile border turns red or amber and the status line names the bay ("bay5 · Camera down"), because a small pill alone can't be read from 3 m. Gaps and "ended" stay grey, because nothing is wrong.

**Status pills don't flicker.**
A pill has to see a worse state for a full second before it changes, and Live again for 1.5 s before it goes back to green. The event stream only counts as down after 5 s without reconnecting. Planned reconnects don't show at all, and pills that flicker teach people to ignore them. The "N of M live" line in the header waits the same way, so it never disagrees with the tiles.

**If the server goes down: one banner, "Offline" tiles, dimmed counts.**
Cameras retry as soon as the server is back. Six red "Video error" tiles would send someone off to check six cameras that are fine, and frozen numbers shouldn't look live.

**If one tile crashes, only that tile shows "Display fault, recovering",** and it restarts itself after 5 s.
One labelled bay is better than a white page, and nobody has to touch the wall.

**The event feed is different in each view.**
The wall shows the latest events and leaves out shadow and superseded ones; the desk shows the last 60, with ids. From across the room the question is "what just changed the numbers?". At the desk it's "why?".

**Settling up.**
Click a bay to see only its events, and download the settle table as a CSV. "Why does bay3 say 8?" and "can you send me the numbers?" are the two questions someone at the desk will ask.

**Tiles are sized to fit the video, not the column.**
The grid tries each possible number of columns and picks whichever makes the videos biggest. If there's spare width, the count moves beside the video instead of below it. Bay4 is a portrait camera (360x640), so it's shown whole and narrow instead of cropped or stretched.

## What I Found In The Recording

**The correct counts:**

| bay1 | bay2 | bay3 | bay4 | bay5 | bay6 | Total  |
| ---- | ---- | ---- | ---- | ---- | ---- | ------ |
| 7    | 8    | 8    | 7    | 6    | 8    | **44** |

- **bay2's detector stalls.**
  - No bay2 detections arrive between 36.143 s and 40.000 s.
  - Then 44 of them (for t 36.0-39.44, seq 3913-4012) all arrive within half a second, up to 4.355 s late.
  - Everywhere else, detections arrive within 0.25 s, and 22-25% arrive out of order.
  - The wall shows "Detector late" for bay2 and keeps the video running.
- **5 broken lines.**

  | Line | Problem                 |
  | ---- | ----------------------- |
  | 1490 | cut-off JSON            |
  | 3232 | `conf "n/a"`            |
  | 4685 | `bbox null`             |
  | 5832 | bbox `[-40,10,900,400]` |
  | 7078 | `cls "straw"`           |

  The four that parse arrive _before_ the real detection for the same frame, so a "first one per frame wins" rule would draw the junk. The wall skips four of them, and the real detection replaces the fifth.

- **bay6 also has a shadow model, `v2-shadow`,** with a different record format (`objects/label/score/box_xyxy`). Its boxes are identical to v1's but arrive 0.3 s later, and its 9 pours are shifted by 0.1 s.
- **Gaps in the footage.**
  - bay2 (25 fps) has no video before 3.2 s.
  - bay3 has none from 20 to 28 s, but its file has no gap in it: 20.0 s into the file is 28.0 s on the site clock.
  - Pour `p-bay3-002` (23.227-27.31 s) falls entirely inside that gap and has no detections, yet it was approved (seq 3814), so it counts.
- **`frame_idx` counts from the start of each file,** so it doesn't match site time anywhere on bay2, or on bay3 after 28 s.
- **208 boxes reach into the 26 px timestamp strip,** because the cup slides towards the top right. A program can read the timestamp (`101`, then the bay number, a 16-bit frame number and a check bit), and I decoded it for every sync measurement.
- **Faults in the recording.** The event stream drops every 25 s, and bay5 returns 503 for the first 6 s (with the header). There are no slow cameras, no bays added or removed, and no pour gets more than one verdict, so I built my own test recordings to try those cases, including the `decided_at` trap.
- **Connection limit (found while building).** Chrome only opens 6 connections at a time to an HTTP/1.1 server like this one. With nine `<video>` tags plus the event stream, 3 bays never loaded and **no events or manifest polls got through at all**, so the counts would have frozen. That's why the video uses MSE.

## How I Know It's Right

### Independent counting script

`tools/groundtruth.mjs` works out the counts from `events.jsonl`, both at the end and at any moment along the way. I wrote it separately from the wall's own counting code so each can check the other, and I checked bay1 and bay5 by hand.

### 121 unit tests (vitest)

They cover parsing, counting, footage segments, box positions and retry timing. They include:

- replaying all of train_01 and matching the script's counts at the end and after reloads at 30, 45 and 80 s
- reloads while bays are being added and removed, on each of my test recordings

### Browser tests (Playwright) on the built page

I ran these on train_01 and on 5 recordings I made:

1. different ids
2. verdicts out of order, duplicates and junk
3. bays added and removed, 503s, a slow camera and 7 s stream drops
4. 9 bays
5. a slow camera

Results:

- **Counts:** right in 360 out of 360 checks on each recording, including reloads part way through and after the end, and a page opened at 345 s. The one deliberate miss is one bay on the messy recording, off by one because of a pour with a negative time.
- **Sync:** measured by decoding the timestamp on screen and comparing it with where the wall should be. On train_01, every bay was within 2 frames every time, and 90% of the time all bays were within 1.8 frames of each other. With a slow camera next to them, healthy bays stayed within one frame in 55 of 55 samples.
- **Restart:** I killed the server and started it again with the same `--t0`. The wall recovered without a reload, the counts stayed right, and the bays stayed within 2 frames.
- **Long run:** a 10-minute run kept memory flat at about 12 MB. There were no page errors in any run. A completely clean rebuild (`rm -rf node_modules .next out`) worked.
- **Layout:** I checked 7 window sizes in both views. The videos were all the same size, nothing scrolled, and no tile had black bars.

## What I Changed Outside The Page

- **The shell.** I took out the starter's sidebar and top bar. Nobody navigates a wall from 3 m away, and they took space from the video. The site name, clock, status and view switch now sit in one header strip. The starter also had three sites hardcoded and called every recording "Westfield Mall"; the header now shows the real site from `/manifest`.
- **Styling.** I adjusted the dark colours (navy panels, softer green, amber and red). I added an `--inset` background colour, a `caps` style for small labels, and a small `Segmented` control for the Wall/Desk switch.
- **Packages.** I added `zustand` for state: the counting and video code run outside React, and this lets a count change redraw just one tile. I also added `vitest` and `prettier` as dev tools. Playwright is only in `tools/qa`, not in `wall/`.
- **Testing hooks.** None of these change how the wall normally behaves.
  - `window.__wall`: read-only, so tests can read the clock.
  - `?delay=<s>`: between 0.2 and 3, for measuring sync.
  - `?fixture=<scenario>`: shows canned states without a server.
  - A "Restart day" button that only appears when a local dev helper is set up.

## What I Would Do Next

1. **Check box positions frame by frame during detector bursts and stalls.** My tests checked the detector status at those moments, not where the boxes landed. I've only confirmed the boxes sit on the cup from screenshots.
2. **Run it for a long time on long footage.** The 10-minute run only had 90 s of video, so I haven't properly tested how it clears out old video or how the download pool holds up.
3. **Fix small offsets of under a frame.** bay5 runs about half a frame ahead after its 503s, and bay1 about one frame ahead after a restart (both within 2). The 25 fps bays read about half a frame behind because of how a 60 Hz screen refreshes. I'd realign a bay with the clock after it recovers.
4. **Test Firefox and Safari.** I've only tested Chrome.
5. **Check the delay again on longer recordings with bigger keyframes.** If it needs to change, it's one number.
6. **Smooth the confidence numbers on the boxes.** They jump around from frame to frame (bay1 swings between 56% and 97%). A short average, for display only, would look calmer without touching the counts.

## Time Spent

TODO
