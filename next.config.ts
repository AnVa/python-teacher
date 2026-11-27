import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hide the floating Next.js dev-mode indicator (bottom-left "N" badge).
  devIndicators: false,
  // `.venv/` (created at startup, see lib/python-venv-setup.ts) must stay out of the build's file tracing: an interpreter
  // linked to a place outside the project crashes `next build`.
  outputFileTracingExcludes: {
    "*": [".venv/**"],
  },
  // Only for `npm run dev:lan`: lets another device that opened the printed "Network: http://<lan-ip>:3000" URL load
  // the live-reload assets (/_next/hmr), which Next.js blocks for other origins by default. "*.*.*.*" matches any IPv4
  // address (the matcher compares dot-separated segments), so a new DHCP lease needs no edit. It relaxes that check for
  // every IP-shaped origin, which is why it is off unless you open the app to the network.
  allowedDevOrigins: process.env.DEV_LAN === "true" ? ["*.*.*.*", "*.local"] : [],
};

export default nextConfig;
