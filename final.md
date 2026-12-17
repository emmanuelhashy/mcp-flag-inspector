# Exploring mcp-handler: A Framework-Agnostic Tool to Run MCP Servers in JavaScript

Suppose you already have a Next.js app that owns its database, business logic, and auth checks. Now you want AI clients like Claude Desktop or Cursor to call a few of those actions as Model Context Protocol (MCP) tools.

Spinning up a separate standalone MCP server process solves the protocol part, but it forces you to duplicate database connections, auth rules, and deployment pipelines for a handful of endpoints.

`mcp-handler` removes that second server. 

It turns an MCP server definition into a stateless, Web-standard handler that mounts directly inside your existing app routes.

In this guide, I will walk through building a feature flag and incident runbook inspector with mcp-handler. 

By the end, you will know how to expose MCP tools backed by app data from a Next.js route, reuse that same handler in Hono and SvelteKit, enforce bearer token scopes, and connect both Streamable HTTP and stdio clients.

## **How `createMcpHandler` Turns an MCP Server Into a Web Route**

`createMcpHandler(initialize, options)` takes a callback that registers your tools on an MCP server instance. 

It returns a single Web-standard `(Request) => Promise<Response>` function. 

Because it speaks Web-standard `Request` and `Response` instead of framework-specific objects, any router that supports Web-standard requests can mount the same handler without changing your tool code.

That gives you a clear boundary:

- Mcp-handler owns the MCP protocol adapter, incoming request parsing, and the optional token verification wrapper.
- Your app owns the route path, business logic, data store, and the OAuth authorization server that issues tokens.

Framework support splits into two groups based on how closely a framework follows Web-standard `Request` and `Response`:

| Framework | Mount pattern | Extra adapter needed |
| --- | --- | --- |
| Next.js App Router | Export `handler` as `GET` and `POST` | None |
| SvelteKit | Export `handler` in `+server.ts` | None |
| Hono | Pass `c.req.raw` to `handler` | None |
| Nuxt / Nitro | Wrap with `fromWebHandler(handler)` | Nitro `fromWebHandler` |
| Express | Convert Node `IncomingMessage` / `ServerResponse` | Web Request adapter or official MCP middleware |

### **What Changed in `mcp-handler` 2.x**

If you used `mcp-handler` 1.x, the 2.x release drops two pieces of infrastructure: Redis session storage and the legacy HTTP+SSE transport. Built on MCP SDK v2 and `zod` v4, `mcp-handler` 2.x serves the `2026-07-28` MCP specification natively and falls back to stateless Streamable HTTP for 2025-era clients.

Because every request is stateless, there are no long-lived sessions to track. `GET` and `DELETE` session requests return `405`, tool registration uses `server.registerTool()`, and request auth metadata lives on `ctx.http?.authInfo`.

## **Prerequisites**

If you want to follow along, you will need the following:

- Node.js 20 or later
- A Next.js 13+ App Router project (an existing one or a fresh app for testing)
- An MCP client such as Claude Desktop, Cursor, or Windsurf
- Basic familiarity with zod schemas and Web-standard Request and Response

## **Set Up Your Project and Install Mcp-handler**

Install mcp-handler alongside MCP server package and zod:

```bash
npm install mcp-handler@^2 @modelcontextprotocol/server@^2 zod@^4
```

For this walkthrough, I keep the MCP server definition in a shared module so all three frameworks import the same handler:

![project-structure.png](project-structure.png)

## **Defining Tools Backed by App Data**

In this demo, the shared `FlagStore` interface exposes the following async methods:

- `listFlags`
- `getFlag`
- `setFlag`
- `listRunbooks`
- `appendAudit`

We'll tap into some of these methods for the mcp tools.

### **Registering the mcp tools**

We registered the following mcp tools in the `server.ts` file:

- `list_flags`
- `search_runbooks`
- `set_flag_rollout`

For the sake of brevity, `search_runbooks`  and `list_flags` are omitted from this snippet:

