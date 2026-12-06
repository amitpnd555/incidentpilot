"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { EvidenceActionsPanel } from "@/components/EvidenceActionsPanel";
import { HandoverRcaModal } from "@/components/HandoverRcaModal";
import { IntegrationsSidebar } from "@/components/IntegrationsSidebar";
import { InvestigationPanel } from "@/components/InvestigationPanel";
import { KnowledgeDrawer } from "@/components/KnowledgeDrawer";
import { ACTOR_PROFILES, TopControlBar } from "@/components/TopControlBar";
import { VoiceTranscriptPanel } from "@/components/VoiceTranscriptPanel";
import { LiveAudioEngine } from "@/lib/audioEngine";
import { ScreenShareCapturer } from "@/lib/screenShare";
import type {
  ActorProfile,
  AuditLogEntry,
  BlastRadiusTopology,
  ChecklistStep,
  ConnectorProviderId,
  ConnectorStatusView,
  Hypothesis,
  IncidentSummaryReport,
  KnowledgeDocFull,
  KnowledgeDocSummary,
  LiveConnectionStatus,
  PendingAction,
  ScorecardMetrics,
  TargetServiceHealth,
  ToolCallRecord,
  TranscriptEntry,
} from "@/lib/types";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";
const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8000/ws/live";
const ORDERS_API_URL =
  process.env.NEXT_PUBLIC_ORDERS_API_URL || "http://localhost:8001";

