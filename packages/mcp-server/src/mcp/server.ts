import { createMcpHandler } from "mcp-handler";
import { z } from "zod";

import { store } from "../domain/store.js";
import type { AuditEntry, FeatureFlag, Runbook } from "../domain/types.js";

const environmentSchema = z.enum(["production", "staging"]);
const severitySchema = z.enum(["sev1", "sev2", "sev3"]);

const flagStateSchema = z.object({
  enabled: z.boolean(),
  rolloutPercentage: z.number().int().min(0).max(100),
});

const featureFlagSchema = z.object({
  key: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  rolloutPercentage: z.number(),
  environment: environmentSchema,
  ownerTeam: z.string(),
  updatedAt: z.string(),
});

const runbookSchema = z.object({
  id: z.string(),
  title: z.string(),
  severity: severitySchema,
  service: z.string(),
  relatedFlagKey: z.string().nullable(),
  summary: z.string(),
  mitigationSteps: z.array(z.string()),
});

const WRITE_SCOPE = "flags:write";
const ANONYMOUS_ACTOR = "anonymous-dev";

function summarizeFlags(flags: FeatureFlag[]): string {
  if (flags.length === 0) {
    return "No feature flags match the filter.";
  }
  const lines = flags.map(
    (flag) =>
      `${flag.key}: ${flag.enabled ? "enabled" : "disabled"}, rollout ${flag.rolloutPercentage}% (${flag.environment}, ${flag.ownerTeam})`,
  );
  return `${flags.length} feature flag(s):\n${lines.join("\n")}`;
}

function summarizeRunbooks(runbooks: Runbook[]): string {
  if (runbooks.length === 0) {
    return "No runbooks match the search.";
  }
  const lines = runbooks.map((runbook) => {
    const flagNote = runbook.relatedFlagKey
      ? ` Related flag: ${runbook.relatedFlagKey}.`
      : "";
    return `${runbook.id} [${runbook.severity}] ${runbook.title} (${runbook.service}).${flagNote}`;
  });
  return `${runbooks.length} runbook(s):\n${lines.join("\n")}`;
}

function errorResult(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

export function createFlagMcpHandler() {
  return createMcpHandler(
    (server) => {
      server.registerTool(
        "list_flags",
        {
          title: "List feature flags",
          description:
            "List feature flags with their environment, owner team and rollout percentage. Filter by environment or return only enabled flags.",
          inputSchema: z.object({
            environment: environmentSchema.optional(),
            onlyEnabled: z.boolean().optional(),
          }),
          outputSchema: z.object({ flags: z.array(featureFlagSchema) }),
          annotations: { readOnlyHint: true },
        },
        async ({ environment, onlyEnabled }) => {
          const flags = await store.listFlags({ environment, onlyEnabled });
          return {
            content: [{ type: "text", text: summarizeFlags(flags) }],
            structuredContent: { flags },
          };
        },
      );

      server.registerTool(
        "search_runbooks",
        {
          title: "Search incident runbooks",
          description:
            "Search incident runbooks by title, service or symptom text. Filter by severity. Each match names the related flag when a rollback is part of the mitigation.",
          inputSchema: z.object({
            query: z.string().min(1).optional(),
            severity: severitySchema.optional(),
          }),
          outputSchema: z.object({ runbooks: z.array(runbookSchema) }),
          annotations: { readOnlyHint: true },
        },
        async ({ query, severity }) => {
          if (!query && !severity) {
            return errorResult(
              "Provide a query, a severity, or both. An empty search returns everything and wastes the client's context.",
            );
          }
          const runbooks = await store.listRunbooks({ query, severity });
          return {
            content: [{ type: "text", text: summarizeRunbooks(runbooks) }],
            structuredContent: { runbooks },
          };
        },
      );

      server.registerTool(
        "set_flag_rollout",
        {
          title: "Set feature flag rollout",
          description:
            "Enable or disable a feature flag and set its rollout percentage. Requires the flags:write scope. Every change is written to the audit log.",
          inputSchema: z.object({
            key: z.string().min(1).describe("Feature flag key, for example checkout_v2"),
            enabled: z.boolean(),
            rolloutPercentage: z
              .number()
              .int()
              .min(0)
              .max(100)
              .describe("Integer percentage of traffic that receives the flag"),
          }),
          outputSchema: z.object({
            flag: featureFlagSchema,
            auditEntry: z.object({
              timestamp: z.string(),
              actor: z.string(),
              flagKey: z.string(),
              previousState: flagStateSchema,
              newState: flagStateSchema,
            }),
          }),
          annotations: { idempotentHint: true },
        },
        async ({ key, enabled, rolloutPercentage }, ctx) => {
          const authInfo = ctx.http?.authInfo;
          const scopes = authInfo?.scopes ?? [];
          if (!scopes.includes(WRITE_SCOPE)) {
            return errorResult(
              `Missing the ${WRITE_SCOPE} scope. Send a bearer token that carries ${WRITE_SCOPE} to change flags.`,
            );
          }

          const existing = await store.getFlag(key);
          if (!existing) {
            return errorResult(
              `No feature flag named "${key}". Call list_flags to see the available keys.`,
            );
          }

          const updated = await store.setFlag(key, { enabled, rolloutPercentage });
          if (!updated) {
            return errorResult(`The update for "${key}" did not apply. Try again.`);
          }

          const auditEntry: AuditEntry = {
            timestamp: new Date().toISOString(),
            actor: authInfo?.clientId ?? ANONYMOUS_ACTOR,
            flagKey: key,
            previousState: {
              enabled: existing.enabled,
              rolloutPercentage: existing.rolloutPercentage,
            },
            newState: { enabled, rolloutPercentage },
          };
          await store.appendAudit(auditEntry);

          return {
            content: [
              {
                type: "text",
                text: `${key} is now ${enabled ? "enabled" : "disabled"} at ${rolloutPercentage}% rollout. Actor: ${auditEntry.actor}.`,
              },
            ],
            structuredContent: { flag: updated, auditEntry },
          };
        },
      );
    },
    {
      serverInfo: { name: "flag-runbook-inspector", version: "0.1.0" },
      instructions:
        "Use search_runbooks to find mitigations, list_flags to inspect rollout state, and set_flag_rollout to roll back a risky flag. A rollback needs the flags:write scope.",
    },
  );
}