```tsx
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { store } from "../domain/store.js";

const WRITE_SCOPE = "flags:write";

export function createFlagMcpHandler() {
  return createMcpHandler(
    (server) => {
      // list_flags and search_runbooks follow this same registerTool pattern
      server.registerTool(
        "set_flag_rollout",
        {
          title: "Set feature flag rollout",
          description: "Enable or disable a flag and set its rollout percentage. Requires flags:write.",
          inputSchema: z.object({
            key: z.string().min(1),
            enabled: z.boolean(),
            rolloutPercentage: z.number().int().min(0).max(100),
          }),
          annotations: { idempotentHint: true },
        },
        async ({ key, enabled, rolloutPercentage }, ctx) => {
          const authInfo = ctx.http?.authInfo;
          if (!authInfo?.scopes?.includes(WRITE_SCOPE)) {
            return {
              isError: true,
              content: [{ type: "text", text: `Missing the ${WRITE_SCOPE} scope.` }],
            };
          }

          const existing = await store.getFlag(key);
          const updated = existing ? await store.setFlag(key, { enabled, rolloutPercentage }) : null;
          if (!updated) {
            return {
              isError: true,
              content: [{ type: "text", text: `Feature flag "${key}" not found.` }],
            };
          }

          await store.appendAudit({
            timestamp: new Date().toISOString(),
            actor: authInfo.clientId ?? "anonymous-dev",
            flagKey: key,
            previousState: { enabled: existing!.enabled, rolloutPercentage: existing!.rolloutPercentage },
            newState: { enabled, rolloutPercentage },
          });

          return {
            content: [{ type: "text", text: `${key} updated to ${rolloutPercentage}% (${enabled ? "enabled" : "disabled"}).` }],
            structuredContent: { flag: updated },
          };
        },
      );
    },
    {
      serverInfo: { name: "flag-runbook-inspector", version: "0.1.0" },
      instructions:
        "Use search_runbooks to find mitigations, list_flags to inspect rollout state, and set_flag_rollout to roll back a risky flag.",
    },
  );
}

```

Each `registerTool` call defines an `inputSchema` using `zod` objects, which gives MCP clients validated arguments alongside human-readable `content` text and `structuredContent`.

Two details matter in `set_flag_rollout`:

- **Scope enforcement inside the tool:** The callback reads `ctx.http?.authInfo` and checks for `flags:write` before touching the store. If the scope is missing, it returns `isError: true` with an actionable message instead of throwing an unhandled exception.
- **Audit trail from auth metadata:** When the update succeeds, `auditEntry.actor` records `authInfo.clientId` so the web dashboard and MCP client see who rolled back the flag.

## Enforcing Bearer Token Authentication and Protected Resource Metadata

Mcp-handler provides `withMcpAuth` to verify incoming bearer tokens and `protectedResourceHandler` to advertise where clients should obtain tokens. 

It does not issue tokens, render login screens, or run an OAuth authorization server.

### **Wrapping the Handler With `withMcpAuth`**

The `auth.ts` file verifies bearer tokens and attaches scopes to `ctx.http?.authInfo`:

```tsx
import type { AuthInfo } from "@modelcontextprotocol/server";
import { withMcpAuth } from "mcp-handler";

import { createFlagMcpHandler } from "./server.js";

export const AUTH_SERVER_URL =
  process.env.AUTH_SERVER_URL ?? "https://auth.example.com";

const READ_TOKEN = process.env.DEMO_READ_TOKEN ?? "read-token-dev";
const WRITE_TOKEN = process.env.DEMO_WRITE_TOKEN ?? "write-token-dev";

export function verifyToken(
  _request: Request,
  bearerToken?: string,): AuthInfo | undefined {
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
export function createAuthedFlagMcpHandler() {
  return withMcpAuth(createFlagMcpHandler(), verifyToken, {
    required: false,
    resourceMetadataPath: "/.well-known/oauth-protected-resource",
  });
}
```

