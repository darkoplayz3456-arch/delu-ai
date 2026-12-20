import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // pyodide powers the cloud VM's real Python runtime — keep it OUT of the
  // bundler so its native ESM imports (ws, file-locked runtime assets) work
  // inside serverless functions.
  serverExternalPackages: ["pyodide"],
  // Ship the SQLite template DB inside serverless bundles so cold starts can
  // seed the writable data dir (DELU_DATA_DIR=/tmp/delu-data on Vercel), and
  // the pyodide runtime assets (wasm + stdlib) for real Python execution.
  outputFileTracingIncludes: {
    "/api/**": ["./db/custom.db", "./node_modules/pyodide/**"],
    "/s/**": ["./db/custom.db"],
    "/": ["./db/custom.db"],
  },
};

export default nextConfig;
