import type { DynamicsSample, Hold, LimbContact, PoseFrame } from "./types";
import { LIMB_LANDMARK_INDEX, LIMBS, SKELETON_EDGES } from "./types";

// Shared between the live AnalysisCanvas overlay and the annotated-video
// export path, so both draw exactly the same skeleton/holds/CoM visuals.

const HOLD_COLOR_BY_TYPE: Record<string, string> = {
  hand: "#38bdf8",
  foot: "#a3e635",
  start: "#22c55e",
  top: "#eab308",
  crux: "#f97316",
};

/** Binary search for the pose frame nearest a timestamp (frames are chronologically sorted). */
export function findNearestFrame(frames: PoseFrame[], timeMs: number): PoseFrame | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timestampMs < timeMs) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(frames[lo - 1].timestampMs - timeMs) < Math.abs(frames[lo].timestampMs - timeMs)) {
    return frames[lo - 1];
  }
  return frames[lo];
}

export function drawHoldsOverlay(
  ctx: CanvasRenderingContext2D,
  holds: Hold[],
  width: number,
  height: number,
) {
  for (const hold of holds) {
    const px = hold.x * width;
    const py = hold.y * height;
    const r = hold.radius * Math.max(width, height);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.strokeStyle = HOLD_COLOR_BY_TYPE[hold.type] ?? "#38bdf8";
    ctx.lineWidth = 2;
    ctx.stroke();
    if (hold.label) {
      ctx.fillStyle = "#e5e5e5";
      ctx.font = "12px sans-serif";
      ctx.fillText(hold.label, px + r + 4, py);
    }
  }
}

export function drawSkeletonOverlay(
  ctx: CanvasRenderingContext2D,
  frame: PoseFrame,
  width: number,
  height: number,
) {
  ctx.strokeStyle = "#f5f5f5";
  ctx.lineWidth = 3;
  for (const [a, b] of SKELETON_EDGES) {
    const la = frame.landmarks[a];
    const lb = frame.landmarks[b];
    if (!la || !lb || la.visibility < 0.3 || lb.visibility < 0.3) continue;
    ctx.beginPath();
    ctx.moveTo(la.x * width, la.y * height);
    ctx.lineTo(lb.x * width, lb.y * height);
    ctx.stroke();
  }
  for (const limb of LIMBS) {
    const lm = frame.landmarks[LIMB_LANDMARK_INDEX[limb]];
    if (!lm || lm.visibility < 0.3) continue;
    ctx.beginPath();
    ctx.arc(lm.x * width, lm.y * height, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#f97316";
    ctx.fill();
  }
}

export function drawActiveContactsOverlay(
  ctx: CanvasRenderingContext2D,
  frame: PoseFrame,
  holds: Hold[],
  contacts: LimbContact[],
  timeMs: number,
  width: number,
  height: number,
) {
  const holdById = new Map(holds.map((h) => [h.id, h]));
  for (const contact of contacts) {
    const end = contact.endMs ?? Number.POSITIVE_INFINITY;
    if (timeMs < contact.startMs || timeMs > end) continue;
    const hold = holdById.get(contact.holdId);
    const lm = frame.landmarks[LIMB_LANDMARK_INDEX[contact.limb]];
    if (!hold || !lm) continue;
    ctx.beginPath();
    ctx.moveTo(lm.x * width, lm.y * height);
    ctx.lineTo(hold.x * width, hold.y * height);
    ctx.strokeStyle = "rgba(249, 115, 22, 0.85)";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

export function drawComTrailOverlay(
  ctx: CanvasRenderingContext2D,
  dynamics: DynamicsSample[],
  timeMs: number,
  trailSeconds: number,
  width: number,
  height: number,
) {
  const trailStart = timeMs - trailSeconds * 1000;
  const points = dynamics.filter((d) => d.timestampMs >= trailStart && d.timestampMs <= timeMs);
  if (points.length < 2) return;

  ctx.beginPath();
  points.forEach((p, i) => {
    const px = p.com.x * width;
    const py = p.com.y * height;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
  ctx.lineWidth = 2;
  ctx.stroke();

  const last = points.at(-1);
  if (!last) return;

  ctx.beginPath();
  ctx.arc(last.com.x * width, last.com.y * height, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#38bdf8";
  ctx.fill();

  // Velocity vector, arbitrarily scaled for on-screen visibility (not to real units).
  const vecScale = 0.15;
  const startX = last.com.x * width;
  const startY = last.com.y * height;
  const endY = startY - last.velocityY * vecScale * height;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(startX, endY);
  ctx.strokeStyle = "#facc15";
  ctx.lineWidth = 2;
  ctx.stroke();
}

export interface OverlayData {
  poseFrames: PoseFrame[];
  holds: Hold[];
  contacts: LimbContact[];
  dynamics: DynamicsSample[];
}

/** Draws the full skeleton + holds + active contacts + CoM trail stack for one timestamp. */
export function drawFullOverlay(
  ctx: CanvasRenderingContext2D,
  data: OverlayData,
  timeMs: number,
  width: number,
  height: number,
  comTrailSeconds = 1.5,
) {
  drawHoldsOverlay(ctx, data.holds, width, height);

  const frame = findNearestFrame(data.poseFrames, timeMs);
  if (frame) {
    drawSkeletonOverlay(ctx, frame, width, height);
    drawActiveContactsOverlay(ctx, frame, data.holds, data.contacts, timeMs, width, height);
  }

  drawComTrailOverlay(ctx, data.dynamics, timeMs, comTrailSeconds, width, height);
}
