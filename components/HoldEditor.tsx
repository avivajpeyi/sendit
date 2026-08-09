"use client";

import { Hand, Footprints, Flag, Trophy, Zap, Trash2, Wand2 } from "lucide-react";
import type { Hold, HoldType } from "@/lib/types";

export type HoldEditMode = "add" | "select" | null;

interface HoldEditorProps {
  holds: Hold[];
  mode: HoldEditMode;
  activeType: HoldType;
  onModeChange: (mode: HoldEditMode) => void;
  onTypeChange: (type: HoldType) => void;
  onRemoveHold: (id: string) => void;
  onAutoDetect: () => void;
  isAutoDetecting: boolean;
  isCalibratingBackground: boolean;
  autoDetectError?: string | null;
  autoDetectDisabled?: boolean;
}

const TYPE_OPTIONS: { type: HoldType; label: string; icon: typeof Hand }[] = [
  { type: "hand", label: "Handhold", icon: Hand },
  { type: "foot", label: "Foothold", icon: Footprints },
  { type: "start", label: "Start", icon: Flag },
  { type: "top", label: "Top", icon: Trophy },
  { type: "crux", label: "Crux", icon: Zap },
];

export function HoldEditor({
  holds,
  mode,
  activeType,
  onModeChange,
  onTypeChange,
  onRemoveHold,
  onAutoDetect,
  isAutoDetecting,
  isCalibratingBackground,
  autoDetectError,
  autoDetectDisabled,
}: HoldEditorProps) {
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-neutral-100">Holds ({holds.length})</h3>
        <button
          onClick={onAutoDetect}
          disabled={autoDetectDisabled || isAutoDetecting || isCalibratingBackground}
          title={autoDetectDisabled ? "Temporarily disabled — freezes the page on some devices. Place holds manually instead." : undefined}
          className="flex items-center gap-1.5 rounded-md bg-orange-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-500 disabled:opacity-50"
        >
          <Wand2 className="h-4 w-4" />
          {isCalibratingBackground
            ? "Click bare wall..."
            : isAutoDetecting
              ? "Detecting..."
              : autoDetectDisabled
                ? "Auto-detect (disabled)"
                : "Auto-detect"}
        </button>
      </div>

      {autoDetectDisabled && (
        <p className="text-xs text-amber-400">
          Auto-detect is temporarily disabled — it was freezing the page on some devices. Use
          the buttons below to place holds manually instead.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {TYPE_OPTIONS.map(({ type, label, icon: Icon }) => (
          <button
            key={type}
            onClick={() => {
              onTypeChange(type);
              onModeChange("add");
            }}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
              mode === "add" && activeType === type
                ? "border-orange-500 bg-orange-950/50 text-orange-300"
                : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
        <button
          onClick={() => onModeChange(mode === "select" ? null : "select")}
          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${
            mode === "select"
              ? "border-red-500 bg-red-950/50 text-red-300"
              : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
          }`}
        >
          Tap to delete
        </button>
      </div>

      <p className="text-xs text-neutral-500">
        {isCalibratingBackground
          ? "Click a patch of bare wall on the video to calibrate auto-detection."
          : isAutoDetecting
            ? "Loading the hold-detection engine — first use can take up to a minute."
            : mode === "add"
              ? `Click the video to place a ${activeType} hold.`
              : mode === "select"
                ? "Click a hold on the video to delete it."
                : "Pick a hold type to place manually, or auto-detect from the current frame."}
      </p>

      {autoDetectError && <p className="text-xs text-red-400">{autoDetectError}</p>}

      {holds.length > 0 && (
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {holds.map((hold, i) => (
            <li
              key={hold.id}
              className="flex items-center justify-between rounded px-2 py-1 hover:bg-neutral-800"
            >
              <span className="text-neutral-300">
                #{i + 1} · {hold.type} · {hold.source}
              </span>
              <button
                onClick={() => onRemoveHold(hold.id)}
                className="text-neutral-500 hover:text-red-400"
                aria-label={`Remove hold ${i + 1}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
