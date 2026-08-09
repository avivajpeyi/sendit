import type { CruxCandidate, CruxReason, DynamicsSample, PoseFrame } from "./types";
import { POSE_LANDMARKS } from "./types";

export interface CruxAnalysisOptions {
  /** CoM speed (normalized units/s) below which the climber is considered static. */
  staticVelocityThreshold?: number;
  /** Minimum duration of a static span to count as tension, not just a pause between frames. */
  staticMinDurationMs?: number;
  /** Top fraction of limb-span frames (by span/torso-length ratio) flagged as max extension. */
  extensionPercentile?: number;
  /** |vertical acceleration| (normalized units/s^2) above which a frame is flagged as a dyno. */
  dynoAccelerationThreshold?: number;
  /** Torso-angle change rate (deg/s) above which a frame is flagged as a rapid orientation change. */
  orientationChangeThresholdDeg?: number;
  /** Candidates whose gap is within this many ms get merged into one crux window. */
  mergeGapMs?: number;
}

const DEFAULT_OPTIONS: Required<CruxAnalysisOptions> = {
  staticVelocityThreshold: 0.04,
  staticMinDurationMs: 700,
  extensionPercentile: 0.9,
  dynoAccelerationThreshold: 1.2,
  orientationChangeThresholdDeg: 45,
  mergeGapMs: 400,
};

function torsoAngleDeg(frame: PoseFrame): number | null {
  const ls = frame.landmarks[POSE_LANDMARKS.LEFT_SHOULDER];
  const rs = frame.landmarks[POSE_LANDMARKS.RIGHT_SHOULDER];
  const lh = frame.landmarks[POSE_LANDMARKS.LEFT_HIP];
  const rh = frame.landmarks[POSE_LANDMARKS.RIGHT_HIP];
  if (!ls || !rs || !lh || !rh) return null;
  const shoulderMid = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
  const hipMid = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
  // 0deg = upright torso, positive = leaning right, negative = leaning left.
  return (Math.atan2(shoulderMid.x - hipMid.x, hipMid.y - shoulderMid.y) * 180) / Math.PI;
}

/** Max pairwise distance among visible extremities, normalized by torso length so it's scale-invariant. */
function limbSpan(frame: PoseFrame): number | null {
  const lm = frame.landmarks;
  const ls = lm[POSE_LANDMARKS.LEFT_SHOULDER];
  const rs = lm[POSE_LANDMARKS.RIGHT_SHOULDER];
  const lh = lm[POSE_LANDMARKS.LEFT_HIP];
  const rh = lm[POSE_LANDMARKS.RIGHT_HIP];
  if (!ls || !rs || !lh || !rh) return null;

  const torsoSize =
    Math.hypot(ls.x - lh.x, ls.y - lh.y) + Math.hypot(rs.x - rh.x, rs.y - rh.y) || 1;

  const extremities = [
    lm[POSE_LANDMARKS.LEFT_WRIST],
    lm[POSE_LANDMARKS.RIGHT_WRIST],
    lm[POSE_LANDMARKS.LEFT_ANKLE],
    lm[POSE_LANDMARKS.RIGHT_ANKLE],
  ].filter((p): p is NonNullable<typeof p> => !!p && p.visibility > 0.3);
  if (extremities.length < 2) return null;

  let maxDist = 0;
  for (let i = 0; i < extremities.length; i++) {
    for (let j = i + 1; j < extremities.length; j++) {
      maxDist = Math.max(
        maxDist,
        Math.hypot(extremities[i].x - extremities[j].x, extremities[i].y - extremities[j].y),
      );
    }
  }
  return maxDist / torsoSize;
}

function detectStaticTension(
  dynamics: DynamicsSample[],
  opts: Required<CruxAnalysisOptions>,
): CruxCandidate[] {
  const candidates: CruxCandidate[] = [];
  let spanStart: number | null = null;

  const flush = (endMs: number) => {
    if (spanStart === null) return;
    const duration = endMs - spanStart;
    if (duration >= opts.staticMinDurationMs) {
      candidates.push({
        startMs: spanStart,
        endMs,
        reasons: ["static-tension"],
        score: duration / 1000,
        description: `Held near-static for ${(duration / 1000).toFixed(1)}s — likely a tension/lock-off move.`,
      });
    }
    spanStart = null;
  };

  for (const sample of dynamics) {
    if (Math.abs(sample.speed) < opts.staticVelocityThreshold) {
      if (spanStart === null) spanStart = sample.timestampMs;
    } else {
      flush(sample.timestampMs);
    }
  }
  flush(dynamics.at(-1)?.timestampMs ?? 0);

  return candidates;
}

