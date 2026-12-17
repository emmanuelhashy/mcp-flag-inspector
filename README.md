# Feature Flag and Incident Runbook Inspector

One MCP server, mounted in three web frameworks with `mcp-handler` v2. The server exposes feature flags, incident runbooks and a guarded flag rollback tool over stateless Streamable HTTP.

The same `createFlagMcpHandler()` runs in:

- Next.js App Router on `http://localhost:3000/api/mcp`
- Hono on `http://localhost:3001/api/mcp`
- SvelteKit on `http://localhost:5173/api/mcp`

## Requirements

- Node.js 20 or newer
- npm 10 or newer

## Setup

```bash
npm install
```

Run one app. Each `dev:*` script builds the shared package first.

```bash
npm run dev:nextjs     # http://localhost:3000/api/mcp
npm run dev:hono       # http://localhost:3001/api/mcp
npm run dev:sveltekit  # http://localhost:5173/api/mcp
```

SvelteKit uses port 5173. If that port is busy, Vite picks the next free port and prints it.

The Next.js app serves a page at `http://localhost:3000/`. The page reads the same store as the MCP tools, so flags, runbooks and audit entries match what a client sees.

After you edit code in `packages/mcp-server`, run the build again:

```bash
npm run build
```

## Demo tokens

The server accepts two fixed bearer tokens. It falls back to these values when the environment variables are unset. Copy `.env.example` when you want other values.

| Token | Value | Scopes |
| :--- | :--- | :--- |
| Read | `read-token-dev` | `flags:read` |
| Write | `write-token-dev` | `flags:read`, `flags:write` |

`withMcpAuth` runs with `required: false`, so a request without a usable token still reaches the read tools. `set_flag_rollout` checks for `flags:write` inside the tool and returns `isError: true` when the scope is missing.

## Tools

| Tool | Purpose |
| :--- | :--- |
| `list_flags` | List flags, filtered by environment or enabled state. |
| `search_runbooks` | Search runbooks by text or severity. |
| `set_flag_rollout` | Change a flag and write an audit entry. Needs `flags:write`. |

Try this prompt in a client: "Checkout errors are spiking in production. Find the relevant runbook and safely roll back any related feature flag."

## Storage

The demo stores data in `.data/store.json` at the repo root. Delete this file to restore the seed data. Set `FLAG_STORE_PATH` to move it.

The file store serves one process at a time. Run one app at a time, or replace `createFileStore()` with a database repository. The `FlagStore` interface is async, so the MCP layer does not change.

## MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Set the transport to Streamable HTTP and the URL to one of the endpoints above. Open the Authorization header field and add `Bearer write-token-dev` to test the rollback tool.

## Client configuration

Cursor and Windsurf accept Streamable HTTP directly:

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

Clients that only speak stdio use the `mcp-remote` bridge:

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

For Claude Desktop, add that block to `claude_desktop_config.json` and restart the app.

## Protocol notes

`mcp-handler` 2.x serves protocol revision 2026-07-28 natively and falls back to stateless Streamable HTTP for 2025-era clients. Sessions do not exist, so `GET` and `DELETE` on the endpoint answer `405`. Redis and the HTTP+SSE transport are gone.

## Layout

```text
packages/mcp-server   Domain store, tools and auth wrapper
apps/nextjs           Next.js route handler
apps/hono             Hono server
apps/sveltekit        SvelteKit endpoint
```

Each app answers `OPTIONS` on the MCP route with CORS headers, and each serves `/.well-known/oauth-protected-resource` through `protectedResourceHandler`.