In production, `verifyToken` validates a JWT or introspects an opaque token against your auth provider instead of comparing against static strings.

Notice that `required` is set to `false` here, with no `requiredScopes` array. `withMcpAuth` runs before the MCP protocol layer sees which tool is being called, so setting `requiredScopes: ["flags:write"]` on the wrapper would reject `list_flags` and `search_runbooks` with `403`. Leaving `required: false` lets unauthenticated or read-only clients call the read tools while `set_flag_rollout` enforces `flags:write` per tool call.

### **Serving OAuth Protected Resource Metadata**

Before an MCP client can obtain a token, it needs to know which OAuth server protects your endpoint. mcp-handler exports `protectedResourceHandler` and `metadataCorsOptionsRequestHandler` to serve that discovery document at `/.well-known/oauth-protected-resource` .

In Next.js, create `app/.well-known/oauth-protected-resource/route.ts`:

```tsx
import {
  metadataCorsOptionsRequestHandler,
  protectedResourceHandler,
} from "mcp-handler";

const handler = protectedResourceHandler({
  authServerUrls: [process.env.AUTH_SERVER_URL ?? "https://auth.example.com"],
});

const corsHandler = metadataCorsOptionsRequestHandler();

export { handler as GET, corsHandler as OPTIONS };
```

This endpoint returns a JSON document containing `resource` (your MCP server URL) and `authorization_servers` (the list you pass in). Clients read this document to find your authorization server and start the login flow.

## **Mounting the Handler in Next.js App Router**

With the server and auth wrapper ready, mount `createAuthedFlagMcpHandler()` at `apps/nextjs/app/api/mcp/route.ts`:

```tsx
import { createAuthedFlagMcpHandler } from "@demo/mcp-server";

const handler = createAuthedFlagMcpHandler();

export { handler as GET, handler as POST };
```

That two-line export is all Next.js needs for server-to-server MCP clients. If browser-based tools like the MCP Inspector will call the route cross-origin, wrap the response with CORS headers and export an `OPTIONS` handler (as shown in the demo repo). The `/api/mcp` path is also just a convention: `mcp-handler` never inspects `request.url` for routing, so you can move the file to any App Router path and give clients that URL.

## **Reusing the Same Handler in Hono and SvelteKit**

Because `createAuthedFlagMcpHandler()` returns a plain `(Request) => Promise<Response>` function, moving to another Web-standard framework requires only a thin route file. Zero lines of tool or auth logic change.

### **Mounting in Hono With `c.req.raw`**

In `apps/hono/src/index.ts`, pass Hono's underlying Fetch `Request` (`c.req.raw`) directly to `handler`:

```tsx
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
```

Hono's `cors` middleware handles `OPTIONS` preflight requests and appends headers to the `Response` returned by `handler(c.req.raw)`. Both the MCP endpoint and the `/.well-known/oauth-protected-resource` route live in the same file.

### **Mounting in SvelteKit With `+server.ts`**

In `apps/sveltekit/src/routes/api/mcp/+server.ts`, destructure `{ request }` from SvelteKit's `RequestEvent` and pass it to `handler`:

```tsx
import type { RequestHandler } from "./$types";
import { createAuthedFlagMcpHandler } from "@demo/mcp-server";

const handler = createAuthedFlagMcpHandler();

export const POST: RequestHandler = ({ request }) => handler(request);
export const GET: RequestHandler = ({ request }) => handler(request);
```

SvelteKit passes a Web-standard `Request` to every `RequestHandler`, so `handler(request)` returns a `Response` ready for SvelteKit to send. Just like Next.js, add an `OPTIONS` export and CORS headers if browser clients will connect cross-origin.

## **Connecting and Testing With MCP Clients**

Start one of the apps. Next.js runs on `http://localhost:3000/api/mcp`, Hono on `3001`, and SvelteKit on `5173`:

```bash
npm run dev:nextjs
```