function detectMaxExtension(
  poseFrames: PoseFrame[],
  opts: Required<CruxAnalysisOptions>,
): CruxCandidate[] {
  const spans = poseFrames
    .map((f) => ({ t: f.timestampMs, span: limbSpan(f) }))
    .filter((s): s is { t: number; span: number } => s.span !== null);
  if (spans.length === 0) return [];

  const sortedBySpan = [...spans].sort((a, b) => a.span - b.span);
  const cutoffIdx = Math.min(
    sortedBySpan.length - 1,
    Math.floor(sortedBySpan.length * opts.extensionPercentile),
  );
  const threshold = sortedBySpan[cutoffIdx].span;

  const candidates: CruxCandidate[] = [];
  let i = 0;
  while (i < spans.length) {
    if (spans[i].span < threshold) {
      i++;
      continue;
    }
    const startIdx = i;
    while (i < spans.length && spans[i].span >= threshold) i++;
    const endIdx = i - 1;
    const peak = Math.max(...spans.slice(startIdx, endIdx + 1).map((s) => s.span));
    candidates.push({
      startMs: spans[startIdx].t,
      endMs: spans[endIdx].t,
      reasons: ["max-extension"],
      score: peak,
      description: `Maximum reach/span (${peak.toFixed(2)}x torso length) — likely a big move between holds.`,
    });
  }
  return candidates;
}

function detectDynoAndOrientationChange(
  poseFrames: PoseFrame[],
  dynamics: DynamicsSample[],
  opts: Required<CruxAnalysisOptions>,
): CruxCandidate[] {
  const candidates: CruxCandidate[] = [];
  const angleByMs = new Map(poseFrames.map((f) => [f.timestampMs, torsoAngleDeg(f)] as const));

  for (let i = 1; i < dynamics.length; i++) {
    const prev = dynamics[i - 1];
    const curr = dynamics[i];
    const dt = (curr.timestampMs - prev.timestampMs) / 1000;
    if (dt <= 0) continue;

    if (Math.abs(curr.accelerationY) >= opts.dynoAccelerationThreshold) {
      candidates.push({
        startMs: prev.timestampMs,
        endMs: curr.timestampMs,
        reasons: ["dyno"],
        score: Math.abs(curr.accelerationY),
        description: `Sudden vertical acceleration (${curr.accelerationY.toFixed(2)} units/s²) — likely a dynamic move (dyno).`,
      });
    }

    const prevAngle = angleByMs.get(prev.timestampMs);
    const currAngle = angleByMs.get(curr.timestampMs);
    if (prevAngle != null && currAngle != null) {
      const angularVelocity = Math.abs(currAngle - prevAngle) / dt;
      if (angularVelocity >= opts.orientationChangeThresholdDeg) {
        candidates.push({
          startMs: prev.timestampMs,
          endMs: curr.timestampMs,
          reasons: ["orientation-change"],
          score: angularVelocity,
          description: `Rapid body-orientation change (${angularVelocity.toFixed(0)} deg/s) — likely a flag or barn-door moment.`,
        });
      }
    }
  }
  return candidates;
}

function mergeCandidates(candidates: CruxCandidate[], mergeGapMs: number): CruxCandidate[] {
  if (candidates.length === 0) return [];
  const sorted = [...candidates].sort((a, b) => a.startMs - b.startMs);
  const merged: CruxCandidate[] = [{ ...sorted[0], reasons: [...sorted[0].reasons] }];

  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.startMs - last.endMs > mergeGapMs) {
      merged.push({ ...curr, reasons: [...curr.reasons] });
      continue;
    }
    last.endMs = Math.max(last.endMs, curr.endMs);
    // Overlapping signals reinforce each other: take the stronger score plus
    // a partial credit from the weaker one, rather than just the max.
    const hi = Math.max(last.score, curr.score);
    const lo = Math.min(last.score, curr.score);
    last.score = hi + lo * 0.25;
    for (const reason of curr.reasons) {
      if (!last.reasons.includes(reason)) last.reasons.push(reason);
    }
    last.description =
      last.reasons.length > 1
        ? `Multiple crux signals overlap here (${last.reasons.join(", ")}) — high-confidence crux moment.`
        : last.description;
  }
  return merged;
}

/**
 * Runs all three crux heuristics (static tension, max extension, dyno /
 * orientation change) over a pose + dynamics sequence, merges overlapping
 * candidates so multi-signal moments outrank single-signal ones, and returns
 * candidates sorted strongest-first.
 */
export function analyzeCrux(
  poseFrames: PoseFrame[],
  dynamics: DynamicsSample[],
  options: CruxAnalysisOptions = {},
): CruxCandidate[] {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  const all = [
    ...detectStaticTension(dynamics, opts),
    ...detectMaxExtension(poseFrames, opts),
    ...detectDynoAndOrientationChange(poseFrames, dynamics, opts),
  ];

  return mergeCandidates(all, opts.mergeGapMs).sort((a, b) => b.score - a.score);
}

export type { CruxReason };
