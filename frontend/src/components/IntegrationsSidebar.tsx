"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  GitBranch,
  KeyRound,
  MessageSquare,
  Plug,
  Send,
  Ticket,
  Trash2,
  X,
} from "lucide-react";
import type { ConnectorProviderId, ConnectorStatusView } from "@/lib/types";

interface IntegrationsSidebarProps {
  open: boolean;
  backendUrl: string;
  connectors: ConnectorStatusView[];
  onClose: () => void;
  onConnect: (provider: ConnectorProviderId, payload: Record<string, string>) => Promise<void>;
  onDisconnect: (provider: ConnectorProviderId) => Promise<void>;
  onSendSampleOtel: () => Promise<void>;
}

export function IntegrationsSidebar({
  open,
  backendUrl,
  connectors,
  onClose,
  onConnect,
  onDisconnect,
  onSendSampleOtel,
}: IntegrationsSidebarProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedOtel, setCopiedOtel] = useState(false);

  // GitHub form state
  const [ghRepo, setGhRepo] = useState("");
  const [ghBranch, setGhBranch] = useState("main");
  const [ghToken, setGhToken] = useState("");

  // Jira form state
  const [jiraUrl, setJiraUrl] = useState("");
  const [jiraEmail, setJiraEmail] = useState("");
  const [jiraToken, setJiraToken] = useState("");
  const [jiraProject, setJiraProject] = useState("");

  // Confluence form state
  const [confUrl, setConfUrl] = useState("");
  const [confEmail, setConfEmail] = useState("");
  const [confToken, setConfToken] = useState("");
  const [confSpace, setConfSpace] = useState("");

  // OpenTelemetry form state
  const [otelQueryUrl, setOtelQueryUrl] = useState("");
  const [otelBearer, setOtelBearer] = useState("");

  // Slack / Webhook form state
  const [slackWebhookUrl, setSlackWebhookUrl] = useState("");
  const [slackChannel, setSlackChannel] = useState("#ops-orders-alerts");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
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

  const getConn = (pid: ConnectorProviderId) =>
    connectors.find((c) => c.provider === pid);

  const handleConnectClick = async (
    provider: ConnectorProviderId,
    payload: Record<string, string>
  ) => {
    setBusyProvider(provider);
    setErrorMsg(null);
    try {
      await onConnect(provider, payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDisconnectClick = async (provider: ConnectorProviderId) => {
    setBusyProvider(provider);
    setErrorMsg(null);
    try {
      await onDisconnect(provider);
    } finally {
      setBusyProvider(null);
    }
  };

  const otelConn = getConn("otel");
  const otelToken = String(otelConn?.config_masked?.ingest_token || "");
  const otelCount = Number(otelConn?.config_masked?.ingested_log_count || 0);
  const otelWebhookUrl = `${backendUrl}/api/webhooks/otel/logs`;

  const copyOtelSnippet = async () => {
    const snippet = `curl -X POST "${otelWebhookUrl}" -H "Content-Type: application/json" -H "X-OTel-Token: ${otelToken}" -d '{"service":"payments-api","level":"ERROR","message":"Upstream timeout 502"}'`;
    await navigator.clipboard.writeText(snippet);
    setCopiedOtel(true);
    setTimeout(() => setCopiedOtel(false), 2000);
  };

  const ghConn = getConn("github");
  const jiraConn = getConn("jira");
  const confConn = getConn("confluence");
  const slackConn = getConn("slack");

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="integrations-sidebar-title"
      className="my-0 mr-0 ml-auto h-screen max-h-screen w-[min(95vw,460px)] border-l border-slate-700/80 bg-[#09101E] p-0 text-slate-100 shadow-2xl"
    >
      <div className="flex h-full flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Plug className="h-5 w-5 text-cyan-400" />
            <div>
              <h1 id="integrations-sidebar-title" className="text-sm font-semibold text-slate-100">
                Pluggable Enterprise Connectors
              </h1>
              <p className="text-[11px] text-slate-400">
                Connect by API token or webhook at runtime — zero hardcoded setup
              </p>
            </div>
          </div>

          <button
            type="button"
            autoFocus
            onClick={() => dialogRef.current?.close()}
            aria-label="Close integrations sidebar"
            className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="sre-scroll flex-1 space-y-4 overflow-y-auto p-4">
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/50 bg-rose-950/40 px-3 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* 1. OpenTelemetry Logs */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-cyan-400" />
                <h2 className="text-xs font-semibold text-slate-100">
                  OpenTelemetry Logs (OTLP / Pull)
                </h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  otelConn?.connected
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {otelConn?.connected ? `Active (${otelCount} logs)` : "Standby"}
              </span>
            </div>
            <p className="mb-2.5 text-[11px] text-slate-400">
              Point any OTel Collector (`otlphttp`) or Fluent Bit to push logs, or add an
              optional Loki/OTel query endpoint.
            </p>

            <div className="mb-2.5 rounded-xl border border-slate-800 bg-slate-950/80 p-2.5 font-mono text-[10px] text-slate-300">
              <div className="truncate">POST {otelWebhookUrl}</div>
              <div className="mt-1 truncate text-cyan-300">
                X-OTel-Token: {otelToken || "(auto-generated)"}
              </div>
            </div>

            <div className="mb-2.5 flex gap-2">
              <button
                type="button"
                onClick={copyOtelSnippet}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                {copiedOtel ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedOtel ? "Copied curl" : "Copy OTel curl"}
              </button>
              <button
                type="button"
                onClick={() => void onSendSampleOtel()}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
              >
                <Send className="h-3.5 w-3.5" />
                Send Sample OTel
              </button>
            </div>

            <div className="space-y-2 border-t border-slate-800/80 pt-2.5">
              <input
                type="url"
                value={otelQueryUrl}
                onChange={(e) => setOtelQueryUrl(e.target.value)}
                placeholder="Optional Pull Query URL (e.g. https://loki.internal/loki/api/v1/query)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <input
                type="password"
                value={otelBearer}
                onChange={(e) => setOtelBearer(e.target.value)}
                placeholder="Optional Bearer Token for Pull Endpoint"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyProvider === "otel"}
                  onClick={() =>
                    void handleConnectClick("otel", {
                      mode: otelQueryUrl ? "pull" : "push",
                      query_url: otelQueryUrl,
                      bearer_token: otelBearer,
                    })
                  }
                  className="flex-1 cursor-pointer rounded-lg border border-cyan-500/40 bg-cyan-600/25 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-600/40 disabled:opacity-50"
                >
                  {busyProvider === "otel" ? "Testing..." : "Enable / Save OTel"}
                </button>
                {otelConn?.connected && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectClick("otel")}
                    aria-label="Disconnect OpenTelemetry"
                    className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 2. GitHub Connector */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-cyan-400" />
                <h2 className="text-xs font-semibold text-slate-100">GitHub (Commits &amp; CI)</h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  ghConn?.connected
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {ghConn?.connected ? "Connected" : "Not Connected"}
              </span>
            </div>
            {ghConn?.connected && ghConn.summary && (
              <p className="mb-2 flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                {ghConn.summary}
              </p>
            )}
            <div className="space-y-2">
              <input
                type="text"
                value={ghRepo}
                onChange={(e) => setGhRepo(e.target.value)}
                placeholder="owner/repo or https://github.com/owner/repo"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={ghBranch}
                  onChange={(e) => setGhBranch(e.target.value)}
                  placeholder="Branch (main)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <input
                  type="password"
                  value={ghToken}
                  onChange={(e) => setGhToken(e.target.value)}
                  placeholder="PAT (optional for public)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyProvider === "github"}
                  onClick={() =>
                    void handleConnectClick("github", {
                      owner_repo: ghRepo,
                      branch: ghBranch,
                      token: ghToken,
                    })
                  }
                  className="flex-1 cursor-pointer rounded-lg border border-cyan-500/40 bg-cyan-600/25 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-600/40 disabled:opacity-50"
                >
                  {busyProvider === "github" ? "Testing..." : "Test & Connect GitHub"}
                </button>
                {ghConn?.connected && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectClick("github")}
                    aria-label="Disconnect GitHub"
                    className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 3. Jira Connector */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Ticket className="h-4 w-4 text-cyan-400" />
                <h2 className="text-xs font-semibold text-slate-100">Jira (Incident &amp; Change Tickets)</h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  jiraConn?.connected
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {jiraConn?.connected ? "Connected" : "Not Connected"}
              </span>
            </div>
            {jiraConn?.connected && jiraConn.summary && (
              <p className="mb-2 flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                {jiraConn.summary}
              </p>
            )}
            <div className="space-y-2">
              <input
                type="url"
                value={jiraUrl}
                onChange={(e) => setJiraUrl(e.target.value)}
                placeholder="https://your-org.atlassian.net"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="email"
                  value={jiraEmail}
                  onChange={(e) => setJiraEmail(e.target.value)}
                  placeholder="Atlassian Email"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={jiraProject}
                  onChange={(e) => setJiraProject(e.target.value)}
                  placeholder="Project Key (OPS)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <input
                type="password"
                value={jiraToken}
                onChange={(e) => setJiraToken(e.target.value)}
                placeholder="Jira API Token"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyProvider === "jira"}
                  onClick={() =>
                    void handleConnectClick("jira", {
                      base_url: jiraUrl,
                      email: jiraEmail,
                      api_token: jiraToken,
                      project_key: jiraProject,
                    })
                  }
                  className="flex-1 cursor-pointer rounded-lg border border-cyan-500/40 bg-cyan-600/25 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-600/40 disabled:opacity-50"
                >
                  {busyProvider === "jira" ? "Testing..." : "Test & Connect Jira"}
                </button>
                {jiraConn?.connected && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectClick("jira")}
                    aria-label="Disconnect Jira"
                    className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 4. Confluence Connector */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-cyan-400" />
                <h2 className="text-xs font-semibold text-slate-100">Confluence (Runbooks &amp; RCAs)</h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  confConn?.connected
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {confConn?.connected ? "Connected" : "Not Connected"}
              </span>
            </div>
            {confConn?.connected && confConn.summary && (
              <p className="mb-2 flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                {confConn.summary}
              </p>
            )}
            <div className="space-y-2">
              <input
                type="url"
                value={confUrl}
                onChange={(e) => setConfUrl(e.target.value)}
                placeholder="https://your-org.atlassian.net/wiki"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="email"
                  value={confEmail}
                  onChange={(e) => setConfEmail(e.target.value)}
                  placeholder="Atlassian Email"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={confSpace}
                  onChange={(e) => setConfSpace(e.target.value)}
                  placeholder="Space Key (SRE)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <input
                type="password"
                value={confToken}
                onChange={(e) => setConfToken(e.target.value)}
                placeholder="Confluence API Token"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyProvider === "confluence"}
                  onClick={() =>
                    void handleConnectClick("confluence", {
                      base_url: confUrl,
                      email: confEmail,
                      api_token: confToken,
                      space_key: confSpace,
                    })
                  }
                  className="flex-1 cursor-pointer rounded-lg border border-cyan-500/40 bg-cyan-600/25 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-600/40 disabled:opacity-50"
                >
                  {busyProvider === "confluence" ? "Testing..." : "Test & Connect Confluence"}
                </button>
                {confConn?.connected && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectClick("confluence")}
                    aria-label="Disconnect Confluence"
                    className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 5. Slack / Teams / Discord Webhook Connector */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-cyan-400" />
                <h2 className="text-xs font-semibold text-slate-100">
                  Slack / Teams Webhook (RCA Handover)
                </h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  slackConn?.connected
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {slackConn?.connected ? "Connected" : "Not Connected"}
              </span>
            </div>
            {slackConn?.connected && slackConn.summary && (
              <p className="mb-2 flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                {slackConn.summary}
              </p>
            )}
            <div className="space-y-2">
              <input
                type="url"
                value={slackWebhookUrl}
                onChange={(e) => setSlackWebhookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <input
                type="text"
                value={slackChannel}
                onChange={(e) => setSlackChannel(e.target.value)}
                placeholder="Channel (#ops-orders-alerts)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyProvider === "slack"}
                  onClick={() =>
                    void handleConnectClick("slack", {
                      webhook_url: slackWebhookUrl,
                      channel: slackChannel,
                    })
                  }
                  className="flex-1 cursor-pointer rounded-lg border border-cyan-500/40 bg-cyan-600/25 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-600/40 disabled:opacity-50"
                >
                  {busyProvider === "slack" ? "Saving..." : "Connect Webhook"}
                </button>
                {slackConn?.connected && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectClick("slack")}
                    aria-label="Disconnect Slack Webhook"
                    className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-400">
            <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
            <span>
              Tokens stay in backend runtime memory only and are masked in UI responses.
              Connected tools are queried automatically during Tier 1 investigation.
            </span>
          </div>
        </div>
      </div>
    </dialog>
  );
}
