// captureStream() on media elements is implemented by every major browser
// but isn't part of the standard DOM typings TypeScript ships, so it's
// declared here rather than assumed absent.
declare global {
  interface HTMLVideoElement {
    captureStream?(): MediaStream;
  }
}

export interface ExportVideoOptions {
  fps?: number;
  mimeType?: string;
  onProgress?: (fraction: number) => void;
}

export type FrameRenderer = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeMs: number,
) => void;

const MIME_TYPE_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return MIME_TYPE_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
}

export function extensionForMimeType(mimeType: string | undefined): string {
  if (mimeType?.startsWith("video/mp4")) return "mp4";
  return "webm";
}

function seekToStart(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if (video.currentTime < 0.01) {
      resolve();
      return;
    }
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    video.addEventListener("seeked", onSeeked);
    video.currentTime = 0;
  });
}

/**
 * Renders the whole clip through `renderFrame` (video pixels + overlay) onto
 * an offscreen canvas while playing it back at normal speed, capturing the
 * canvas (plus the source video's audio track, best-effort) via
 * MediaRecorder, and resolves with the finished recording as a Blob. Restores
 * the video element's playback state afterward.
 */
export async function exportAnnotatedVideo(
  video: HTMLVideoElement,
  renderFrame: FrameRenderer,
  options: ExportVideoOptions = {},
): Promise<{ blob: Blob; mimeType: string }> {
  const { fps = 30, onProgress } = options;

  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error("Video has no readable dimensions yet");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const canvasStream = canvas.captureStream(fps);

  if (typeof video.captureStream === "function") {
    try {
      const audioTracks = video.captureStream().getAudioTracks();
      for (const track of audioTracks) canvasStream.addTrack(track);
    } catch {
      // Audio capture unsupported/blocked in this browser; export video-only.
    }
  }

  const mimeType = options.mimeType ?? pickSupportedMimeType();
  const recorder = new MediaRecorder(canvasStream, mimeType ? { mimeType } : undefined);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const recordingDone = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType ?? "video/webm" }));
    recorder.onerror = (e) => reject(e);
  });

  const wasPaused = video.paused;
  const originalTime = video.currentTime;
  const originalRate = video.playbackRate;

  await seekToStart(video);
  video.playbackRate = 1;

  recorder.start();

  let rafId = 0;
  let stopped = false;
  const drawLoop = () => {
    if (stopped) return;
    renderFrame(ctx, width, height, video.currentTime * 1000);
    onProgress?.(video.duration > 0 ? Math.min(1, video.currentTime / video.duration) : 0);
    rafId = requestAnimationFrame(drawLoop);
  };

  await video.play();
  rafId = requestAnimationFrame(drawLoop);

  await new Promise<void>((resolve) => {
    const onEnded = () => {
      video.removeEventListener("ended", onEnded);
      resolve();
    };
    video.addEventListener("ended", onEnded);
  });

  stopped = true;
  cancelAnimationFrame(rafId);
  recorder.stop();
  const blob = await recordingDone;

  video.pause();
  video.currentTime = originalTime;
  video.playbackRate = originalRate;
  if (!wasPaused) await video.play().catch(() => undefined);

  onProgress?.(1);
  return { blob, mimeType: mimeType ?? "video/webm" };
}
