import type { DynamicsSample, Point2D, PoseFrame } from "./types";
import { POSE_LANDMARKS } from "./types";
import { savitzkyGolaySmooth } from "./smoothing";

interface WeightedPoint {
  point: Point2D;
  weight: number;
}

const COM_MIN_VISIBILITY = 0.3;

function midpoint(a: Point2D, b: Point2D): Point2D {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Approximates whole-body center of mass from available pose landmarks by
 * weighting shoulder/hip/knee midpoints, loosely following Winter's (2009)
 * segment mass distribution where the pelvis/trunk dominates. This is a
 * practical approximation, not a certified biomechanical model — we only
 * have joint-center landmarks, not full segment inertial data.
 */
export function computeCenterOfMass(frame: PoseFrame): Point2D | null {
  const lm = frame.landmarks;
  const ls = lm[POSE_LANDMARKS.LEFT_SHOULDER];
  const rs = lm[POSE_LANDMARKS.RIGHT_SHOULDER];
  const lh = lm[POSE_LANDMARKS.LEFT_HIP];
  const rh = lm[POSE_LANDMARKS.RIGHT_HIP];
  const lk = lm[POSE_LANDMARKS.LEFT_KNEE];
  const rk = lm[POSE_LANDMARKS.RIGHT_KNEE];

  const candidates: WeightedPoint[] = [];
  if (ls && rs && ls.visibility >= COM_MIN_VISIBILITY && rs.visibility >= COM_MIN_VISIBILITY) {
    candidates.push({ point: midpoint(ls, rs), weight: 0.35 });
  }
  if (lh && rh && lh.visibility >= COM_MIN_VISIBILITY && rh.visibility >= COM_MIN_VISIBILITY) {
    candidates.push({ point: midpoint(lh, rh), weight: 0.45 });
  }
  if (lk && rk && lk.visibility >= COM_MIN_VISIBILITY && rk.visibility >= COM_MIN_VISIBILITY) {
    candidates.push({ point: midpoint(lk, rk), weight: 0.2 });
  }
  if (candidates.length === 0) return null;

  const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);
  let x = 0;
  let y = 0;
  for (const c of candidates) {
    x += (c.point.x * c.weight) / totalWeight;
    y += (c.point.y * c.weight) / totalWeight;
  }
  return { x, y };
}

export interface DynamicsOptions {
  /** Savitzky-Golay window (odd, >=5) applied to the CoM trajectory before differentiating. */
  smoothingWindow?: number;
}

function pickOddWindow(desired: number, dataLength: number): number {
  const window = Math.min(desired, dataLength);
  return window % 2 === 0 ? window - 1 : window;
}

/**
 * Computes the CoM trajectory plus vertical velocity/acceleration and speed
 * for a whole pose sequence. The trajectory is Savitzky-Golay smoothed
 * before differentiating — finite differences on raw per-frame CoM would
 * amplify ordinary pose jitter into large spurious velocity spikes, which
 * would otherwise wreck the crux detector's static-tension and dyno checks.
 */
export function computeDynamics(
  poseFrames: PoseFrame[],
  options: DynamicsOptions = {},
): DynamicsSample[] {
  const { smoothingWindow = 7 } = options;

  const withCom = poseFrames
    .map((frame) => ({ frame, com: computeCenterOfMass(frame) }))
    .filter((f): f is { frame: PoseFrame; com: Point2D } => f.com !== null);

  if (withCom.length < 2) return [];

  const xs = withCom.map((f) => f.com.x);
  const ys = withCom.map((f) => f.com.y);
  const window = pickOddWindow(smoothingWindow, withCom.length);
  const smoothedX = window >= 5 ? savitzkyGolaySmooth(xs, window, 2) : xs;
  const smoothedY = window >= 5 ? savitzkyGolaySmooth(ys, window, 2) : ys;

  const samples: DynamicsSample[] = [];
  for (let i = 0; i < withCom.length; i++) {
    const tSec = withCom[i].frame.timestampMs / 1000;
    const com = { x: smoothedX[i], y: smoothedY[i] };

    let velocityX = 0;
    let velocityY = 0;
    if (i > 0) {
      const dt = tSec - withCom[i - 1].frame.timestampMs / 1000;
      if (dt > 0) {
        // Negate dy: image y grows downward, but "positive velocity" should mean climbing up.
        velocityY = -(smoothedY[i] - smoothedY[i - 1]) / dt;
        velocityX = (smoothedX[i] - smoothedX[i - 1]) / dt;
      }
    }

    let accelerationY = 0;
    if (i > 0) {
      const dt = tSec - withCom[i - 1].frame.timestampMs / 1000;
      if (dt > 0) accelerationY = (velocityY - samples[i - 1].velocityY) / dt;
    }

    samples.push({
      timestampMs: withCom[i].frame.timestampMs,
      com,
      velocityY,
      accelerationY,
      speed: Math.hypot(velocityX, velocityY),
    });
  }

  return samples;
}
