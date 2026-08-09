"use client";

import { useEffect, useRef } from "react";
import type { MouseEvent, RefObject } from "react";
import type { DynamicsSample, Hold, LimbContact, Point2D, PoseFrame } from "@/lib/types";
import { drawFullOverlay } from "@/lib/renderOverlay";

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

      drawFullOverlay(
        ctx,
        { poseFrames, holds, contacts, dynamics },
        timeMs,
        canvas.width,
        canvas.height,
        comTrailSeconds,
      );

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
