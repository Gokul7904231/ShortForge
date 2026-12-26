/**
 * Per-agent observability contracts.
 *
 * Claims never exceed evidence: every rate/latency is nullable and rendered as
 * UNMEASURED / NO_DATA until real runs or eval receipts exist.
 */

export type AgentObservabilityWindow = "24h" | "7d";

export type AgentRunStatus = "RUNNING" | "SUCCEEDED" | "FAILED";

export const KNOWN_AGENT_IDS = [
  "floor00-analyst",
  "floor01-strategy",
  "floor02-scripting",
  "script-agent",
  "quiz-corrector-agent",
  "floor03-image-resolver",
  "floor04-tts",
  "floor05-timeline",
  "floor06-rendering",
  "ControlPlaneRenderBridge",
  "F06-render-dispatch",
  "F07-verifier",
] as const;

export type KnownAgentId = (typeof KNOWN_AGENT_IDS)[number];

export interface AgentRunError {
  name: string;
  message: string;
  errorCode?: string;
}

export interface AgentRunRecord {
  id: string;
  runId: string;
  agentId: string;
  missionId?: string;
  jobId?: string;
  floorId?: string;
  taskId?: string;
  operation?: string;
  status: AgentRunStatus;
  attempt: number;
  maxAttempts: number;
  startedAt: string;
  completedAt?: string;
  latencyMs?: number;
  input?: unknown;
  output?: unknown;
  evidence?: Record<string, unknown>;
  error?: AgentRunError | null;
  evalReceiptId?: string;
}

export interface AgentEvalCheck {
  name: string;
  passed: boolean;
  detail: string;
  evidence?: unknown;
}

export interface AgentEvalReceipt {
  id: string;
  receiptId: string;
  runId: string;
  agentId: string;
  missionId?: string;
  jobId?: string;
  evaluatorVersion: string;
  verdict: "PASS" | "FAIL";
  score: number;
  checks: AgentEvalCheck[];
  failures: string[];
  evaluatedAt: string;
  latencyMs?: number;
  evidenceDigest?: string;
}

export interface AgentScorecard {
  agentId: string;
  window: AgentObservabilityWindow;
  totalRuns: number;
  succeededRuns: number;
  failedRuns: number;
  successRatePct: number | null;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  evalCount: number;
  evalPassCount: number;
  evalFailCount: number;
  evalPassRatePct: number | null;
  retries: number;
  latestVerdict: "PASS" | "FAIL" | "NO_DATA";
  status: "HEALTHY" | "DEGRADED" | "FAILING" | "NO_DATA";
  lastRunAt: string | null;
}

export interface AgentObservabilityKpis {
  totalRuns: number;
  succeededRuns: number;
  failedRuns: number;
  successRatePct: number | null;
  evalCount: number;
  evalPassRatePct: number | null;
  avgLatencyMs: number | null;
  activeAgents: number;
  missions: number;
}

export interface AgentObservabilitySummary {
  window: AgentObservabilityWindow;
  generatedAt: string;
  dataSource: "mongodb" | "memory";
  kpis: AgentObservabilityKpis;
  scorecards: AgentScorecard[];
  recentRuns: AgentRunRecord[];
  recentEvals: AgentEvalReceipt[];
}

export interface MissionTraceEntry {
  runId: string;
  agentId: string;
  status: AgentRunStatus;
  attempt: number;
  startedAt: string;
  completedAt?: string;
  latencyMs?: number;
  evalVerdict?: "PASS" | "FAIL";
  error?: string;
}

export interface MissionTraceView {
  missionId: string;
  generatedAt: string;
  dataSource: "mongodb" | "memory";
  totalRuns: number;
  totalEvals: number;
  failedRuns: number;
  agents: string[];
  durationMs: number | null;
  runs: AgentRunRecord[];
  evals: AgentEvalReceipt[];
  timeline: MissionTraceEntry[];
}

export interface AgentSnapshot {
  agentId: string;
  window: AgentObservabilityWindow;
  generatedAt: string;
  dataSource: "mongodb" | "memory";
  scorecard: AgentScorecard;
  runs: AgentRunRecord[];
  evals: AgentEvalReceipt[];
}
