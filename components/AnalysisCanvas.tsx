"use client";

import { useEffect, useRef } from "react";
import type { MouseEvent, RefObject } from "react";
import type { DynamicsSample, Hold, LimbContact, Point2D, PoseFrame } from "@/lib/types";
import { LIMB_LANDMARK_INDEX, LIMBS, SKELETON_EDGES } from "@/lib/types";

interface AnalysisCanvasProps {
  videoRef: RefObject<HTMLVideoElement>;
  videoUrl: string;
  poseFrames: PoseFrame[];
  holds: Hold[];
  contacts: LimbContact[];
  dynamics: DynamicsSample[];
  comTrailSeconds?: number;
  onCanvasClick?: (point: Point2D) => void;
  onTimeUpdate?: (timeMs: number) => void;
  onLoadedMetadata?: () => void;
}

const HOLD_COLOR_BY_TYPE: Record<string, string> = {
  hand: "#38bdf8",
  foot: "#a3e635",
  start: "#22c55e",
  top: "#eab308",
  crux: "#f97316",
};

function findNearestFrame(frames: PoseFrame[], timeMs: number): PoseFrame | null {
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

function drawHolds(ctx: CanvasRenderingContext2D, holds: Hold[], width: number, height: number) {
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

function drawSkeleton(ctx: CanvasRenderingContext2D, frame: PoseFrame, width: number, height: number) {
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

function drawActiveContacts(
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

function drawComTrail(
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
  const endX = startX;
  const endY = startY - last.velocityY * vecScale * height;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(endX, endY);
  ctx.strokeStyle = "#facc15";
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function AnalysisCanvas({
  videoRef,
  videoUrl,
  poseFrames,
  holds,
  contacts,
  dynamics,
  comTrailSeconds = 1.5,
  onCanvasClick,
  onTimeUpdate,
  onLoadedMetadata,
}: AnalysisCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const draw = () => {
      const width = video.clientWidth;
      const height = video.clientHeight;
      if (width > 0 && height > 0 && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const timeMs = video.currentTime * 1000;
      onTimeUpdate?.(timeMs);

      drawHolds(ctx, holds, canvas.width, canvas.height);

      const frame = findNearestFrame(poseFrames, timeMs);
      if (frame) {
        drawSkeleton(ctx, frame, canvas.width, canvas.height);
        drawActiveContacts(ctx, frame, holds, contacts, timeMs, canvas.width, canvas.height);
      }

      drawComTrail(ctx, dynamics, timeMs, comTrailSeconds, canvas.width, canvas.height);

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [videoRef, poseFrames, holds, contacts, dynamics, comTrailSeconds, onTimeUpdate]);

  const handleClick = (e: MouseEvent<HTMLCanvasElement>) => {
    if (!onCanvasClick) return;
    const rect = e.currentTarget.getBoundingClientRect();
    onCanvasClick({
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    });
  };

  return (
    <div className="video-stage rounded-lg overflow-hidden bg-black">
      <video
        ref={videoRef}
        src={videoUrl}
        playsInline
        onLoadedMetadata={onLoadedMetadata}
        className="block w-full h-auto"
      />
      <canvas ref={canvasRef} onClick={handleClick} className="cursor-crosshair" />
    </div>
  );
}
