export type {
  AuditEntry,
  Environment,
  FeatureFlag,
  FlagState,
  Runbook,
  Severity,
} from "./domain/types.js";

export { createFileStore, store } from "./domain/store.js";
export type { FlagFilter, FlagStore, RunbookFilter } from "./domain/store.js";

export { createFlagMcpHandler } from "./mcp/server.js";
export {
  AUTH_SERVER_URL,
  createAuthedFlagMcpHandler,
  verifyToken,
} from "./mcp/auth.js";

export {
  metadataCorsOptionsRequestHandler,
  protectedResourceHandler,
} from "mcp-handler";
