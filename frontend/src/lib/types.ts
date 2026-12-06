export type ConfidenceLevel = "High" | "Medium" | "Low";

export type ActorRole = "SRE_APPROVER" | "INCIDENT_COMMANDER" | "VIEWER";

export interface ActorProfile {
  name: string;
  role: ActorRole;
  label: string;
}

export interface TranscriptEntry {
  id: string;
  speaker: "engineer" | "agent" | "system";
  text: string;
  timestamp: string;
  is_final: boolean;
}

export interface ToolCallRecord {
  id: string;
  tool_name: string;
  tier: "TIER_1_READ_ONLY" | "TIER_2_HUMAN_GATED";
  arguments: Record<string, unknown>;
  status: "running" | "completed" | "queued" | "error";
  summary: string;
  citations: string[];
  started_at: string;
  duration_ms?: number | null;
}

export interface ChecklistStep {
  id: string;
  title: string;
  runbook_id: string;
  tier: "TIER_1_READ_ONLY" | "TIER_2_HUMAN_GATE" | "MANUAL_SRE";
  completed: boolean;
  completed_by?: string | null;
  completed_at?: string | null;
  notes: string;
}

export interface Hypothesis {
  id: string;
  title: string;
  confidence: ConfidenceLevel;
  confidence_score: number;
  summary: string;
  evidence: string[];
  citations: string[];
  uncertainty_warning?: string | null;
}

export interface PendingAction {
  action_id: string;
  action_type: string;
  service: string;
  target_version: string;
  reason: string;
  runbook_id: string;
  status: "PENDING_APPROVAL" | "APPROVED_EXECUTED" | "REJECTED" | "FAILED";
  created_at: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
  verification_status?: string | null;
  verification_detail?: string | null;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  tier: "SYSTEM" | "TIER_1_READ_ONLY" | "TIER_2_HUMAN_GATE" | "SECURITY_RBAC";
  event_type: string;
  summary: string;
  status: string;
  details?: Record<string, unknown>;
}

export interface ServiceLogLine {
  timestamp: string;
  level: string;
  service: string;
  version: string;
  endpoint: string;
  status_code: number;
  trace_id: string;
  message: string;
}

export interface TargetServiceHealth {
  service?: string;
  status: "HEALTHY" | "CRITICAL" | "UNREACHABLE" | string;
  current_version: string;
  config_flags?: {
    DB_MAX_CONNECTIONS?: number;
    WORKER_CONCURRENCY?: number;
  };
  metrics?: {
    error_rate_pct?: number;
    p99_latency_ms?: number;
    active_db_connections?: number;
    total_requests?: number;
    failed_requests?: number;
  };
  recent_logs?: ServiceLogLine[];
  error?: string;
}

export interface KnowledgeDocSummary {
  id: string;
  title: string;
  type: string;
  service: string;
  last_updated: string;
  relative_path: string;
}

export interface KnowledgeDocFull extends KnowledgeDocSummary {
  filename: string;
  content: string;
  metadata: Record<string, unknown>;
}

export type BlastNodeStatus =
  | "HEALTHY"
  | "IMPACTED"
  | "CRITICAL"
  | "ISOLATED"
  | "UNKNOWN";

export interface BlastRadiusNode {
  name: string;
  sublabel: string;
  status: BlastNodeStatus;
}

export interface BlastRadiusTopology {
  service: string;
  version: string;
  core_status: BlastNodeStatus;
  core_sublabel: string;
  source_doc?: string | null;
  upstream: BlastRadiusNode[];
  downstream: BlastRadiusNode[];
}

export interface ScorecardMetrics {
  outage_detected_at?: string | null;
  first_evidence_at?: string | null;
  first_hypothesis_at?: string | null;
  human_approved_at?: string | null;
  recovered_at?: string | null;
  time_to_first_evidence_sec?: number | null;
  time_to_root_cause_sec?: number | null;
  mttr_sec?: number | null;
  tier1_checks_executed: number;
  tier2_actions_queued: number;
  human_gate_compliance_pct: number;
  cited_sources_count: number;
  rbac_blocks_count: number;
}

export interface IncidentSummaryReport {
  incident_id: string;
  service: string;
  generated_at: string;
  persistence_mode?: string;
  scorecard?: ScorecardMetrics;
  current_runtime: TargetServiceHealth;
  root_cause: Hypothesis | null;
  hypotheses: Hypothesis[];
  checklist?: ChecklistStep[];
  evidence_cited: string[];
  human_approved_actions: PendingAction[];
  timeline: AuditLogEntry[];
  markdown_report: string;
}

export type LiveConnectionStatus =
  | "DISCONNECTED"
  | "CONNECTING"
  | "CONNECTED"
  | "CREDENTIALS_MISSING"
  | "ERROR";

export type ConnectorProviderId = "github" | "jira" | "confluence" | "otel" | "slack";

export interface ConnectorStatusView {
  provider: ConnectorProviderId;
  name: string;
  connected: boolean;
  auth_method: string;
  summary: string;
  last_checked?: string | null;
  last_error?: string | null;
  config_masked: Record<string, unknown>;
}
