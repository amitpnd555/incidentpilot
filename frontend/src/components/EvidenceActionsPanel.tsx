"use client";

import React from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  History,
  Lock,
  ShieldAlert,
  ShieldBan,
  X,
  XCircle,
} from "lucide-react";
import type {
  ActorProfile,
  AuditLogEntry,
  KnowledgeDocSummary,
  PendingAction,
} from "@/lib/types";

interface EvidenceActionsPanelProps {
  pendingActions: PendingAction[];
  citedDocIds: string[];
  allDocs: KnowledgeDocSummary[];
  auditLogs: AuditLogEntry[];
  actorProfile: ActorProfile;
  rbacNotice: string | null;
  actionBusyId: string | null;
  onApproveAction: (actionId: string) => void;
  onRejectAction: (actionId: string) => void;
  onOpenDocument: (docId: string) => void;
}

export function EvidenceActionsPanel({
  pendingActions,
  citedDocIds,
  allDocs,
  auditLogs,
  actorProfile,
  rbacNotice,
  actionBusyId,
  onApproveAction,
  onRejectAction,
  onOpenDocument,
}: EvidenceActionsPanelProps) {
  const orderedActions = [...pendingActions].reverse();
  const orderedAudit = [...auditLogs].reverse();
  const isReadOnlyRole = actorProfile.role === "VIEWER";

  return (
    <section className="flex h-full min-h-[540px] flex-col rounded-2xl border border-slate-800/90 bg-[#0B1220]/90 shadow-xl">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-slate-100">
            Evidence, Approval Gate &amp; Audit
          </h2>
        </div>
        <span
          className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${
            isReadOnlyRole
              ? "border-rose-500/40 bg-rose-950/40 text-rose-300"
              : "border-slate-700 bg-slate-900 text-slate-300"
          }`}
        >
          {actorProfile.role}
        </span>
      </div>

      <div className="sre-scroll flex-1 space-y-5 overflow-y-auto p-4">
        {/* RBAC Enforcement Alert */}
        {rbacNotice && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/50 bg-rose-950/40 p-3 text-xs text-rose-200">
            <ShieldBan className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{rbacNotice}</span>
          </div>
        )}

        {/* Tier 2 Human Approval Gate */}
        <div>
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            Human Approval Gate (Tier 2)
          </h3>

          {orderedActions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-3.5 text-xs text-slate-400">
              No production-changing actions queued. IncidentPilot will never modify
              production without explicit RBAC-authorized SRE approval here.
            </div>
          ) : (
            <div className="space-y-3">
              {orderedActions.map((action) => {
                const isPending = action.status === "PENDING_APPROVAL";
                const isApproved = action.status === "APPROVED_EXECUTED";
                const isRejected = action.status === "REJECTED";
                const busy = actionBusyId === action.action_id;

                return (
                  <div
                    key={action.action_id}
                    className={`rounded-xl border p-3.5 transition-all ${
                      isPending
                        ? "border-amber-500/70 bg-gradient-to-br from-amber-950/50 via-rose-950/30 to-slate-900 shadow-[0_0_24px_rgba(245,158,11,0.2)]"
                        : isApproved
                        ? "border-emerald-500/45 bg-emerald-950/25"
                        : "border-slate-700 bg-slate-900/70"
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide ${
                          isPending
                            ? "text-amber-300"
                            : isApproved
                            ? "text-emerald-300"
                            : "text-rose-300"
                        }`}
                      >
                        {isPending ? (
                          <ShieldAlert className="h-4 w-4 text-amber-400" />
                        ) : isApproved ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <XCircle className="h-4 w-4 text-rose-400" />
                        )}
                        {isPending
                          ? "Human Approval Required"
                          : isApproved
                          ? "Approved & Verified"
                          : action.status}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {action.action_id}
                      </span>
                    </div>

                    <div className="mb-2 rounded-lg border border-slate-800/90 bg-slate-950/60 px-2.5 py-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-100">
                          Rollback {action.service} → {action.target_version}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenDocument(action.runbook_id)}
                          className="cursor-pointer rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 hover:bg-cyan-500/20"
                        >
                          {action.runbook_id}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                        {action.reason}
                      </p>
                    </div>

                    {action.verification_detail && (
                      <div className="mb-2 rounded-lg border border-emerald-500/30 bg-emerald-950/35 px-2.5 py-1.5 font-mono text-[10px] text-emerald-200">
                        {action.verification_detail}
                      </div>
                    )}

                    {isPending && (
                      <>
                        {isReadOnlyRole && (
                          <p className="mb-2 text-[10px] text-amber-300">
                            Active role is VIEWER (read-only). Clicking Approve will test
                            Layer 5 RBAC rejection (`403 Forbidden`).
                          </p>
                        )}
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onApproveAction(action.action_id)}
                            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {busy ? "Executing..." : "Approve & Execute"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onRejectAction(action.action_id)}
                            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </button>
                        </div>
                      </>
                    )}

                    {!isPending && action.resolved_by && (
                      <p className="mt-1 text-[10px] text-slate-400">
                        {isRejected ? "Rejected" : "Approved"} by{" "}
                        <span className="font-mono text-slate-200">
                          {action.resolved_by}
                        </span>{" "}
                        at{" "}
                        {action.resolved_at
                          ? new Date(action.resolved_at).toLocaleTimeString()
                          : ""}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Cited & Available Enterprise Knowledge Cards */}
        <div>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
              Enterprise Knowledge Corpus
            </h3>
            <span className="text-[10px] text-cyan-300">
              {citedDocIds.length} cited
            </span>
          </div>

          <div className="space-y-2">
            {allDocs.map((doc) => {
              const isCited = citedDocIds.includes(doc.id);
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => onOpenDocument(doc.id)}
                  className={`group flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                    isCited
                      ? "border-cyan-500/45 bg-cyan-950/25 hover:bg-cyan-950/40"
                      : "border-slate-800 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          isCited
                            ? "bg-cyan-500/20 text-cyan-300"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {doc.id}
                      </span>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500">
                        {doc.type}
                      </span>
                      {isCited && (
                        <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                          CITED
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs font-medium text-slate-200 group-hover:text-cyan-200">
                      {doc.title}
                    </p>
                  </div>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-cyan-300" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Immutable Audit Log */}
        <div>
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <History className="h-3.5 w-3.5 text-slate-400" />
            Immutable Audit Log
          </h3>

          <div className="space-y-1.5">
            {orderedAudit.slice(0, 14).map((entry) => (
              <div
                key={entry.id}
                className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                  entry.tier === "SECURITY_RBAC"
                    ? "border-rose-500/40 bg-rose-950/25"
                    : "border-slate-800/80 bg-slate-950/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`flex items-center gap-1.5 font-mono text-[10px] font-semibold ${
                      entry.tier === "SECURITY_RBAC"
                        ? "text-rose-300"
                        : "text-slate-300"
                    }`}
                  >
                    <ClipboardList
                      className={`h-3 w-3 ${
                        entry.tier === "SECURITY_RBAC"
                          ? "text-rose-400"
                          : "text-cyan-400"
                      }`}
                    />
                    {entry.event_type}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">{entry.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
