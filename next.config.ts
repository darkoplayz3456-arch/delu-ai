import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // The dev box has only ~4GB RAM — webpack dev compiles of the huge agent
  // bundles (agent.ts, skills.ts, plugins.ts) were OOM-killing the server.
  // webpackMemoryOptimizations trims dev-time module memory sharply.
  experimental: {
    webpackMemoryOptimizations: true,
    // Build with ONE worker — the 4GB sandbox OOM-kills multi-worker builds.
    cpus: 1,
  },
  // Dev-only: cap webpack's in-memory cache generations. The 4GB sandbox was
  // OOM-killing next-server during cold compiles of the heavy agent routes —
  // keeping only the newest generation cuts resident RSS sharply.
  webpack: (config, { dev }) => {
    if (dev) {
      // Next dev runs webpack as a multi-compiler (client/server/edge). Cap the
      // memory-cache generations on every sub-config — the 4GB sandbox was
      // OOM-killing next-server during heavy route compiles.
      const subConfigs = Array.isArray(config) ? config : [config];
      for (const c of subConfigs) {
        if (c.cache && c.cache.type === "memory") {
          c.cache.maxMemoryGenerations = 1;
        }
      }
    }
    return config;
  },
  // pyodide powers the cloud VM's real Python runtime — keep it OUT of the
  // bundler so its native ESM imports (ws, file-locked runtime assets) work
  // inside serverless functions.
  serverExternalPackages: ["pyodide"],
  // Ship the SQLite template DB inside serverless bundles so cold starts can
  // seed the writable data dir (DELU_DATA_DIR=/tmp/delu-data on Vercel), and
  // the pyodide runtime assets (wasm + stdlib) for real Python execution.
  // server/secrets.enc MUST travel too: getSecret() falls back to the vault
  // file when the env is empty — without it every model gateway returned
  // "not configured on this deployment" (the all-models-dead bug).
  outputFileTracingIncludes: {
    "/api/**": ["./db/custom.db", "./node_modules/pyodide/**", "./server/secrets.enc"],
    "/s/**": ["./db/custom.db", "./server/secrets.enc"],
    "/": ["./db/custom.db", "./server/secrets.enc"],
  },
};

export default nextConfig;
