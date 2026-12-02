import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Ship the SQLite template DB inside serverless bundles so cold starts can
  // seed the writable data dir (DELU_DATA_DIR=/tmp/delu-data on Vercel).
  outputFileTracingIncludes: {
    "/api/**": ["./db/custom.db"],
    "/s/**": ["./db/custom.db"],
    "/": ["./db/custom.db"],
  },
};

export default nextConfig;
