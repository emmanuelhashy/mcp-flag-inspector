export type Environment = "production" | "staging";

export type Severity = "sev1" | "sev2" | "sev3";

export interface FeatureFlag {
  key: string;
  description: string;
  enabled: boolean;
  rolloutPercentage: number;
  environment: Environment;
  ownerTeam: string;
  updatedAt: string;
}

export interface Runbook {
  id: string;
  title: string;
  severity: Severity;
  service: string;
  relatedFlagKey: string | null;
  summary: string;
  mitigationSteps: string[];
}

export interface FlagState {
  enabled: boolean;
  rolloutPercentage: number;
}

export interface AuditEntry {
  timestamp: string;
  actor: string;
  flagKey: string;
  previousState: FlagState;
  newState: FlagState;
}
