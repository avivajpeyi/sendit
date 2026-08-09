# Sendit — Climbing Video Pose & Crux Analysis

Upload a climbing attempt, pose-track the climber, mark the holds, and get an
automatic move-by-move breakdown plus crux (hardest-move) detection with
slow-motion replay — and download the whole annotated skeleton/hold overlay
as a video file. Everything runs client-side in the browser — no server, no
video upload to a backend.

Live at `https://<owner>.github.io/sendit/` once GitHub Pages is enabled (see
[Deploying](#deploying-to-github-pages) below).

## Stack

- **Next.js 15** (App Router) + **React 18** + **TypeScript**, strict mode
- **Tailwind CSS** for styling, **lucide-react** for icons
- **`@mediapipe/tasks-vision`** (Pose Landmarker) for pose estimation
- **`@techstark/opencv-js`** for hold contour/color-distance segmentation
- Rendering via plain HTML5 Canvas 2D (no Konva/Pixi — the overlay draw
  calls are simple enough that raw Canvas keeps the bundle smaller)

## Architecture

```
app/
  page.tsx                 Orchestrates the whole flow: upload -> analyze -> edit holds -> review
  layout.tsx, globals.css   App shell, dark theme, .video-stage sync-lock CSS

components/
  VideoUploader.tsx         Drag-and-drop / file-picker for .mp4/.mov/.webm
  AnalysisCanvas.tsx        <video> + <canvas> stacked via .video-stage; rAF draw loop renders
                             skeleton, hold markers, active contact lines, CoM trail + velocity vector
  HoldEditor.tsx            Toolbar: hold-type picker, manual add/delete modes, auto-detect trigger
  MoveTimeline.tsx          Chronological "Move N: Left Hand: Hold 2 -> Hold 5" list, click-to-seek
  CruxReplay.tsx            Ranked crux candidates; "Jump to crux" seeks + plays back at 0.25x
  ExportControls.tsx        "Download annotated video" — renders the full clip + overlay through
                             MediaRecorder and triggers a .webm/.mp4 download

hooks/
  usePoseDetection.ts       Wraps MediaPipe Pose Landmarker. `analyzeVideo()` walks the whole clip
                             at a fixed sample rate (default 12fps) producing a smoothed PoseFrame[];
                             `detectAt()` is available for one-off live detection if ever needed.

lib/
  types.ts                  Shared domain types (Landmark, Hold, LimbContact, Move, CruxCandidate, ...)
  smoothing.ts               LandmarkEmaSmoother (streaming EMA, visibility-gated) +
                             savitzkyGolaySmooth (zero-phase-lag batch smoothing for trajectories)
  holdDetection.ts          OpenCV.js color-distance segmentation for auto hold detection, manual
                             hold CRUD, and detectLimbHoldContacts() (limb-to-hold spatial collision)
  dynamics.ts                computeCenterOfMass() + computeDynamics(): CoM trajectory, vertical
                             velocity/acceleration, speed — SG-smoothed before differentiating
  cruxAnalysis.ts            analyzeCrux(): merges three heuristics (static tension, max
                             limb extension, dyno/orientation-change) into ranked CruxCandidate[]
  moves.ts                   buildMoveTimeline(): turns LimbContact[] into a chronological
                             "Move N: A -> B" narrative
  pipeline.ts                runAnalysisPipeline(): recomputes contacts/dynamics/moves/cruxes
                             whenever pose frames or holds change
  renderOverlay.ts            Shared draw functions (skeleton/holds/contacts/CoM trail) used by
                             both the live AnalysisCanvas and the video export path
  exportVideo.ts              exportAnnotatedVideo(): plays the clip once through an offscreen
                             canvas + MediaRecorder to produce a downloadable annotated video
```

### Data flow

```
upload video
     │
     ▼
usePoseDetection().analyzeVideo(video)   (MediaPipe Pose Landmarker, 12fps sample, EMA-smoothed)
     │
     ▼
PoseFrame[]  ──────────────────────────────┐
     │                                      │
     ▼                                      ▼
holds (manual clicks +            lib/dynamics.ts: computeDynamics()
OpenCV.js auto-detect)                     │
     │                                      ▼
     ▼                              DynamicsSample[] (CoM, v_y, a_y, speed)
lib/holdDetection.ts:                      │
detectLimbHoldContacts()                   │
     │                                      │
     ▼                                      │
LimbContact[] ──► lib/moves.ts:            │
                  buildMoveTimeline()       │
                        │                   │
                        ▼                   ▼
                    Move[]        lib/cruxAnalysis.ts: analyzeCrux(poseFrames, dynamics)
                        │                   │
                        └─────────┬─────────┘
                                  ▼
                          CruxCandidate[]
                                  │
                                  ▼
                    MoveTimeline / CruxReplay UI
```

`lib/pipeline.ts` re-runs this whole derived chain (everything after pose
detection) via `useMemo` whenever `poseFrames` or `holds` change, so editing
holds after the fact live-updates the move breakdown and crux list without
re-running pose detection.

## Key algorithms

**Center of mass.** MediaPipe gives joint-center landmarks, not segment
inertial data, so `computeCenterOfMass()` approximates whole-body CoM as a
weighted midpoint of shoulders (0.35), hips (0.45), and knees (0.20) — loosely
following Winter's (2009) observation that the pelvis/trunk dominates total
body mass. It's a practical approximation, not a certified biomechanical
model.

**Crux detection** (`lib/cruxAnalysis.ts`) runs three independent heuristics
over the pose + dynamics sequence and merges overlapping windows so
multi-signal moments outrank single-signal ones:
- *Static tension*: CoM speed stays below threshold for ≥700ms
- *Max extension*: frames in the top 10% of (limb span / torso length)
- *Dyno / orientation change*: vertical acceleration or torso-angle rate
  spikes above threshold

**Hold detection** (`lib/holdDetection.ts`) is semi-automatic: the user
clicks a patch of bare wall to sample its color, OpenCV.js segments
everything sufficiently different (color-distance threshold), cleans the
mask with morphological open/close, and returns one candidate hold per
contour in a plausible size range. It's a heuristic starting point — use the
manual add/delete/reclassify tools to fix it up.

> **Auto-detect is currently disabled in the UI** (`autoDetectDisabled` on
> `<HoldEditor>` in `app/page.tsx`). Loading `@techstark/opencv-js`'s ~10MB
> WASM module was observed to freeze the page hard on real mobile devices —
> not just slow, unresponsive to any input for an extended period — which is
> worse than not having the feature. The detection code itself
> (`detectHoldsAutomatic`, `loadOpenCv`) is intact and correct (it was
> separately fixed to capture video frames to a canvas, since `cv.imread()`
> doesn't accept `<video>` elements directly); re-enabling it safely needs
> the OpenCV load and Mat processing moved off the main thread into a Web
> Worker so it can't block the UI, which hasn't been done yet. Manual hold
> placement (click a hold-type chip, then click the video) fully covers hold
> marking in the meantime.

**Video export** (`lib/exportVideo.ts`) draws the source video frame plus the
same overlay used for live playback onto an offscreen canvas, captures that
canvas as a `MediaStream` via `canvas.captureStream()`, best-effort merges in
the source video's own audio track via `video.captureStream()`, and records
the whole thing with `MediaRecorder` while playing the clip through once at
1x speed. The result downloads as `.webm` (or `.mp4` where the browser's
`MediaRecorder` supports it) — this all happens in-browser, nothing is
uploaded anywhere.

## Running locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start   # production build (Node server)
npm run typecheck
```

## Deploying to GitHub Pages

`next.config.ts` builds a static export (`output: "export"`) so the app can
be hosted directly from GitHub Pages — no server, no runtime API routes.
`.github/workflows/deploy-pages.yml` builds and deploys on every push to
`main`, publishing to `https://<owner>.github.io/sendit/`.

One-time setup: in the repo's **Settings → Pages**, set "Source" to **GitHub
Actions**.

The build sets `NEXT_PUBLIC_BASE_PATH=/sendit` (the repo name) so routes and
assets resolve correctly under the Pages subpath. Building locally with
`npm run build` (no env var) uses no base path.

### Cross-origin isolation trade-off

MediaPipe's and OpenCV.js's WASM binaries can use `SharedArrayBuffer` for
threaded, faster inference, but that requires `Cross-Origin-Opener-Policy` /
`Cross-Origin-Embedder-Policy` response headers — which a static export on
GitHub Pages cannot serve (there's no server to set them). Both libraries
still work single-threaded without those headers, just somewhat slower on
long clips. If you move this to a host that can set custom headers (Vercel,
Netlify, a Node server), re-add a `headers()` block to `next.config.ts` (and
drop `output: "export"`) to get the faster path back.

## Known limitations / next steps

- Pose detection currently assumes a single climber (`numPoses: 1`).
- `analyzeVideo()` seeks frame-by-frame via `video.currentTime`, which is
  simple and reliable but not fast — a multi-minute clip at 12fps will take
  noticeably longer than its own runtime to analyze. A `requestVideoFrameCallback`-driven
  live pass during normal playback would be faster but loses the ability to
  sample past the currently-buffered range.
- Each sampled frame is downscaled (longest side capped at 640px by default,
  `maxDimension` in `AnalyzeVideoOptions`) before it's handed to MediaPipe —
  landmark output is normalized [0,1] so this doesn't affect coordinates,
  it just keeps per-frame inference cost independent of the source video's
  native resolution (phone footage is often 1080p+). Hold auto-detection
  downscales the same way before OpenCV processing. Sample rate is a
  separate knob (`fps`, default 12) — lower either further if analysis
  still feels slow on very long or very high-res clips.
- Hold auto-detection is a single global color-distance threshold; a
  textured/patterned wall or holds that are close in color to the wall will
  need more manual correction.
- No persistence: analysis state (holds, pose frames) lives only in React
  state and is lost on refresh. Exporting/importing an analysis session as
  JSON would be a natural next step.
