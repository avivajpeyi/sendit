import type { Hold, HoldType, Limb, LimbContact, Point2D, PoseFrame } from "./types";
import { LIMB_LANDMARK_INDEX, LIMBS } from "./types";

// OpenCV.js has no first-party TypeScript types, so the loaded module and
// every cv.Mat it produces are typed `any` throughout this file. Mats are
// manually `.delete()`d after use since WASM memory isn't GC'd by the JS engine.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cv = any;

let cvPromise: Promise<Cv> | null = null;

/** Lazily loads and initializes the OpenCV.js WASM runtime (idempotent). */
export async function loadOpenCv(): Promise<Cv> {
  if (!cvPromise) {
    cvPromise = import("@techstark/opencv-js").then(
      (mod) =>
        new Promise<Cv>((resolve) => {
          const cv = (mod as { default?: Cv }).default ?? mod;
          if (cv.Mat) {
            resolve(cv);
            return;
          }
          cv.onRuntimeInitialized = () => resolve(cv);
        }),
    );
  }
  return cvPromise;
}

export interface AutoDetectOptions {
  /** RGB sample of the wall/background (e.g. from a user click); pixels far from this are candidate holds. */
  backgroundColor?: { r: number; g: number; b: number };
  /** Euclidean RGB distance (0-441) a pixel must exceed to count as "not wall". */
  colorDistanceThreshold?: number;
  minAreaFraction?: number;
  maxAreaFraction?: number;
  maxHolds?: number;
}

const DEFAULT_OPTIONS: Required<AutoDetectOptions> = {
  backgroundColor: { r: 128, g: 128, b: 128 },
  colorDistanceThreshold: 60,
  minAreaFraction: 0.0008,
  maxAreaFraction: 0.05,
  maxHolds: 60,
};

/**
 * Semi-automatic hold detection: given a background color sample (the user
 * clicks a patch of bare wall), segments everything sufficiently different
 * in color, cleans the mask with morphological open/close, and returns one
 * candidate hold per contour in a plausible size range. This is a heuristic
 * meant to be corrected with manual add/remove/reclassify, not a final answer.
 */
export function detectHoldsAutomatic(
  cv: Cv,
  // OpenCV.js's imread() only supports HTMLImageElement, HTMLCanvasElement,
  // and OffscreenCanvas — passing an HTMLVideoElement throws. Callers must
  // draw the current video frame to a canvas first (see captureVideoFrame
  // in app/page.tsx) and pass that canvas here.
  source: HTMLCanvasElement | HTMLImageElement | OffscreenCanvas,
  options: AutoDetectOptions = {},
): Hold[] {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const src = cv.imread(source);
  const width = src.cols;
  const height = src.rows;

  const rgb = new cv.Mat();
  cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);

  const bg = new cv.Mat(
    rgb.rows,
    rgb.cols,
    rgb.type(),
    new cv.Scalar(opts.backgroundColor.r, opts.backgroundColor.g, opts.backgroundColor.b, 0),
  );
  const diff = new cv.Mat();
  cv.absdiff(rgb, bg, diff);

  const channels = new cv.MatVector();
  cv.split(diff, channels);
  const sumSq = cv.Mat.zeros(rgb.rows, rgb.cols, cv.CV_32F);
  for (let c = 0; c < 3; c++) {
    const ch32 = new cv.Mat();
    const sq = new cv.Mat();
    channels.get(c).convertTo(ch32, cv.CV_32F);
    cv.multiply(ch32, ch32, sq);
    cv.add(sumSq, sq, sumSq);
    ch32.delete();
    sq.delete();
  }
  const dist = new cv.Mat();
  cv.sqrt(sumSq, dist);

  const mask8 = new cv.Mat();
  dist.convertTo(mask8, cv.CV_8U);
  cv.threshold(mask8, mask8, opts.colorDistanceThreshold, 255, cv.THRESH_BINARY);

  const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5));
  cv.morphologyEx(mask8, mask8, cv.MORPH_OPEN, kernel);
  cv.morphologyEx(mask8, mask8, cv.MORPH_CLOSE, kernel);

  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(mask8, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

  const imageArea = width * height;
  const holds: Hold[] = [];
  for (let i = 0; i < contours.size(); i++) {
    const contour = contours.get(i);
    const areaFraction = cv.contourArea(contour) / imageArea;
    if (areaFraction >= opts.minAreaFraction && areaFraction <= opts.maxAreaFraction) {
      const circle = cv.minEnclosingCircle(contour);
      holds.push({
        id: `auto-${i}-${Math.round(circle.center.x)}-${Math.round(circle.center.y)}`,
        x: circle.center.x / width,
        y: circle.center.y / height,
        radius: circle.radius / Math.max(width, height),
        type: "hand",
        source: "auto",
      });
    }
    contour.delete();
  }

  [src, rgb, bg, diff, sumSq, dist, mask8, hierarchy, kernel].forEach((m) => m.delete());
  channels.delete();
  contours.delete();

  return holds.sort((a, b) => b.radius - a.radius).slice(0, opts.maxHolds);
}

