"use client";

import { useCallback, useRef, useState } from "react";
import type { DragEvent } from "react";
import { UploadCloud } from "lucide-react";

interface VideoUploaderProps {
  onVideoSelected: (file: File) => void;
}

const ACCEPTED_TYPES = ["video/mp4", "video/quicktime", "video/webm"];

export function VideoUploader({ onVideoSelected }: VideoUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;
      if (!ACCEPTED_TYPES.includes(file.type) && !/\.(mp4|mov|webm)$/i.test(file.name)) {
        setError("Please upload an .mp4, .mov, or .webm file.");
        return;
      }
      setError(null);
      onVideoSelected(file);
    },
    [onVideoSelected],
  );

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      onClick={() => inputRef.current?.click()}
      className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-12 text-center cursor-pointer transition-colors ${
        isDragging
          ? "border-orange-400 bg-orange-950/20"
          : "border-neutral-700 hover:border-neutral-500"
      }`}
    >
      <UploadCloud className="h-10 w-10 text-neutral-400" />
      <p className="font-medium text-neutral-200">Drop a climbing video here, or click to browse</p>
      <p className="text-sm text-neutral-500">.mp4, .mov, .webm</p>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm"
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
    </div>
  );
}
