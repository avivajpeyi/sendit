"use client";

import type { Move } from "@/lib/types";

interface MoveTimelineProps {
  moves: Move[];
  onSeek: (timeMs: number) => void;
  activeMoveIndex?: number | null;
  disabled?: boolean;
}

function formatTime(ms: number): string {
  const totalSeconds = ms / 1000;
  const m = Math.floor(totalSeconds / 60);
  const s = (totalSeconds % 60).toFixed(1);
  return `${m}:${s.padStart(4, "0")}`;
}

export function MoveTimeline({ moves, onSeek, activeMoveIndex, disabled }: MoveTimelineProps) {
  if (moves.length === 0) {
    return (
      <p className="text-sm text-neutral-500">
        No moves detected yet — add or auto-detect holds to build the move breakdown.
      </p>
    );
  }

  return (
    <ol className="max-h-80 space-y-1.5 overflow-y-auto">
      {moves.map((move) => (
        <li key={`${move.limb}-${move.index}`}>
          <button
            onClick={() => onSeek(move.startMs)}
            disabled={disabled}
            className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              activeMoveIndex === move.index
                ? "bg-orange-950/50 text-orange-200"
                : "text-neutral-300 hover:bg-neutral-800"
            }`}
          >
            <span className="font-mono text-xs text-neutral-500">{formatTime(move.startMs)}</span>
            <span>
              Move {move.index + 1}: {move.description}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
