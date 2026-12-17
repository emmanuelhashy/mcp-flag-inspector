import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // These packages use Node.js APIs at request time.
  serverExternalPackages: ["mcp-handler", "@demo/mcp-server"],
  // Next 16 writes AGENTS.md by default.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
