"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, FileText, MessageSquare, Ticket, X } from "lucide-react";
import type { IncidentSummaryReport } from "@/lib/types";

interface HandoverRcaModalProps {
  open: boolean;
  report: IncidentSummaryReport | null;
  loading: boolean;
  onClose: () => void;
  onPublishTarget: (target: "slack" | "jira") => Promise<string>;
}

export function HandoverRcaModal({
  open,
  report,
  loading,
  onClose,
  onPublishTarget,
}: HandoverRcaModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [publishing, setPublishing] = useState<"slack" | "jira" | null>(null);
  const [publishFeedback, setPublishFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setPublishFeedback(null);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close();
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("close", handleClose);
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  const handleCopy = async () => {
    if (!report) return;
    await navigator.clipboard.writeText(report.markdown_report);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (!report) return;
    const blob = new Blob([report.markdown_report], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.incident_id}-handover-rca.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePublish = async (target: "slack" | "jira") => {
    setPublishing(target);
    setPublishFeedback(null);
    try {
      const msg = await onPublishTarget(target);
      setPublishFeedback({ ok: true, message: msg });
    } catch (err) {
      setPublishFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPublishing(null);
    }
  };

  const sc = report?.scorecard;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="rca-modal-title"
      className="m-auto w-[min(94vw,880px)] max-h-[88vh] rounded-2xl border border-slate-700 bg-[#0B1220] p-0 text-slate-100 shadow-2xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <FileText className="h-5 w-5 text-cyan-400" />
          <div>
            <h1 id="rca-modal-title" className="text-sm font-semibold text-slate-100">
              Post-Incident Handover &amp; RCA Report
            </h1>
            {report && (
              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                {report.incident_id} • {report.service} • Generated{" "}
                {new Date(report.generated_at).toLocaleString()}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {report && (
            <>
              <button
                type="button"
                disabled={publishing !== null}
                onClick={() => void handlePublish("slack")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 hover:text-cyan-200 disabled:opacity-50"
              >
                <MessageSquare className="h-3.5 w-3.5 text-cyan-400" />
                {publishing === "slack" ? "Posting..." : "Push to Slack"}
              </button>
              <button
                type="button"
                disabled={publishing !== null}
                onClick={() => void handlePublish("jira")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 hover:text-cyan-200 disabled:opacity-50"
              >
                <Ticket className="h-3.5 w-3.5 text-cyan-400" />
                {publishing === "jira" ? "Creating..." : "Create Jira Ticket"}
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy MD"}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
              >
                <Download className="h-3.5 w-3.5" />
                Download .md
              </button>
            </>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => dialogRef.current?.close()}
            aria-label="Close RCA modal"
            className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="sre-scroll max-h-[70vh] space-y-4 overflow-y-auto p-5">
        {publishFeedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              publishFeedback.ok
                ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
                : "border-amber-500/40 bg-amber-950/30 text-amber-200"
            }`}
          >
            {publishFeedback.message}
          </div>
        )}

        {loading ? (
          <p className="text-xs text-slate-400">Compiling grounded incident handover report...</p>
        ) : report ? (
          <>
            {/* Live MTTR & Governance Scorecard */}
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  1st Evidence
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-cyan-300">
                  {sc?.time_to_first_evidence_sec !== null &&
                  sc?.time_to_first_evidence_sec !== undefined
                    ? `${sc.time_to_first_evidence_sec} s`
                    : "n/a"}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Total MTTR
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-emerald-300">
                  {sc?.mttr_sec !== null && sc?.mttr_sec !== undefined
                    ? `${sc.mttr_sec} s`
                    : "In progress"}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Gate Compliance
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-emerald-300">
                  {sc?.human_gate_compliance_pct ?? 100}%
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Cited Docs / RBAC Blocks
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                  {report.evidence_cited.length} docs • {sc?.rbac_blocks_count ?? 0} blocks
                </div>
              </div>
            </div>

            <div>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Exportable Markdown Handover
              </h2>
              <pre className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950/90 p-4 font-mono text-xs leading-relaxed text-slate-200">
                {report.markdown_report}
              </pre>
            </div>
          </>
        ) : (
          <p className="text-xs text-rose-300">Unable to load incident summary from backend.</p>
        )}
      </div>
    </dialog>
  );
}
