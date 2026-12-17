import type { AuthInfo } from "@modelcontextprotocol/server";
import { withMcpAuth } from "mcp-handler";

import { createFlagMcpHandler } from "./server.js";

export const AUTH_SERVER_URL =
  process.env.AUTH_SERVER_URL ?? "https://auth.example.com";

const READ_TOKEN = process.env.DEMO_READ_TOKEN ?? "read-token-dev";
const WRITE_TOKEN = process.env.DEMO_WRITE_TOKEN ?? "write-token-dev";

export function verifyToken(
  _request: Request,
  bearerToken?: string,
): AuthInfo | undefined {
  if (!bearerToken) {
    return undefined;
  }
  if (bearerToken === WRITE_TOKEN) {
    return {
      token: bearerToken,
      clientId: "demo-write-client",
      scopes: ["flags:read", "flags:write"],
    };
  }
  if (bearerToken === READ_TOKEN) {
    return {
      token: bearerToken,
      clientId: "demo-read-client",
      scopes: ["flags:read"],
    };
  }
  return undefined;
}

// No requiredScopes here: the wrapper checks scopes on every request and would
// also block the read tools. set_flag_rollout checks flags:write itself.
export function createAuthedFlagMcpHandler() {
  return withMcpAuth(createFlagMcpHandler(), verifyToken, {
    required: false,
    resourceMetadataPath: "/.well-known/oauth-protected-resource",
  });
}