export default function IncidentPilotConsolePage() {
  const [incidentId, setIncidentId] = useState("INC-2026-LIVE-001");
  const [connectionStatus, setConnectionStatus] =
    useState<LiveConnectionStatus>("CONNECTING");
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [persistenceMode, setPersistenceMode] = useState("IN_MEMORY");
  const [languageMode, setLanguageMode] = useState("Auto (English + Hinglish)");
  const [actorProfile, setActorProfile] = useState<ActorProfile>(ACTOR_PROFILES[0]);
  const [rbacNotice, setRbacNotice] = useState<string | null>(null);

  const [targetHealth, setTargetHealth] = useState<TargetServiceHealth>({
    service: "orders-api",
    status: "HEALTHY",
    current_version: "v2.14.1",
    config_flags: { DB_MAX_CONNECTIONS: 50 },
    metrics: { error_rate_pct: 0.02, p99_latency_ms: 42, active_db_connections: 12 },
  });

  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [toolCalls, setToolCalls] = useState<ToolCallRecord[]>([]);
  const [hypotheses, setHypotheses] = useState<Hypothesis[]>([]);
  const [checklist, setChecklist] = useState<ChecklistStep[]>([]);
  const [citedDocIds, setCitedDocIds] = useState<string[]>([]);
  const [pendingActions, setPendingActions] = useState<PendingAction[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [allDocs, setAllDocs] = useState<KnowledgeDocSummary[]>([]);

  const [micActive, setMicActive] = useState(false);
  const [pttActive, setPttActive] = useState(false);
  const [screenShareActive, setScreenShareActive] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenFrameCount, setScreenFrameCount] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [agentLevel, setAgentLevel] = useState(0);
  const [isAgentSpeaking, setIsAgentSpeaking] = useState(false);

  const [simulatingOutage, setSimulatingOutage] = useState(false);
  const [triggeringAlert, setTriggeringAlert] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<ScorecardMetrics | null>(null);
  const [blastRadius, setBlastRadius] = useState<BlastRadiusTopology | null>(null);

  const [drawerDoc, setDrawerDoc] = useState<KnowledgeDocFull | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);

  const [rcaOpen, setRcaOpen] = useState(false);
  const [rcaLoading, setRcaLoading] = useState(false);
  const [rcaReport, setRcaReport] = useState<IncidentSummaryReport | null>(null);

  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const [connectors, setConnectors] = useState<ConnectorStatusView[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<LiveAudioEngine | null>(null);
  const screenRef = useRef<ScreenShareCapturer | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micActiveRef = useRef(false);
  const pttActiveRef = useRef(false);

  useEffect(() => {
    micActiveRef.current = micActive;
  }, [micActive]);

  useEffect(() => {
    pttActiveRef.current = pttActive;
  }, [pttActive]);

  const applySnapshot = useCallback((st: Record<string, unknown>) => {
    setIncidentId((st.incident_id as string) || "INC-2026-LIVE-001");
    setPersistenceMode((st.persistence_mode as string) || "IN_MEMORY");
    setLanguageMode((st.language_mode as string) || "Auto (English + Hinglish)");
    setTranscripts((st.transcripts as TranscriptEntry[]) || []);
    setToolCalls((st.tool_calls as ToolCallRecord[]) || []);
    setHypotheses((st.hypotheses as Hypothesis[]) || []);
    setChecklist((st.checklist as ChecklistStep[]) || []);
    setCitedDocIds((st.cited_doc_ids as string[]) || []);
    setPendingActions((st.pending_actions as PendingAction[]) || []);
    setAuditLogs((st.audit_logs as AuditLogEntry[]) || []);
    setScorecard((st.scorecard as ScorecardMetrics) || null);
    setBlastRadius((st.blast_radius as BlastRadiusTopology) || null);
  }, []);

  const fetchInitialData = useCallback(async () => {
    try {
      const [statusRes, kbRes, connRes] = await Promise.all([
        fetch(`${BACKEND_URL}/api/status`),
        fetch(`${BACKEND_URL}/api/kb`),
        fetch(`${BACKEND_URL}/api/connectors`),
      ]);
      if (statusRes.ok) {
        const data = await statusRes.json();
        if (data.target_health) setTargetHealth(data.target_health);
        if (data.persistence_mode) setPersistenceMode(data.persistence_mode);
        if (data.incident) applySnapshot(data.incident);
      }
      if (kbRes.ok) {
        const kbData = await kbRes.json();
        setAllDocs(kbData.documents || []);
      }
      if (connRes.ok) {
        const connData = await connRes.json();
        setConnectors(connData.connectors || []);
      }
    } catch {
      // Initial poll failure handled gracefully; WS/retry will recover
    }
  }, [applySnapshot]);

  const connectWebSocket = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      return;
    }

    setConnectionStatus("CONNECTING");
    const ws = new WebSocket(WS_URL);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => {
      setSessionNotice(null);
    };

    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        setIsAgentSpeaking(true);
        audioRef.current?.enqueuePlayback(event.data, (lvl) => {
          setAgentLevel(lvl);
          if (lvl === 0 && !audioRef.current?.isPlaying) {
            setIsAgentSpeaking(false);
          }
        });
        return;
      }

      if (typeof event.data !== "string") return;
      try {
        const msg = JSON.parse(event.data);
        switch (msg.type) {
          case "initial_state": {
            if (msg.state) applySnapshot(msg.state);
            break;
          }
          case "session_status": {
            const st = msg.status as LiveConnectionStatus;
            setConnectionStatus(st);
            setSessionNotice(msg.message || null);
            break;
          }
          case "language_mode": {
            if (msg.language) setLanguageMode(msg.language);
            break;
          }
          case "transcript": {
            const entry = msg.entry as TranscriptEntry;
            setTranscripts((prev) => {
              const idx = prev.findIndex((t) => t.id === entry.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = entry;
                return next;
              }
              return [...prev, entry];
            });
            break;
          }
          case "tool_call": {
            const tc = msg.tool_call as ToolCallRecord;
            setToolCalls((prev) => [...prev, tc]);
            break;
          }
          case "tool_result": {
            const tc = msg.tool_call as ToolCallRecord;
            setToolCalls((prev) => {
              const idx = prev.findIndex((item) => item.id === tc.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = tc;
                return next;
              }
              return [...prev, tc];
            });
            break;
          }
          case "hypotheses": {
            setHypotheses(msg.hypotheses || []);
            break;
          }
          case "checklist_updated": {
            setChecklist(msg.checklist || []);
            break;
          }
          case "evidence_cited": {
            setCitedDocIds(msg.cited_doc_ids || []);
            break;
          }
          case "approval_required": {
            const act = msg.action as PendingAction;
            setPendingActions((prev) => {
              const exists = prev.some((a) => a.action_id === act.action_id);
              return exists
                ? prev.map((a) => (a.action_id === act.action_id ? act : a))
                : [...prev, act];
            });
            break;
          }
          case "action_updated": {
            const act = msg.action as PendingAction;
            setPendingActions((prev) =>
              prev.map((a) => (a.action_id === act.action_id ? act : a))
            );
            break;
          }
          case "audit_log": {
            const entry = msg.entry as AuditLogEntry;
            setAuditLogs((prev) =>
              prev.some((e) => e.id === entry.id) ? prev : [...prev, entry]
            );
            break;
          }
          case "service_health": {
            if (msg.health) setTargetHealth(msg.health);
            break;
          }
          case "video_frame_ack": {
            if (typeof msg.count === "number") {
              setScreenFrameCount(msg.count);
            }
            break;
          }
          case "connectors_updated": {
            if (Array.isArray(msg.connectors)) {
              setConnectors(msg.connectors);
            }
            break;
          }
          case "scorecard_updated": {
            if (msg.scorecard) {
              setScorecard(msg.scorecard as ScorecardMetrics);
            }
            break;
          }
          case "blast_radius_updated": {
            if (msg.blast_radius) {
              setBlastRadius(msg.blast_radius as BlastRadiusTopology);
            }
            break;
          }
          case "interrupted": {
            audioRef.current?.flushPlayback(() => setAgentLevel(0));
            setIsAgentSpeaking(false);
            break;
          }
          case "turn_complete": {
            setTimeout(() => {
              if (!audioRef.current?.isPlaying) {
                setIsAgentSpeaking(false);
                setAgentLevel(0);
              }
            }, 350);
            break;
          }
          default:
            break;
        }
      } catch {
        // Ignore malformed JSON frames
      }
    };

    ws.onclose = () => {
      setConnectionStatus("DISCONNECTED");
      reconnectTimerRef.current = setTimeout(() => {
        connectWebSocket();
      }, 3000);
    };

    ws.onerror = () => {
      setConnectionStatus("ERROR");
    };
  }, [applySnapshot]);

  useEffect(() => {
    audioRef.current = new LiveAudioEngine();
    screenRef.current = new ScreenShareCapturer();
    void fetchInitialData();
    connectWebSocket();

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${ORDERS_API_URL}/admin/status`);
        if (res.ok) {
          const health = await res.json();
          setTargetHealth(health);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 4000);

    return () => {
      clearInterval(interval);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      audioRef.current?.dispose();
      screenRef.current?.stop();
    };
  }, [connectWebSocket, fetchInitialData]);

  const startMicCapture = async () => {
    if (!audioRef.current) return;
    await audioRef.current.startCapture(
      (pcmBuffer) => {
        if (
          wsRef.current &&
          wsRef.current.readyState === WebSocket.OPEN &&
          (micActiveRef.current || pttActiveRef.current)
        ) {
          wsRef.current.send(pcmBuffer);
        }
      },
      (lvl) => {
        setMicLevel(lvl);
        if (lvl > 0.28 && audioRef.current?.isPlaying) {
          audioRef.current.flushPlayback(() => setAgentLevel(0));
          setIsAgentSpeaking(false);
        }
      }
    );
  };

  const handleToggleLiveMic = async () => {
    if (micActive) {
      setMicActive(false);
      setMicLevel(0);
      audioRef.current?.stopCapture();
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "audio_end" }));
      }
      return;
    }

    try {
      setMicActive(true);
      micActiveRef.current = true;
      await startMicCapture();
    } catch (err) {
      setMicActive(false);
      micActiveRef.current = false;
      setSessionNotice(
        `Microphone access failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleToggleScreenShare = async () => {
    if (screenShareActive) {
      screenRef.current?.stop();
      setScreenShareActive(false);
      setScreenStream(null);
      setScreenFrameCount(0);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "screen_share_status", active: false }));
      }
      return;
    }

    if (!screenRef.current) return;
    try {
      setScreenFrameCount(0);
      const stream = await screenRef.current.start(
        (base64Jpeg) => {
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: "video_frame",
                data: base64Jpeg,
                mime_type: "image/jpeg",
              })
            );
          }
        },
        () => {
          setScreenShareActive(false);
          setScreenStream(null);
          setScreenFrameCount(0);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: "screen_share_status", active: false }));
          }
        },
        1500
      );
      setScreenStream(stream);
      setScreenShareActive(true);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "screen_share_status", active: true }));
      }
    } catch (err) {
      setScreenShareActive(false);
      setScreenStream(null);
      setSessionNotice(
        `Screen share cancelled or unavailable: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  const handlePttStart = async () => {
    if (micActive) return;
    try {
      audioRef.current?.flushPlayback(() => setAgentLevel(0));
      setIsAgentSpeaking(false);
      setPttActive(true);
      pttActiveRef.current = true;
      await startMicCapture();
    } catch (err) {
      setPttActive(false);
      pttActiveRef.current = false;
      setSessionNotice(
        `Microphone access failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handlePttEnd = () => {
    if (!pttActive) return;
    setPttActive(false);
    pttActiveRef.current = false;
    setMicLevel(0);
    if (!micActive) {
      audioRef.current?.stopCapture();
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "audio_end" }));
    }
  };

  const handleInterruptAudio = () => {
    audioRef.current?.flushPlayback(() => setAgentLevel(0));
    setIsAgentSpeaking(false);
  };

  const handleChangeLanguage = (language: string) => {
    setLanguageMode(language);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "set_language", language }));
    }
  };

  const handleSendText = (text: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      audioRef.current?.flushPlayback(() => setAgentLevel(0));
      setIsAgentSpeaking(false);
      wsRef.current.send(JSON.stringify({ type: "text", text }));
    } else {
      setSessionNotice("WebSocket disconnected. Reconnecting to backend...");
      connectWebSocket();
    }
  };

  const handleSimulateOutage = async () => {
    setSimulatingOutage(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/simulate-outage`, {
        method: "POST",
      });
      if (res.ok) {
        const data = await res.json();
        if (data.target_health) setTargetHealth(data.target_health);
      } else {
        await fetch(`${ORDERS_API_URL}/admin/inject-fault`, { method: "POST" });
        const st = await fetch(`${ORDERS_API_URL}/admin/status`);
        if (st.ok) setTargetHealth(await st.json());
      }
    } finally {
      setSimulatingOutage(false);
    }
  };

  const handleResetDemo = async () => {
    setResettingDemo(true);
    setRbacNotice(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/reset-demo`, {
        method: "POST",
      });
      if (res.ok) {
        const data = await res.json();
        if (data.target_health) setTargetHealth(data.target_health);
        if (data.incident) applySnapshot(data.incident);
      }
    } finally {
      setResettingDemo(false);
    }
  };

  const handleToggleChecklist = async (stepId: string, nextCompleted: boolean) => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/checklist/${stepId}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor: `${actorProfile.name} [${actorProfile.role}]`,
          completed: nextCompleted,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.checklist) setChecklist(data.checklist);
      }
    } catch {
      // Ignore network hiccup
    }
  };

  const handleApproveAction = async (actionId: string) => {
    setActionBusyId(actionId);
    setRbacNotice(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/actions/${actionId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Actor-Name": actorProfile.name,
          "X-Actor-Role": actorProfile.role,
        },
        body: JSON.stringify({
          approver: actorProfile.name,
          role: actorProfile.role,
        }),
      });
      if (res.status === 403) {
        const errData = await res.json();
        setRbacNotice(errData.detail || "RBAC Denied: Insufficient role permissions.");
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (data.target_health) setTargetHealth(data.target_health);
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRejectAction = async (actionId: string) => {
    setActionBusyId(actionId);
    setRbacNotice(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/actions/${actionId}/reject`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Actor-Name": actorProfile.name,
          "X-Actor-Role": actorProfile.role,
        },
        body: JSON.stringify({
          approver: actorProfile.name,
          role: actorProfile.role,
          comment: "Rejected by engineer in SRE console",
        }),
      });
      if (res.status === 403) {
        const errData = await res.json();
        setRbacNotice(errData.detail || "RBAC Denied: Insufficient role permissions.");
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleOpenDocument = async (docId: string) => {
    setDrawerLoading(true);
    setDrawerDoc(null);
    try {
      const res = await fetch(
        `${BACKEND_URL}/api/kb/${encodeURIComponent(docId)}`
      );
      if (res.ok) {
        setDrawerDoc(await res.json());
      }
    } finally {
      setDrawerLoading(false);
    }
  };

  const handleOpenRcaModal = async () => {
    setRcaOpen(true);
    setRcaLoading(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/incident/summary`);
      if (res.ok) {
        setRcaReport(await res.json());
      }
    } finally {
      setRcaLoading(false);
    }
  };

  const handleConnectProvider = async (
    provider: ConnectorProviderId,
    payload: Record<string, string>
  ) => {
    const res = await fetch(`${BACKEND_URL}/api/connectors/${provider}/connect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.detail || `Failed to connect ${provider}`);
    }
    if (Array.isArray(data.connectors)) {
      setConnectors(data.connectors);
    }
  };

  const handleDisconnectProvider = async (provider: ConnectorProviderId) => {
    const res = await fetch(`${BACKEND_URL}/api/connectors/${provider}`, {
      method: "DELETE",
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.connectors)) {
        setConnectors(data.connectors);
      }
    }
  };

  const handleSendSampleOtel = async () => {
    const otelConn = connectors.find((c) => c.provider === "otel");
    const token = String(otelConn?.config_masked?.ingest_token || "");
    await fetch(`${BACKEND_URL}/api/webhooks/otel/logs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "X-OTel-Token": token } : {}),
      },
      body: JSON.stringify({
        resourceLogs: [
          {
            resource: {
              attributes: [{ key: "service.name", value: { stringValue: "payments-api" } }],
            },
            scopeLogs: [
              {
                logRecords: [
                  {
                    severityText: "ERROR",
                    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
                    body: {
                      stringValue:
                        "UpstreamTimeoutError: gateway timeout calling stripe-proxy after 5000ms (HTTP 502)",
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
  };

  const handleTriggerAlertWebhook = async () => {
    setTriggeringAlert(true);
    try {
      await fetch(`${BACKEND_URL}/api/webhooks/alert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service: "orders-api",
          alert_name: "PagerDuty SEV-1: orders-api HTTP 5xx > 50%",
          severity: "SEV-1",
          auto_triage: true,
        }),
      });
    } finally {
      setTriggeringAlert(false);
    }
  };

  const handlePublishRca = async (target: "slack" | "jira"): Promise<string> => {
    const res = await fetch(`${BACKEND_URL}/api/incident/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(
        data.detail ||
          `Connect ${target.toUpperCase()} in the Integrations sidebar first.`
      );
    }
    if (target === "jira" && data.result?.key) {
      return `Created Jira ticket ${data.result.key} (${data.result.url})`;
    }
    return `Published RCA summary to ${target.toUpperCase()} (${data.result?.channel || "webhook"})`;
  };

  const connectedCount = connectors.filter((c) => c.connected).length;

  return (
    <div className="flex min-h-screen flex-col bg-[#060B14] text-slate-200">
      <TopControlBar
        incidentId={incidentId}
        targetHealth={targetHealth}
        connectionStatus={connectionStatus}
        persistenceMode={persistenceMode}
        actorProfile={actorProfile}
        connectedCount={connectedCount}
        simulatingOutage={simulatingOutage}
        resettingDemo={resettingDemo}
        onChangeActor={(profile) => {
          setActorProfile(profile);
          setRbacNotice(null);
        }}
        onOpenIntegrations={() => setIntegrationsOpen(true)}
        onSimulateOutage={handleSimulateOutage}
        onResetDemo={handleResetDemo}
        onOpenRcaModal={handleOpenRcaModal}
      />

      <main className="mx-auto grid w-full max-w-[1800px] flex-1 grid-cols-1 gap-4 p-4 lg:h-[calc(100vh-68px)] lg:grid-cols-12">
        <div className="lg:col-span-4 lg:h-full lg:overflow-hidden">
          <VoiceTranscriptPanel
            transcripts={transcripts}
            connectionStatus={connectionStatus}
            sessionNotice={sessionNotice}
            languageMode={languageMode}
            micActive={micActive}
            pttActive={pttActive}
            screenShareActive={screenShareActive}
            screenStream={screenStream}
            screenFrameCount={screenFrameCount}
            micLevel={micLevel}
            agentLevel={agentLevel}
            isAgentSpeaking={isAgentSpeaking}
            onChangeLanguage={handleChangeLanguage}
            onToggleLiveMic={handleToggleLiveMic}
            onToggleScreenShare={handleToggleScreenShare}
            onPttStart={handlePttStart}
            onPttEnd={handlePttEnd}
            onInterruptAudio={handleInterruptAudio}
            onSendText={handleSendText}
          />
        </div>

        <div className="lg:col-span-4 lg:h-full lg:overflow-hidden">
          <InvestigationPanel
            hypotheses={hypotheses}
            checklist={checklist}
            toolCalls={toolCalls}
            targetHealth={targetHealth}
            blastRadius={blastRadius}
            scorecard={scorecard}
            triggeringAlert={triggeringAlert}
            onTriggerAlertWebhook={handleTriggerAlertWebhook}
            onSelectCitation={handleOpenDocument}
            onToggleChecklist={handleToggleChecklist}
          />
        </div>

        <div className="lg:col-span-4 lg:h-full lg:overflow-hidden">
          <EvidenceActionsPanel
            pendingActions={pendingActions}
            citedDocIds={citedDocIds}
            allDocs={allDocs}
            auditLogs={auditLogs}
            actorProfile={actorProfile}
            rbacNotice={rbacNotice}
            actionBusyId={actionBusyId}
            onApproveAction={handleApproveAction}
            onRejectAction={handleRejectAction}
            onOpenDocument={handleOpenDocument}
          />
        </div>
      </main>

      <KnowledgeDrawer
        doc={drawerDoc}
        loading={drawerLoading}
        onClose={() => {
          setDrawerDoc(null);
          setDrawerLoading(false);
        }}
      />

      <HandoverRcaModal
        open={rcaOpen}
        report={rcaReport}
        loading={rcaLoading}
        onClose={() => setRcaOpen(false)}
        onPublishTarget={handlePublishRca}
      />

      <IntegrationsSidebar
        open={integrationsOpen}
        backendUrl={BACKEND_URL}
        connectors={connectors}
        onClose={() => setIntegrationsOpen(false)}
        onConnect={handleConnectProvider}
        onDisconnect={handleDisconnectProvider}
        onSendSampleOtel={handleSendSampleOtel}
      />
    </div>
  );
}