You can also run `npm run dev:hono` or `npm run dev:sveltekit`. Because all three apps share `.data/store.json` in the demo repo, run one app at a time so two processes do not race on the local JSON file.

### **Inspecting Tools With MCP Inspector**

First, this is the app running in the browser:

![image.png](image.png)

Launch the official MCP Inspector to test both allowed and rejected calls before wiring up an editor:

```bash
npx @modelcontextprotocol/inspector
```

In the Inspector UI:

1. **Set the transport and URL:** Choose **Streamable HTTP** and enter `http://localhost:3000/api/mcp` (or port `3001` for Hono, `5173` for SvelteKit).
2. **Test the read and failure paths:** Connect without a header or with `Bearer read-token-dev`. Call `list_flags` and `search_runbooks` to confirm they return data, then call `set_flag_rollout` to verify it returns `isError: true` with `"Missing the flags:write scope."`
3. **Test the write path:** Open the **Authorization** header field, enter `Bearer write-token-dev`, reconnect, and call `set_flag_rollout` on `checkout_v2`. Refresh the Next.js page at `http://localhost:3000/` to confirm the flag state updated and the audit log recorded `demo-write-client`.

![mcp-inspector1-ezgif.com-video-to-gif-converter.gif](mcp-inspector1-ezgif.com-video-to-gif-converter.gif)

### **Connecting Cursor, Windsurf, and Claude Desktop**

Clients that support Streamable HTTP directly, such as Cursor and Windsurf, connect straight to the route URL:

```json
{
  "mcpServers": {
    "flag-inspector": {
      "url": "http://localhost:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer write-token-dev"
      }
    }
  }
}
```

Clients that only speak stdio, such as Claude Desktop, use `mcp-remote` as a local stdio-to-HTTP bridge:

```json
{
  "mcpServers": {
    "flag-inspector": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:3000/api/mcp",
        "--header",
        "Authorization: Bearer write-token-dev"
      ]
    }
  }
}
```

Once connected, try asking the client: *"Checkout errors are spiking in production. Find the relevant runbook and safely roll back any related feature flag."* The client will call `search_runbooks`, match `rb-001` to `checkout_v2`, and call `set_flag_rollout` to disable it.

## **Where `mcp-handler` Stops and Your Code Begins**

Embedding an MCP server inside a web app removes a separate service, but mcp-handler makes deliberate tradeoffs you should check before adopting it:

- **No persistent MCP sessions or server push:** Because 2.x is stateless, there are no long-lived SSE streams for server-initiated notifications, and `GET` or `DELETE` session requests return `405`.
- **No per-tool scope routing in `withMcpAuth`:** `withMcpAuth` runs before the MCP payload is dispatched to a tool, so `requiredScopes` applies to the entire route. When tools need different permissions, you have to enforce scopes inside each tool callback or split read and write tools onto separate routes.
- **Node `IncomingMessage` frameworks need an adapter:** Express and Fastify do not pass Web-standard `Request` objects directly. Use a Web Request adapter or the official MCP SDK middleware instead of forcing `mcp-handler` in.
- **Process-local state does not survive serverless invocations:** In-memory stores or local JSON files work for local demos, but deployed serverless functions need a shared database or external store across requests.

## **Conclusion**

You started with a common problem: exposing existing web app actions as MCP tools without running a separate server process.

By wrapping `createFlagMcpHandler()` with `withMcpAuth` and `protectedResourceHandler`, you turned your feature flag and runbook logic into a stateless `(Request) => Promise<Response>` handler. That single module mounted in Next.js, Hono, and SvelteKit with no duplicated tool definitions, and served both Streamable HTTP clients and stdio bridges through `mcp-remote`.

Use `mcp-handler` when your app already runs on a Web-standard router and stateless request-response calls cover your tools. Reach for the official MCP SDK or a standalone server only when you need persistent sessions, server-initiated push, or native Express and Fastify middleware.


