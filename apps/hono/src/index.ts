import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  AUTH_SERVER_URL,
  createAuthedFlagMcpHandler,
  metadataCorsOptionsRequestHandler,
  protectedResourceHandler,
} from "@demo/mcp-server";

const app = new Hono();
const handler = createAuthedFlagMcpHandler();

app.use(
  "/api/mcp",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: [
      "authorization",
      "content-type",
      "mcp-protocol-version",
      "mcp-session-id",
    ],
    exposeHeaders: ["mcp-session-id", "mcp-protocol-version"],
  }),
);

const metadataHandler = protectedResourceHandler({
  authServerUrls: [AUTH_SERVER_URL],
});
const metadataCorsHandler = metadataCorsOptionsRequestHandler();

app.get("/.well-known/oauth-protected-resource", (c) =>
  metadataHandler(c.req.raw),
);
app.options("/.well-known/oauth-protected-resource", () =>
  metadataCorsHandler(),
);

app.all("/api/mcp", (c) => handler(c.req.raw));

const port = Number(process.env.PORT ?? 3001);

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`MCP endpoint ready at http://localhost:${info.port}/api/mcp`);
});
