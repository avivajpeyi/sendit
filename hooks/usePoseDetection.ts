"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  FilesetResolver,
  PoseLandmarker,
  type PoseLandmarkerResult,
} from "@mediapipe/tasks-vision";
import { LandmarkEmaSmoother } from "@/lib/smoothing";
import type { Landmark, PoseFrame } from "@/lib/types";

const WASM_BASE =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.17/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

export interface UsePoseDetectionOptions {
  smoothingAlpha?: number;
  minVisibility?: number;
  numPoses?: number;
}

export interface AnalyzeVideoOptions {
  fps?: number;
  /** Downscale each sampled frame so its longest side is at most this many px before running inference. */
  maxDimension?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface UsePoseDetectionResult {
  isReady: boolean;
  error: string | null;
  currentFrame: PoseFrame | null;
  /** Live single-frame detection, e.g. while scrubbing the timeline. */
  detectAt: (video: HTMLVideoElement, timestampMs: number) => PoseFrame | null;
  /** Steps through the whole clip at a fixed sample rate and returns every pose frame. */
  analyzeVideo: (video: HTMLVideoElement, opts?: AnalyzeVideoOptions) => Promise<PoseFrame[]>;
}

async function createLandmarker(numPoses: number): Promise<PoseLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  try {
    return await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
      runningMode: "VIDEO",
      numPoses,
    });
  } catch {
    // GPU delegate is unsupported on some browsers/drivers; CPU is slower
    // but works everywhere WASM does.
    return PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
      runningMode: "VIDEO",
      numPoses,
    });
  }
}

function toPoseFrame(result: PoseLandmarkerResult, timestampMs: number): PoseFrame | null {
  const landmarks = result.landmarks[0];
  if (!landmarks) return null;
  const mapped: Landmark[] = landmarks.map((lm) => ({
    x: lm.x,
    y: lm.y,
    z: lm.z,
    visibility: lm.visibility ?? 1,
  }));
  return { timestampMs, landmarks: mapped };
}

function seekTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(timeSec, video.duration - 1 / 60));
    if (Math.abs(video.currentTime - clamped) < 1e-3) {
      resolve();
      return;
    }
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    video.addEventListener("seeked", onSeeked);
    video.currentTime = clamped;
  });
}

/**
 * Wraps MediaPipe's Pose Landmarker for a climbing-analysis workflow: live
 * single-frame detection for interactive scrubbing, plus a batch
 * `analyzeVideo` pass that walks the whole clip at a fixed sample rate so
 * downstream dynamics/crux analysis has a complete, evenly-spaced pose
 * trajectory to work with. All landmark output is smoothed with an EMA
 * filter to remove per-frame jitter before it reaches callers.
 */
export function usePoseDetection(
  options: UsePoseDetectionOptions = {},
): UsePoseDetectionResult {
  const { smoothingAlpha = 0.35, minVisibility = 0.3, numPoses = 1 } = options;

  const landmarkerRef = useRef<PoseLandmarker | null>(null);
  const smootherRef = useRef(new LandmarkEmaSmoother(smoothingAlpha, minVisibility));
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentFrame, setCurrentFrame] = useState<PoseFrame | null>(null);

  useEffect(() => {
    let cancelled = false;
    let landmarker: PoseLandmarker | null = null;

    createLandmarker(numPoses)
      .then((created) => {
        if (cancelled) {
          created.close();
          return;
        }
        landmarker = created;
        landmarkerRef.current = created;
        setIsReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load pose model");
        }
      });

    return () => {
      cancelled = true;
      landmarker?.close();
      landmarkerRef.current = null;
    };
  }, [numPoses]);

  const detectAt = useCallback(
    (video: HTMLVideoElement, timestampMs: number): PoseFrame | null => {
      const landmarker = landmarkerRef.current;
      if (!landmarker) return null;
      const result = landmarker.detectForVideo(video, timestampMs);
      const raw = toPoseFrame(result, timestampMs);
      if (!raw) return null;
      const smoothed = smootherRef.current.smooth(raw);
      setCurrentFrame(smoothed);
      return smoothed;
    },
    [],
  );

  const analyzeVideo = useCallback(
    async (video: HTMLVideoElement, opts: AnalyzeVideoOptions = {}): Promise<PoseFrame[]> => {
      const landmarker = landmarkerRef.current;
      if (!landmarker) throw new Error("Pose model not ready yet");

      const { fps = 12, maxDimension = 640, onProgress, signal } = opts;
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error("Video has no readable duration");
      }

      // Downscale each sampled frame before inference. Landmark output is
      // normalized [0,1], so this doesn't change coordinate semantics — it
      // just cuts the per-frame image-processing cost, which matters a lot
      // on phone footage shot at 1080p+ sampled over a whole clip.
      const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
      const scratchCanvas = document.createElement("canvas");
      scratchCanvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      scratchCanvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const scratchCtx = scratchCanvas.getContext("2d");
      if (!scratchCtx) throw new Error("Canvas 2D context unavailable");

      const stepMs = 1000 / fps;
      const totalMs = duration * 1000;
      const frames: PoseFrame[] = [];
      // Batch analysis needs its own smoother state, independent of the
      // live-scrub smoother, since it runs over the whole clip from t=0.
      const batchSmoother = new LandmarkEmaSmoother(smoothingAlpha, minVisibility);
      const wasPaused = video.paused;
      video.pause();

      try {
        for (let t = 0; t <= totalMs; t += stepMs) {
          if (signal?.aborted) break;
          await seekTo(video, t / 1000);
          scratchCtx.drawImage(video, 0, 0, scratchCanvas.width, scratchCanvas.height);
          const timestampMs = Math.round(t);
          const result = landmarker.detectForVideo(scratchCanvas, timestampMs);
          const raw = toPoseFrame(result, timestampMs);
          if (raw) frames.push(batchSmoother.smooth(raw));
          onProgress?.(Math.min(1, t / totalMs));
        }
      } finally {
        if (!wasPaused) {
          await video.play().catch(() => undefined);
        }
      }

      onProgress?.(1);
      return frames;
    },
    [minVisibility, smoothingAlpha],
  );

  return { isReady, error, currentFrame, detectAt, analyzeVideo };
}
