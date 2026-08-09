import type { NextConfig } from "next";

// MediaPipe and OpenCV.js ship WASM/SIMD binaries that need cross-origin
// isolation to use SharedArrayBuffer; without these headers pose inference
// silently falls back to a much slower path (or throws in some builds).
const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
        ],
      },
    ];
  },
  webpack: (config) => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    return config;
  },
};

export default nextConfig;
