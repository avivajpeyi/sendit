import type { NextConfig } from "next";

// Set NEXT_PUBLIC_BASE_PATH=/sendit when building for GitHub Pages
// (https://<owner>.github.io/sendit/). Left empty for local dev/build.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

// Static export (GitHub Pages) can't serve custom response headers, so the
// Cross-Origin-Opener/Embedder-Policy headers that would unlock threaded
// SharedArrayBuffer WASM for MediaPipe/OpenCV.js are dropped here. Pose
// detection and hold detection still run fine single-threaded — just
// somewhat slower on very long clips. Deploying instead to a host that can
// set custom headers (e.g. Vercel) would let those headers come back.
const nextConfig: NextConfig = {
  output: "export",
  basePath,
  assetPrefix: basePath || undefined,
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  webpack: (config) => {
    // opencv-js's UMD bundle references Node's `fs` in a code path that
    // never runs in the browser, but webpack still tries to resolve it.
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    return config;
  },
};

export default nextConfig;
