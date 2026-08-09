"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Pause, Play, Loader2 } from "lucide-react";
import { usePoseDetection } from "@/hooks/usePoseDetection";
import { VideoUploader } from "@/components/VideoUploader";
import { AnalysisCanvas } from "@/components/AnalysisCanvas";
import { HoldEditor, type HoldEditMode } from "@/components/HoldEditor";
import { MoveTimeline } from "@/components/MoveTimeline";
import { CruxReplay } from "@/components/CruxReplay";
import { ExportControls } from "@/components/ExportControls";
import {
  createManualHold,
  detectHoldsAutomatic,
  findHoldNear,
  loadOpenCv,
  removeHold,
} from "@/lib/holdDetection";
import { runAnalysisPipeline } from "@/lib/pipeline";
import type { Hold, HoldType, Point2D, PoseFrame } from "@/lib/types";

// cv.imread() (from OpenCV.js) only accepts an <img>, <canvas>, or
// OffscreenCanvas — an HTMLVideoElement throws. Auto-detect and color
// sampling both need a still frame, so capture the video to a canvas once
// here. Downscaling the copy also keeps OpenCV's Mat operations fast
// regardless of the source video's native resolution.
const AUTO_DETECT_MAX_DIMENSION = 640;

function captureVideoFrame(video: HTMLVideoElement, maxDimension?: number): HTMLCanvasElement {
  const nativeWidth = video.videoWidth;
  const nativeHeight = video.videoHeight;
  const scale = maxDimension ? Math.min(1, maxDimension / Math.max(nativeWidth, nativeHeight)) : 1;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(nativeWidth * scale));
  canvas.height = Math.max(1, Math.round(nativeHeight * scale));
  const ctx = canvas.getContext("2d");
  ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function sampleColorAt(
  canvas: HTMLCanvasElement,
  xNorm: number,
  yNorm: number,
): { r: number; g: number; b: number } {
  const ctx = canvas.getContext("2d");
  if (!ctx) return { r: 128, g: 128, b: 128 };
  const px = Math.max(0, Math.min(canvas.width - 1, Math.round(xNorm * canvas.width)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.round(yNorm * canvas.height)));
  const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
  return { r, g, b };
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}`;
}

export default function Home() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const lastTimeBucketRef = useRef(-1);

  const [poseFrames, setPoseFrames] = useState<PoseFrame[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);

  const [holds, setHolds] = useState<Hold[]>([]);
  const [editMode, setEditMode] = useState<HoldEditMode>(null);
  const [activeType, setActiveType] = useState<HoldType>("hand");
  const [isCalibratingBackground, setIsCalibratingBackground] = useState(false);
  const [isAutoDetecting, setIsAutoDetecting] = useState(false);
  const [autoDetectError, setAutoDetectError] = useState<string | null>(null);

  const [activeCruxIndex, setActiveCruxIndex] = useState<number | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const { isReady, error: poseError, analyzeVideo } = usePoseDetection();

  const analysis = useMemo(() => runAnalysisPipeline(poseFrames, holds), [poseFrames, holds]);

  const handleVideoSelected = useCallback((file: File) => {
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setVideoReady(false);
    setPoseFrames([]);
    setHolds([]);
    setAnalysisProgress(0);
    setDurationMs(0);
    setCurrentTimeMs(0);
  }, []);

  // OpenCV.js's WASM module is large and can take a while to load and
  // compile on first use. Kick that load off in the background once the
  // video itself has finished loading (result is cached) so it's more
  // likely to already be ready by the time the user clicks "Auto-detect".
  // Deliberately waits for videoReady rather than firing on videoUrl —
  // starting this large download/compile at the same time the video is
  // trying to load competed for bandwidth and main-thread time badly
  // enough on mobile to stall the video's own metadata load.
  useEffect(() => {
    if (!videoReady) return;
    loadOpenCv().catch(() => undefined);
  }, [videoReady]);

  const handleAnalyze = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !isReady) return;
    setIsAnalyzing(true);
    setAnalysisProgress(0);
    try {
      const frames = await analyzeVideo(video, {
        fps: 12,
        onProgress: setAnalysisProgress,
      });
      setPoseFrames(frames);
    } catch (err) {
      console.error(err);
    } finally {
      setIsAnalyzing(false);
    }
  }, [analyzeVideo, isReady]);

  const handleAutoDetect = useCallback(() => {
    setEditMode(null);
    setAutoDetectError(null);
    setIsCalibratingBackground(true);
  }, []);

  const handleCanvasClick = useCallback(
    async (point: Point2D) => {
      const video = videoRef.current;

      if (isCalibratingBackground) {
        setIsCalibratingBackground(false);
        if (!video) return;
        const frame = captureVideoFrame(video, AUTO_DETECT_MAX_DIMENSION);
        const color = sampleColorAt(frame, point.x, point.y);
        setIsAutoDetecting(true);
        setAutoDetectError(null);
        try {
          const cv = await withTimeout(
            loadOpenCv(),
            45000,
            "Loading the hold-detection engine timed out — try again, or place holds manually.",
          );
          const detected = detectHoldsAutomatic(cv, frame, { backgroundColor: color });
          if (detected.length === 0) {
            setAutoDetectError(
              "No candidate holds found there — try a different wall patch, or place holds manually.",
            );
          }
          setHolds((prev) => [...prev, ...detected]);
        } catch (err) {
          console.error("Auto hold detection failed", err);
          setAutoDetectError(
            err instanceof Error ? err.message : "Auto-detection failed — try again or place holds manually.",
          );
        } finally {
          setIsAutoDetecting(false);
        }
        return;
      }

      if (editMode === "add") {
        setHolds((prev) => [...prev, createManualHold(point.x, point.y, activeType)]);
        return;
      }

      if (editMode === "select") {
        const hit = findHoldNear(holds, point, 0.03);
        if (hit) setHolds((prev) => removeHold(prev, hit.id));
      }
    },
    [isCalibratingBackground, editMode, activeType, holds],
  );

  const handleRemoveHold = useCallback((id: string) => {
    setHolds((prev) => removeHold(prev, id));
  }, []);

  const handleSeek = useCallback((timeMs: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = 1;
    video.currentTime = timeMs / 1000;
    video.pause();
    setIsPlaying(false);
  }, []);

  const handleTimeUpdate = useCallback((timeMs: number) => {
    // Bucket to ~100ms so this doesn't trigger a re-render every animation frame.
    const bucket = Math.floor(timeMs / 100);
    if (bucket !== lastTimeBucketRef.current) {
      lastTimeBucketRef.current = bucket;
      setCurrentTimeMs(timeMs);
    }
  }, []);

  const handleScrub = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const timeMs = Number(e.target.value);
    video.currentTime = timeMs / 1000;
    setCurrentTimeMs(timeMs);
  }, []);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => undefined);
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  }, []);

  const activeMoveIndex = useMemo(() => {
    const move = analysis.moves.find((m) => currentTimeMs >= m.startMs && currentTimeMs <= m.endMs);
    return move?.index ?? null;
  }, [analysis.moves, currentTimeMs]);

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8">
      <header>
        <h1 className="text-2xl font-bold text-neutral-50">Sendit — Climbing Video Analysis</h1>
        <p className="text-sm text-neutral-400">
          Upload a climbing attempt, mark the holds, and get a pose-tracked move breakdown with
          automatic crux detection.
        </p>
      </header>

      {!videoUrl && <VideoUploader onVideoSelected={handleVideoSelected} />}

      {videoUrl && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="flex flex-col gap-3">
            <AnalysisCanvas
              videoRef={videoRef}
              videoUrl={videoUrl}
              poseFrames={poseFrames}
              holds={holds}
              contacts={analysis.contacts}
              dynamics={analysis.dynamics}
              onCanvasClick={handleCanvasClick}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={() => {
                setVideoReady(true);
                setDurationMs((videoRef.current?.duration ?? 0) * 1000);
              }}
            />

            <div className="flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 font-mono text-xs text-neutral-400">
                  {formatTime(currentTimeMs)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={durationMs || 0}
                  step={10}
                  value={Math.min(currentTimeMs, durationMs || 0)}
                  onChange={handleScrub}
                  disabled={isExporting || durationMs === 0}
                  className="h-1 w-full flex-1 cursor-pointer accent-orange-500 disabled:cursor-not-allowed"
                  aria-label="Seek video"
                />
                <span className="w-10 shrink-0 text-right font-mono text-xs text-neutral-400">
                  {formatTime(durationMs)}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={togglePlayback}
                  disabled={isExporting}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-800 text-neutral-100 hover:bg-neutral-700 disabled:opacity-50"
                  aria-label={isPlaying ? "Pause" : "Play"}
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>

                <div className="ml-auto flex items-center gap-2">
                {poseError && <span className="text-xs text-red-400">{poseError}</span>}
                {poseFrames.length > 0 && (
                  <ExportControls
                    videoRef={videoRef}
                    poseFrames={poseFrames}
                    holds={holds}
                    contacts={analysis.contacts}
                    dynamics={analysis.dynamics}
                    disabled={isAnalyzing}
                    onExportingChange={setIsExporting}
                  />
                )}
                <button
                  onClick={handleAnalyze}
                  disabled={!videoReady || !isReady || isAnalyzing || isExporting}
                  className="flex items-center gap-2 rounded-md bg-orange-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-500 disabled:opacity-50"
                >
                  {isAnalyzing && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isAnalyzing
                    ? `Analyzing… ${Math.round(analysisProgress * 100)}%`
                    : poseFrames.length > 0
                      ? "Re-analyze video"
                      : "Analyze video"}
                </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <HoldEditor
              holds={holds}
              mode={editMode}
              activeType={activeType}
              onModeChange={setEditMode}
              onTypeChange={setActiveType}
              onRemoveHold={handleRemoveHold}
              onAutoDetect={handleAutoDetect}
              isAutoDetecting={isAutoDetecting}
              isCalibratingBackground={isCalibratingBackground}
              autoDetectError={autoDetectError}
            />

            <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
              <h3 className="mb-3 font-semibold text-neutral-100">Move breakdown</h3>
              <MoveTimeline
                moves={analysis.moves}
                onSeek={handleSeek}
                activeMoveIndex={activeMoveIndex}
                disabled={isExporting}
              />
            </div>

            <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
              <h3 className="mb-3 font-semibold text-neutral-100">Crux replay</h3>
              <CruxReplay
                cruxes={analysis.cruxes}
                videoRef={videoRef}
                activeCruxIndex={activeCruxIndex}
                onActiveCruxChange={setActiveCruxIndex}
                disabled={isExporting}
              />
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
