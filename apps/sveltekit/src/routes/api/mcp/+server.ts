import type { RequestHandler } from "./$types";
import { createAuthedFlagMcpHandler } from "@demo/mcp-server";

const handler = createAuthedFlagMcpHandler();

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, content-type, mcp-protocol-version, mcp-session-id",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const POST: RequestHandler = async ({ request }) =>
  withCors(await handler(request));

export const GET: RequestHandler = async ({ request }) =>
  withCors(await handler(request));

export const OPTIONS: RequestHandler = () =>
  new Response(null, { status: 204, headers: CORS_HEADERS });
