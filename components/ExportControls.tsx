"use client";

import { useCallback, useState } from "react";
import type { RefObject } from "react";
import { Download, Loader2 } from "lucide-react";
import { exportAnnotatedVideo, extensionForMimeType } from "@/lib/exportVideo";
import { drawFullOverlay } from "@/lib/renderOverlay";
import type { DynamicsSample, Hold, LimbContact, PoseFrame } from "@/lib/types";

interface ExportControlsProps {
  videoRef: RefObject<HTMLVideoElement>;
  poseFrames: PoseFrame[];
  holds: Hold[];
  contacts: LimbContact[];
  dynamics: DynamicsSample[];
  disabled?: boolean;
  onExportingChange?: (isExporting: boolean) => void;
}

export function ExportControls({
  videoRef,
  poseFrames,
  holds,
  contacts,
  dynamics,
  disabled,
  onExportingChange,
}: ExportControlsProps) {
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleExport = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;

    setIsExporting(true);
    onExportingChange?.(true);
    setProgress(0);
    setError(null);

    try {
      const { blob, mimeType } = await exportAnnotatedVideo(
        video,
        (ctx, width, height, timeMs) => {
          ctx.drawImage(video, 0, 0, width, height);
          drawFullOverlay(ctx, { poseFrames, holds, contacts, dynamics }, timeMs, width, height);
        },
        { fps: 30, onProgress: setProgress },
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `sendit-analysis.${extensionForMimeType(mimeType)}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setIsExporting(false);
      onExportingChange?.(false);
    }
  }, [videoRef, poseFrames, holds, contacts, dynamics, onExportingChange]);

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={handleExport}
        disabled={disabled || isExporting || poseFrames.length === 0}
        className="flex items-center gap-2 rounded-md border border-neutral-700 px-3 py-1.5 text-sm font-medium text-neutral-200 hover:border-neutral-500 disabled:opacity-50"
      >
        {isExporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        {isExporting ? `Exporting… ${Math.round(progress * 100)}%` : "Download annotated video"}
      </button>
      {error && <span className="text-xs text-red-400">{error}</span>}
    </div>
  );
}