let manualIdCounter = 0;

export function createManualHold(
  x: number,
  y: number,
  type: HoldType = "hand",
  radius = 0.02,
): Hold {
  manualIdCounter += 1;
  return { id: `manual-${Date.now()}-${manualIdCounter}`, x, y, radius, type, source: "manual" };
}

export function updateHold(holds: Hold[], id: string, patch: Partial<Omit<Hold, "id">>): Hold[] {
  return holds.map((h) => (h.id === id ? { ...h, ...patch } : h));
}

export function removeHold(holds: Hold[], id: string): Hold[] {
  return holds.filter((h) => h.id !== id);
}

function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function closestHoldWithinRadius(point: Point2D, holds: Hold[], margin: number): Hold | null {
  let best: Hold | null = null;
  let bestDist = Infinity;
  for (const hold of holds) {
    const d = distance(point, hold);
    if (d <= hold.radius + margin && d < bestDist) {
      best = hold;
      bestDist = d;
    }
  }
  return best;
}

/** Hit-tests a canvas click against holds, for manual add/edit interactions. */
export function findHoldNear(holds: Hold[], point: Point2D, clickMargin = 0.02): Hold | null {
  return closestHoldWithinRadius(point, holds, clickMargin);
}

export interface ContactDetectionOptions {
  /** Extra margin added to a hold's radius when testing limb contact, normalized units. */
  contactMargin?: number;
  minVisibility?: number;
}

/**
 * Walks the full pose trajectory and, per limb, tracks which hold (if any)
 * is within contact range frame-to-frame. Emits one LimbContact per
 * contiguous span a limb spends anchored to a given hold — the raw material
 * for both the move timeline and per-hold contact-duration stats.
 */
export function detectLimbHoldContacts(
  poseFrames: PoseFrame[],
  holds: Hold[],
  options: ContactDetectionOptions = {},
): LimbContact[] {
  const { contactMargin = 0.015, minVisibility = 0.4 } = options;
  const contacts: LimbContact[] = [];
  const active: Partial<Record<Limb, LimbContact>> = {};

  const closeContact = (limb: Limb, endMs: number) => {
    const c = active[limb];
    if (!c) return;
    c.endMs = endMs;
    contacts.push(c);
    delete active[limb];
  };

  for (const frame of poseFrames) {
    for (const limb of LIMBS) {
      const idx = LIMB_LANDMARK_INDEX[limb];
      const lm = frame.landmarks[idx];
      const current = active[limb];

      if (!lm || lm.visibility < minVisibility) {
        closeContact(limb, frame.timestampMs);
        continue;
      }

      const hold = closestHoldWithinRadius(lm, holds, contactMargin);
      if (!hold) {
        closeContact(limb, frame.timestampMs);
        continue;
      }
      if (current && current.holdId === hold.id) continue;

      closeContact(limb, frame.timestampMs);
      active[limb] = { limb, holdId: hold.id, startMs: frame.timestampMs, endMs: null };
    }
  }

  const lastMs = poseFrames.at(-1)?.timestampMs ?? 0;
  for (const limb of LIMBS) closeContact(limb, lastMs);

  return contacts.sort((a, b) => a.startMs - b.startMs);
}

/** Total time (ms) each hold spent occupied by any limb — useful for flagging cruxy static holds. */
export function getHoldContactDurations(contacts: LimbContact[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const c of contacts) {
    const duration = (c.endMs ?? c.startMs) - c.startMs;
    totals.set(c.holdId, (totals.get(c.holdId) ?? 0) + duration);
  }
  return totals;
}
