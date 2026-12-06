"use client";

import React from "react";
import {
  AlertCircle,
  BellRing,
  BrainCircuit,
  CheckCircle2,
  CheckSquare,
  Clock,
  Cpu,
  Gauge,
  Loader2,
  ShieldAlert,
  Square,
  Terminal,
} from "lucide-react";
import { BlastRadiusGraph } from "@/components/BlastRadiusGraph";
import type {
  BlastRadiusTopology,
  ChecklistStep,
  Hypothesis,
  ScorecardMetrics,
  TargetServiceHealth,
  ToolCallRecord,
} from "@/lib/types";

interface InvestigationPanelProps {
  hypotheses: Hypothesis[];
  checklist: ChecklistStep[];
  toolCalls: ToolCallRecord[];
  targetHealth: TargetServiceHealth;
  blastRadius: BlastRadiusTopology | null;
  scorecard: ScorecardMetrics | null;
  triggeringAlert: boolean;
  onTriggerAlertWebhook: () => void;
  onSelectCitation: (docId: string) => void;
  onToggleChecklist: (stepId: string, nextCompleted: boolean) => void;
}

export function InvestigationPanel({
  hypotheses,
  checklist,
  toolCalls,
  targetHealth,
  blastRadius,
  scorecard,
  triggeringAlert,
  onTriggerAlertWebhook,
  onSelectCitation,
  onToggleChecklist,
}: InvestigationPanelProps) {
  const confidenceBadge = (conf: Hypothesis["confidence"]) => {
    if (conf === "High") {
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    }
    if (conf === "Medium") {
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    }
    return "border-slate-600/60 bg-slate-800/80 text-slate-300";
  };

  const errRate = targetHealth.metrics?.error_rate_pct ?? 0;
  const p99 = targetHealth.metrics?.p99_latency_ms ?? 42;
  const activePool = targetHealth.metrics?.active_db_connections ?? 12;
  const maxPool = targetHealth.config_flags?.DB_MAX_CONNECTIONS ?? 50;
  const isCritical = targetHealth.status === "CRITICAL" || maxPool === 1;
  const completedCount = checklist.filter((c) => c.completed).length;

  return (
    <section className="flex h-full min-h-[540px] flex-col rounded-2xl border border-slate-800/90 bg-[#0B1220]/90 shadow-xl">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <BrainCircuit className="h-4 w-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-slate-100">
            Investigation Intelligence
          </h2>
        </div>
        <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300">
          {hypotheses.length} Causes • {completedCount}/{checklist.length} Checks
        </span>
      </div>

      <div className="sre-scroll flex-1 space-y-5 overflow-y-auto p-4">
        {/* Live Golden Signals Strip */}
        <div className="grid grid-cols-3 gap-2">
          <div
            className={`rounded-xl border px-3 py-2 ${
              isCritical
                ? "border-rose-500/45 bg-rose-950/30"
                : "border-slate-800 bg-slate-900/70"
            }`}
          >
            <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
              <Gauge className="h-3 w-3 text-cyan-400" />
              5xx Error Rate
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-bold ${
                errRate > 5 ? "text-rose-300" : "text-emerald-300"
              }`}
            >
              {errRate}%
            </div>
          </div>

          <div
            className={`rounded-xl border px-3 py-2 ${
              p99 > 500
                ? "border-rose-500/45 bg-rose-950/30"
                : "border-slate-800 bg-slate-900/70"
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              p99 Latency
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-bold ${
                p99 > 500 ? "text-rose-300" : "text-slate-100"
              }`}
            >
              {p99} ms
            </div>
          </div>

          <div
            className={`rounded-xl border px-3 py-2 ${
              maxPool <= 1
                ? "border-amber-500/50 bg-amber-950/30"
                : "border-slate-800 bg-slate-900/70"
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              DB Pool
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-bold ${
                maxPool <= 1 ? "text-amber-300" : "text-cyan-300"
              }`}
            >
              {activePool}/{maxPool}
            </div>
          </div>
        </div>

        {/* Live Blast Radius & Service Dependency Graph */}
        <BlastRadiusGraph
          targetHealth={targetHealth}
          blastRadius={blastRadius}
          onSelectDoc={(docId) => onSelectCitation(docId)}
        />

        {/* Compact MTTR & Governance Scorecard */}
        {scorecard && (
          <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800/90 bg-slate-900/50 p-2.5 text-center">
            <div>
              <div className="text-[9px] uppercase tracking-wider text-slate-400">
                1st Evidence
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-cyan-300">
                {scorecard.time_to_first_evidence_sec !== null &&
                scorecard.time_to_first_evidence_sec !== undefined
                  ? `${scorecard.time_to_first_evidence_sec}s`
                  : "—"}
              </div>
            </div>
            <div className="border-x border-slate-800">
              <div className="text-[9px] uppercase tracking-wider text-slate-400">
                MTTR
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-300">
                {scorecard.mttr_sec !== null && scorecard.mttr_sec !== undefined
                  ? `${scorecard.mttr_sec}s`
                  : "Active"}
              </div>
            </div>
            <div>
              <div className="text-[9px] uppercase tracking-wider text-slate-400">
                Gate Compliance
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-300">
                {scorecard.human_gate_compliance_pct}%
              </div>
            </div>
          </div>
        )}

        {/* Ranked Root Cause Hypotheses */}
        <div>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Ranked Root Cause Hypotheses
            </h3>
            <span className="text-[11px] text-slate-500">
              Source-grounded &amp; uncertainty-aware
            </span>
          </div>

          {hypotheses.length === 0 ? (
            <div className="space-y-2.5 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-400">
              <p>
                No hypotheses generated yet. Report a symptom by voice/screen, or test
                proactive PagerDuty/Grafana alert auto-triage:
              </p>
              <button
                type="button"
                disabled={triggeringAlert}
                onClick={onTriggerAlertWebhook}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
              >
                <BellRing className="h-3.5 w-3.5 text-amber-400" />
                {triggeringAlert
                  ? "Running Auto-Triage..."
                  : "Simulate Alert Webhook (Auto-Triage)"}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {hypotheses.map((hyp) => (
                <article
                  key={hyp.id}
                  className={`rounded-xl border p-3.5 transition ${
                    hyp.confidence === "High"
                      ? "border-cyan-500/35 bg-gradient-to-br from-slate-900/95 to-cyan-950/20"
                      : "border-slate-800 bg-slate-900/65"
                  }`}
                >
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
                        {hyp.id}
                      </span>
                      <h4 className="text-sm font-semibold text-slate-100">
                        {hyp.title}
                      </h4>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${confidenceBadge(
                        hyp.confidence
                      )}`}
                    >
                      {hyp.confidence} ({hyp.confidence_score}%)
                    </span>
                  </div>

                  {/* Confidence bar */}
                  <div className="mb-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        hyp.confidence === "High"
                          ? "bg-gradient-to-r from-cyan-500 to-emerald-400"
                          : hyp.confidence === "Medium"
                          ? "bg-amber-400"
                          : "bg-slate-500"
                      }`}
                      style={{ width: `${hyp.confidence_score}%` }}
                    />
                  </div>

                  <p className="mb-2.5 text-xs leading-relaxed text-slate-300">
                    {hyp.summary}
                  </p>

                  {hyp.evidence.length > 0 && (
                    <ul className="mb-2.5 space-y-1 text-[11px] text-slate-300">
                      {hyp.evidence.map((ev, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-cyan-400" />
                          <span>{ev}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {hyp.citations.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                        Citations:
                      </span>
                      {hyp.citations.map((cid) => (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => onSelectCitation(cid)}
                          className="cursor-pointer rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-300 transition hover:bg-cyan-500/20"
                        >
                          {cid}
                        </button>
                      ))}
                    </div>
                  )}

                  {hyp.uncertainty_warning && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-950/30 px-2.5 py-2 text-[11px] text-amber-200">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{hyp.uncertainty_warning}</span>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>

        {/* Guided Troubleshooting Checklist (Interactive RB-104 / RB-208) */}
        {checklist.length > 0 && (
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Guided Troubleshooting Checklist
              </h3>
              <span className="font-mono text-[10px] text-cyan-300">
                {completedCount}/{checklist.length} verified
              </span>
            </div>

            <div className="space-y-1.5">
              {checklist.map((step) => (
                <div
                  key={step.id}
                  className={`flex items-start justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs transition ${
                    step.completed
                      ? "border-emerald-500/30 bg-emerald-950/20 text-slate-200"
                      : "border-slate-800 bg-slate-900/55 text-slate-300"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleChecklist(step.id, !step.completed)}
                    className="flex flex-1 cursor-pointer items-start gap-2.5 text-left"
                  >
                    {step.completed ? (
                      <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                    )}
                    <div className="min-w-0">
                      <div
                        className={`font-medium leading-snug ${
                          step.completed ? "text-emerald-100" : "text-slate-200"
                        }`}
                      >
                        {step.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                        <span className="font-mono">{step.id}</span>
                        <span>•</span>
                        <span>{step.notes}</span>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectCitation(step.runbook_id)}
                    className="shrink-0 cursor-pointer rounded border border-slate-700 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 hover:border-cyan-500/40"
                  >
                    {step.runbook_id}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Live Investigation Timeline (Tier 1 & Tier 2 Tool Calls) */}
        <div>
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Live Investigation Timeline
          </h3>

          {toolCalls.length === 0 ? (
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/40 px-3.5 py-3 text-xs text-slate-500">
              Awaiting autonomous Tier 1 diagnostic tool calls...
            </div>
          ) : (
            <div className="space-y-2">
              {toolCalls.map((tc) => {
                const isRunning = tc.status === "running";
                const isTier2 = tc.tier === "TIER_2_HUMAN_GATED";
                return (
                  <div
                    key={tc.id}
                    className={`rounded-xl border px-3 py-2.5 text-xs ${
                      isTier2
                        ? "border-amber-500/35 bg-amber-950/20"
                        : "border-slate-800 bg-slate-900/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                        ) : tc.status === "error" ? (
                          <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
                        ) : (
                          <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        <span className="font-mono font-semibold text-slate-100">
                          {tc.tool_name}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                            isTier2
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-cyan-500/15 text-cyan-300"
                          }`}
                        >
                          {isTier2 ? "Tier 2 Gate" : "Tier 1 Read"}
                        </span>
                      </div>
                      <span className="flex items-center gap-1 font-mono text-[10px] text-slate-500">
                        <Clock className="h-3 w-3" />
                        {tc.duration_ms !== null && tc.duration_ms !== undefined
                          ? `${tc.duration_ms}ms`
                          : "running"}
                      </span>
                    </div>
                    {tc.summary && (
                      <p className="mt-1.5 text-[11px] text-slate-300">{tc.summary}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Target Structured Log Tail */}
        {targetHealth.recent_logs && targetHealth.recent_logs.length > 0 && (
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Terminal className="h-3.5 w-3.5 text-cyan-400" />
              <span>orders-api Live Log Tail</span>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 font-mono text-[10px] leading-relaxed">
              {targetHealth.recent_logs.slice(-5).map((log, i) => (
                <div
                  key={`${log.trace_id}-${i}`}
                  className={`truncate py-0.5 ${
                    log.level === "CRITICAL" || log.level === "ERROR"
                      ? "text-rose-300"
                      : log.level === "WARN"
                      ? "text-amber-300"
                      : "text-slate-400"
                  }`}
                  title={log.message}
                >
                  [{log.level}] {log.endpoint} ({log.status_code}) — {log.message}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
