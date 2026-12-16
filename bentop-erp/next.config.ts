import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["bcryptjs"],
  async headers() {
    return [
      {
        // The AI app approval page must never be shown inside another site's frame.
        source: "/oauth/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  ...(process.env.DOCKER_BUILD
    ? {}
    : {
        allowedDevOrigins: ["127.0.0.1"],
        turbopack: {
          root: process.cwd(),
        },
      }),
};

export default nextConfig;
