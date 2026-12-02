---
name: detection-overlay
description: Map detector boxes from letterboxed model-input space onto the displayed video, matched to the exact frame on screen, drawn with the design tokens and never over the frame stamp. Use for anything under wall/src/lib/overlay or DetectionOverlay.tsx.
---

# Detection overlay

Graders check that "the boxes sit on the cup" on the frame they belong to.

## 1. Geometry (`lib/overlay/geometry.ts`, pure, unit-tested)

Model input `Mw x Mh` (from manifest `model_input`) and frame `W x H` (from the stream):

```
s    = min(Mw / W, Mh / H)
padX = (Mw - W * s) / 2
padY = (Mh - H * s) / 2
frameX = (x - padX) / s
frameY = (y - padY) / s
```

Check it with train_01's numbers (640x360 into 320x320: s = 0.5, padY = 70). Then the brief's example: bbox `[136.7, 168.9, 181.4, 231.6]` on bay1 frame 338 should land on the cup. The numbers come from the manifest, never from literals.

- Frame → screen: render the video at its exact aspect ratio, so the canvas overlays it 1:1 and no `object-fit` offsets are needed. Otherwise compute the contain rect. Use ResizeObserver and a canvas scaled by `devicePixelRatio`.
- Clamp to the frame and drop degenerate boxes. If `fit` isn't `letterbox`, use letterbox and flag it (log).

## 2. Which boxes for which frame

- Input: `presentedFrame.siteT` from the video controller (rVFC). Never use `displayT`; the frame on screen is the truth.
- Buffer per bay, sorted by `t`. Insert out-of-order arrivals in place.
- Match: the det with `|det.t - frameT| ≤ tol`, where `tol` is about half the frame interval (estimate it from observed det spacing; nominal fps is only a hint).
- **No det for this frame** (missed frame): hold the last matched boxes for up to ~120 ms to avoid flicker, then draw nothing. Log the trade: a few frames of slightly stale boxes versus flashing.
- **Detector dropout** (no det for more than ~1.5 s while footage plays): expose `detector: 'silent'` for the tile's health. Don't fake boxes.
- Count dets that arrive **after** their frame was presented. That's evidence the DELAY is right. Report it in QA.

## 3. Drawing (`DetectionOverlay.tsx`)

- Draw on each rVFC callback (one draw per presented frame), not on a free-running timer.
- 2 px stroke (CSS px × dpr). `--det-cup`, `--det-hand`. An unknown `cls` gets a neutral token (add one if needed) and a log entry. Read the colours once with `getComputedStyle`.
- Labels: `cls conf%` (add the track id in desk view) on `--label-bg`, sized for 3 m in wall view.
- **Frame stamp:** clip all drawing to `y ≥ stripHeight` (in frame px, from RECON; ideally detected, not hardcoded, or expressed as a fraction of frame height and logged). Labels that would fall in the strip move inside the box.
- Shadow model boxes: hidden by default; a toggle (desk view) draws them in `--det-shadow`. Log it.

## Exit check

With one bay at full size, step through a pour: boxes hug the cup and hand on every frame and never lag visibly. Nothing draws over the stamp strip. The exact numbers check against the brief's frame-338 example.
