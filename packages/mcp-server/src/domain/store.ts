import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  AuditEntry,
  Environment,
  FeatureFlag,
  Runbook,
  Severity,
} from "./types.js";

export interface FlagFilter {
  environment?: Environment;
  onlyEnabled?: boolean;
}

export interface RunbookFilter {
  query?: string;
  severity?: Severity;
}

export interface FlagStore {
  listFlags(filter?: FlagFilter): Promise<FeatureFlag[]>;
  getFlag(key: string): Promise<FeatureFlag | undefined>;
  setFlag(
    key: string,
    state: { enabled: boolean; rolloutPercentage: number },
  ): Promise<FeatureFlag | undefined>;
  listRunbooks(filter?: RunbookFilter): Promise<Runbook[]>;
  appendAudit(entry: AuditEntry): Promise<void>;
  listAudit(): Promise<AuditEntry[]>;
}

interface StoreData {
  flags: FeatureFlag[];
  runbooks: Runbook[];
  audit: AuditEntry[];
}

// Resolves to <repo>/.data/store.json from the compiled module, so every app
// reads the same file.
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_STORE_PATH = resolve(MODULE_DIR, "../../../../.data/store.json");

const SEED_FLAGS: FeatureFlag[] = [
  {
    key: "checkout_v2",
    description: "New checkout flow with saved payment methods.",
    enabled: true,
    rolloutPercentage: 25,
    environment: "production",
    ownerTeam: "payments",
    updatedAt: "2026-12-01T09:00:00.000Z",
  },
  {
    key: "edge_rate_limiter",
    description: "Rate limiting at the edge for public API routes.",
    enabled: true,
    rolloutPercentage: 100,
    environment: "production",
    ownerTeam: "platform",
    updatedAt: "2026-11-18T14:30:00.000Z",
  },
  {
    key: "semantic_search_rerank",
    description: "Cross-encoder rerank for search results.",
    enabled: false,
    rolloutPercentage: 0,
    environment: "staging",
    ownerTeam: "search",
    updatedAt: "2026-11-30T11:15:00.000Z",
  },
];

const SEED_RUNBOOKS: Runbook[] = [
  {
    id: "rb-001",
    title: "Checkout latency spike after checkout_v2 rollout",
    severity: "sev1",
    service: "checkout-api",
    relatedFlagKey: "checkout_v2",
    summary:
      "Checkout p95 latency rises when checkout_v2 serves more than 20 percent of traffic.",
    mitigationSteps: [
      "Confirm the latency rise with the checkout-api dashboard.",
      "Set checkout_v2 enabled to false or drop rolloutPercentage to 0.",
      "Watch p95 latency for five minutes after the change.",
    ],
  },
  {
    id: "rb-002",
    title: "Edge rate limiter rejects legitimate traffic",
    severity: "sev2",
    service: "edge-gateway",
    relatedFlagKey: "edge_rate_limiter",
    summary:
      "Clients behind shared NAT addresses receive 429 responses after the limiter ships.",
    mitigationSteps: [
      "Check the 429 rate per client IP on the edge dashboard.",
      "Raise the per-IP budget or set edge_rate_limiter to enabled false.",
      "Notify the support team about affected accounts.",
    ],
  },
  {
    id: "rb-003",
    title: "Search rerank results look unstable",
    severity: "sev3",
    service: "search-api",
    relatedFlagKey: "semantic_search_rerank",
    summary:
      "Rerank scores fluctuate between requests on the staging corpus.",
    mitigationSteps: [
      "Compare result sets with and without rerank enabled.",
      "Keep semantic_search_rerank disabled until the corpus is stable.",
    ],
  },
];

function seedData(): StoreData {
  return {
    flags: SEED_FLAGS.map((flag) => ({ ...flag })),
    runbooks: SEED_RUNBOOKS.map((runbook) => ({
      ...runbook,
      mitigationSteps: [...runbook.mitigationSteps],
    })),
    audit: [],
  };
}

export function createFileStore(
  filePath: string = process.env.FLAG_STORE_PATH ?? DEFAULT_STORE_PATH,
): FlagStore {
  // Every read and write runs in this queue. A read that overlaps a rename
  // fails on Windows, where the destination file may be open for reading.
  let queue: Promise<unknown> = Promise.resolve();
  let tempCounter = 0;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task);
    queue = result.catch(() => undefined);
    return result;
  }

  async function writeData(data: StoreData): Promise<void> {
    await mkdir(dirname(filePath), { recursive: true });
    tempCounter += 1;
    const tempPath = `${filePath}.${process.pid}.${tempCounter}.tmp`;
    await writeFile(
      /* turbopackIgnore: true */ tempPath,
      `${JSON.stringify(data, null, 2)}\n`,
      "utf8",
    );
    await rename(tempPath, filePath);
  }

  async function readData(): Promise<StoreData> {
    try {
      const raw = await readFile(/* turbopackIgnore: true */ filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      return {
        flags: parsed.flags ?? [],
        runbooks: parsed.runbooks ?? [],
        audit: parsed.audit ?? [],
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
      const data = seedData();
      await writeData(data);
      return data;
    }
  }

  return {
    listFlags(filter = {}) {
      return enqueue(async () => {
        const data = await readData();
        return data.flags.filter((flag) => {
          if (filter.environment && flag.environment !== filter.environment) {
            return false;
          }
          if (filter.onlyEnabled === true && !flag.enabled) {
            return false;
          }
          return true;
        });
      });
    },

    getFlag(key) {
      return enqueue(async () => {
        const data = await readData();
        return data.flags.find((flag) => flag.key === key);
      });
    },

    setFlag(key, state) {
      return enqueue(async () => {
        const data = await readData();
        const flag = data.flags.find((item) => item.key === key);
        if (!flag) {
          return undefined;
        }
        flag.enabled = state.enabled;
        flag.rolloutPercentage = state.rolloutPercentage;
        flag.updatedAt = new Date().toISOString();
        await writeData(data);
        return { ...flag };
      });
    },

    listRunbooks(filter = {}) {
      return enqueue(async () => {
        const data = await readData();
        const query = filter.query?.trim().toLowerCase();
        return data.runbooks.filter((runbook) => {
          if (filter.severity && runbook.severity !== filter.severity) {
            return false;
          }
          if (!query) {
            return true;
          }
          const haystack = [
            runbook.title,
            runbook.service,
            runbook.summary,
            ...runbook.mitigationSteps,
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(query);
        });
      });
    },

    appendAudit(entry) {
      return enqueue(async () => {
        const data = await readData();
        data.audit.push(entry);
        await writeData(data);
      });
    },

    listAudit() {
      return enqueue(async () => {
        const data = await readData();
        return data.audit;
      });
    },
  };
}

export const store: FlagStore = createFileStore();
