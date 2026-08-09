# Sendit — Climbing Video Pose & Crux Analysis

Upload a climbing attempt, pose-track the climber, mark the holds, and get an
automatic move-by-move breakdown plus crux (hardest-move) detection with
slow-motion replay. Everything runs client-side in the browser — no server,
no video upload to a backend.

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

## Running locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start   # production build
npm run typecheck
```

### Cross-origin isolation

`next.config.ts` sets `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy`
headers because MediaPipe's and OpenCV.js's WASM binaries want
`SharedArrayBuffer` for full performance; without these headers they still
run, just slower.

## Known limitations / next steps

- Pose detection currently assumes a single climber (`numPoses: 1`).
- `analyzeVideo()` seeks frame-by-frame via `video.currentTime`, which is
  simple and reliable but not fast — a multi-minute clip at 12fps will take
  noticeably longer than its own runtime to analyze. A `requestVideoFrameCallback`-driven
  live pass during normal playback would be faster but loses the ability to
  sample past the currently-buffered range.
- Hold auto-detection is a single global color-distance threshold; a
  textured/patterned wall or holds that are close in color to the wall will
  need more manual correction.
- No persistence: analysis state (holds, pose frames) lives only in React
  state and is lost on refresh. Exporting/importing an analysis session as
  JSON would be a natural next step.
