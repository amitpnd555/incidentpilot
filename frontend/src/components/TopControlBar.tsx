"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  FileText,
  Flame,
  Plug,
  Radio,
  RotateCcw,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import type {
  ActorProfile,
  LiveConnectionStatus,
  TargetServiceHealth,
} from "@/lib/types";

export const ACTOR_PROFILES: ActorProfile[] = [
  {
    name: "Amit Pandey (Lead SRE)",
    role: "SRE_APPROVER",
    label: "Amit Pandey • SRE Approver",
  },
  {
    name: "Priya Sharma (Commander)",
    role: "INCIDENT_COMMANDER",
    label: "Priya Sharma • Incident Commander",
  },
  {
    name: "Dev Intern (Observer)",
    role: "VIEWER",
    label: "Dev Intern • Read-Only Viewer",
  },
];

interface TopControlBarProps {
  incidentId: string;
  targetHealth: TargetServiceHealth;
  connectionStatus: LiveConnectionStatus;
  persistenceMode: string;
  actorProfile: ActorProfile;
  connectedCount: number;
  simulatingOutage: boolean;
  resettingDemo: boolean;
  onChangeActor: (profile: ActorProfile) => void;
  onOpenIntegrations: () => void;
  onSimulateOutage: () => void;
  onResetDemo: () => void;
  onOpenRcaModal: () => void;
}

export function TopControlBar({
  incidentId,
  targetHealth,
  connectionStatus,
  persistenceMode,
  actorProfile,
  connectedCount,
  simulatingOutage,
  resettingDemo,
  onChangeActor,
  onOpenIntegrations,
  onSimulateOutage,
  onResetDemo,
  onOpenRcaModal,
}: TopControlBarProps) {
  const isCritical =
    targetHealth.status === "CRITICAL" ||
    targetHealth.current_version === "v2.14.2";
  const isHealthy =
    targetHealth.status === "HEALTHY" &&
    targetHealth.current_version === "v2.14.1";
  const dbMax = targetHealth.config_flags?.DB_MAX_CONNECTIONS;
  const errRate = targetHealth.metrics?.error_rate_pct;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#080F1D]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        {/* Left: Branding + Live Session Pill */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/20 to-blue-600/20 shadow-[0_0_20px_rgba(6,182,212,0.18)]">
            <ShieldCheck className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-slate-50">
                IncidentPilot
              </h1>
              <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                by OpsBeacon
              </span>
              <span className="hidden rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 font-mono text-[11px] text-slate-300 sm:inline-block">
                {incidentId}
              </span>
              <span
                title="Audit & Incident Persistence Mode"
                className="hidden items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300 xl:inline-flex"
              >
                <Database className="h-3 w-3 text-cyan-400" />
                {persistenceMode === "CLOUD_FIRESTORE" ? "Firestore" : "In-Memory"}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Voice-First Enterprise SRE Investigation &amp; Human-Gated Remediation
            </p>
          </div>
        </div>

        {/* Center: Live Target Microservice Health Badge & Live Status */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
              isCritical
                ? "animate-pulse border-rose-500/60 bg-rose-950/50 text-rose-200 shadow-[0_0_24px_rgba(244,63,94,0.22)]"
                : isHealthy
                ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
                : "border-amber-500/40 bg-amber-950/30 text-amber-200"
            }`}
          >
            {isCritical ? (
              <AlertTriangle className="h-4 w-4 text-rose-400" />
            ) : isHealthy ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <Activity className="h-4 w-4 text-amber-400" />
            )}
            <span className="font-mono font-semibold">
              orders-api:{" "}
              {isCritical
                ? `CRITICAL 500 ${targetHealth.current_version}`
                : isHealthy
                ? `HEALTHY ${targetHealth.current_version}`
                : `${targetHealth.status} ${targetHealth.current_version}`}
            </span>
            {dbMax !== undefined && (
              <span className="hidden border-l border-slate-700/80 pl-2 font-mono text-[11px] text-slate-300 md:inline">
                DB_MAX={dbMax}
              </span>
            )}
            {errRate !== undefined && (
              <span className="hidden border-l border-slate-700/80 pl-2 font-mono text-[11px] text-slate-300 lg:inline">
                5xx={errRate}%
              </span>
            )}
          </div>

          <div
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
              connectionStatus === "CONNECTED"
                ? "border-cyan-500/35 bg-cyan-950/40 text-cyan-300"
                : connectionStatus === "CONNECTING"
                ? "border-amber-500/35 bg-amber-950/40 text-amber-300"
                : "border-rose-500/35 bg-rose-950/40 text-rose-300"
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                connectionStatus === "CONNECTED" ? "animate-pulse text-cyan-400" : ""
              }`}
            />
            <span>Live: {connectionStatus}</span>
          </div>
        </div>

        {/* Right: RBAC Identity Switcher, Demo Controls & Handover Export */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300">
            <UserCheck className="h-3.5 w-3.5 text-cyan-400" />
            <span className="sr-only">Active SRE RBAC Role</span>
            <select
              value={actorProfile.name}
              onChange={(e) => {
                const found = ACTOR_PROFILES.find((p) => p.name === e.target.value);
                if (found) onChangeActor(found);
              }}
              className="cursor-pointer bg-transparent text-[11px] font-medium text-slate-200 focus:outline-none"
            >
              {ACTOR_PROFILES.map((profile) => (
                <option
                  key={profile.name}
                  value={profile.name}
                  className="bg-slate-900 text-slate-200"
                >
                  {profile.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={onSimulateOutage}
            disabled={simulatingOutage || isCritical}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-600/20 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-600/35 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Flame className="h-3.5 w-3.5 text-rose-400" />
            {simulatingOutage
              ? "Deploying v2.14.2..."
              : isCritical
              ? "Outage Active (v2.14.2)"
              : "Simulate Outage (Deploy v2.14.2)"}
          </button>

          <button
            type="button"
            onClick={onResetDemo}
            disabled={resettingDemo}
            title="Restore orders-api v2.14.1 & reset investigation state"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${resettingDemo ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Reset</span>
          </button>

          <button
            type="button"
            onClick={onOpenIntegrations}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-200"
          >
            <Plug className="h-3.5 w-3.5 text-cyan-400" />
            <span>Integrations</span>
            <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              {connectedCount}/5
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenRcaModal}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
          >
            <FileText className="h-3.5 w-3.5 text-cyan-400" />
            Export Handover RCA
          </button>
        </div>
      </div>
    </header>
  );
}
