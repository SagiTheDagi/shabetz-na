import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "bcrypt"],
  allowedDevOrigins: ['100.112.147.24', 'cuby-pc-1', 'cuby-pc-1.angelfish-coho.ts.net', 'cuby-pc', '100.68.173.6'],
};

export default nextConfig;
