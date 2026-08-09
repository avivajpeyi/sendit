"use client";

import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import { Flame } from "lucide-react";
import type { CruxCandidate } from "@/lib/types";

interface CruxReplayProps {
  cruxes: CruxCandidate[];
  videoRef: RefObject<HTMLVideoElement>;
  activeCruxIndex: number | null;
  onActiveCruxChange: (index: number | null) => void;
  disabled?: boolean;
}

const SLOW_MOTION_RATE = 0.25;
const LEAD_IN_MS = 500;
const TRAIL_OUT_MS = 800;

export function CruxReplay({
  cruxes,
  videoRef,
  activeCruxIndex,
  onActiveCruxChange,
  disabled,
}: CruxReplayProps) {
  const stopTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (stopTimeoutRef.current) window.clearTimeout(stopTimeoutRef.current);
    };
  }, []);

  const jumpToCrux = useCallback(
    (index: number) => {
      const video = videoRef.current;
      const crux = cruxes[index];
      if (!video || !crux) return;

      if (stopTimeoutRef.current) window.clearTimeout(stopTimeoutRef.current);

      const startSec = Math.max(0, (crux.startMs - LEAD_IN_MS) / 1000);
      video.currentTime = startSec;
      video.playbackRate = SLOW_MOTION_RATE;
      onActiveCruxChange(index);
      video.play().catch(() => undefined);

      const windowMs = crux.endMs - crux.startMs + LEAD_IN_MS + TRAIL_OUT_MS;
      stopTimeoutRef.current = window.setTimeout(() => {
        if (video) video.playbackRate = 1;
      }, windowMs / SLOW_MOTION_RATE);
    },
    [cruxes, videoRef, onActiveCruxChange],
  );

  if (cruxes.length === 0) {
    return (
      <p className="text-sm text-neutral-500">
        No standout crux moments detected yet — add holds so contact and extension analysis
        has something to work with.
      </p>
    );
  }

  return (
    <ul className="max-h-80 space-y-2 overflow-y-auto">
      {cruxes.map((crux, i) => (
        <li key={`${crux.startMs}-${i}`}>
          <button
            onClick={() => jumpToCrux(i)}
            disabled={disabled}
            className={`flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              activeCruxIndex === i
                ? "border-orange-500 bg-orange-950/40 text-orange-200"
                : "border-neutral-800 text-neutral-300 hover:border-neutral-600"
            }`}
          >
            <Flame className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
            <span>
              <span className="block font-medium">
                Crux #{i + 1} · {(crux.startMs / 1000).toFixed(1)}s–{(crux.endMs / 1000).toFixed(1)}s
              </span>
              <span className="block text-neutral-400">{crux.description}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
