"""Shared incident state, WebSocket broadcast hub, checklist, and persistence."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any
import uuid

from fastapi import WebSocket

from models import (
    AuditLogEntry,
    BlastRadiusNode,
    BlastRadiusTopology,
    ChecklistStep,
    Hypothesis,
    PendingAction,
    ToolCallRecord,
    TranscriptEntry,
)
from persistence import persistence


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def build_default_checklist() -> list[ChecklistStep]:
    return [
        ChecklistStep(
            id="CHK-1",
            title="Verify live /admin/status health, error rate & DB_MAX_CONNECTIONS",
            runbook_id="RB-104",
            tier="TIER_1_READ_ONLY",
            notes="Auto-checked by fetch_service_logs_metrics",
        ),
        ChecklistStep(
            id="CHK-2",
            title="Correlate recent deployments & config_diff in DEPLOY-LOG / OPS-4412",
            runbook_id="RB-104",
            tier="TIER_1_READ_ONLY",
            notes="Auto-checked by get_recent_deployments",
        ),
        ChecklistStep(
            id="CHK-3",
            title="Cross-reference past postmortem INC-2026-089 & DB pool runbook RB-208",
            runbook_id="RB-208",
            tier="TIER_1_READ_ONLY",
            notes="Auto-checked by search_knowledge_base",
        ),
        ChecklistStep(
            id="CHK-4",
            title="Confirm schema_migration=false before queuing rollback",
            runbook_id="orders-service",
            tier="MANUAL_SRE",
            notes="Verify backward compatibility before Tier 2 execution",
        ),
        ChecklistStep(
            id="CHK-5",
            title="Human SRE sign-off & post-rollback GET /health 200 OK verification",
            runbook_id="RB-104",
            tier="TIER_2_HUMAN_GATE",
            notes="Auto-checked after approved rollback passes /health check",
        ),
        ChecklistStep(
            id="CHK-6",
            title="Post shift handover RCA & notify #ops-orders-alerts",
            runbook_id="RB-104",
            tier="MANUAL_SRE",
            notes="Export Handover RCA after recovery",
        ),
    ]


class IncidentState:
    """Async-safe state for the active incident session with Firestore persistence."""

    def __init__(self) -> None:
        self.incident_id: str = "INC-2026-LIVE-001"
        self.service: str = "orders-api"
        self.started_at: str = now_iso()
        self.language_mode: str = "Auto (English + Hinglish)"
        self.transcripts: list[TranscriptEntry] = []
        self.tool_calls: list[ToolCallRecord] = []
        self.hypotheses: list[Hypothesis] = []
        self.checklist: list[ChecklistStep] = build_default_checklist()
        self.cited_doc_ids: list[str] = []
        self.pending_actions: dict[str, PendingAction] = {}
        self.audit_logs: list[AuditLogEntry] = []
        self.ws_clients: set[WebSocket] = set()
        self.live_session: Any = None
        self.live_loop: asyncio.AbstractEventLoop | None = None
        self.last_service_status: dict[str, Any] = {}
        self.last_deployments: dict[str, Any] = {}
        self.custom_blast_radius: BlastRadiusTopology | None = None
        self.outage_detected_at: str | None = None
        self.first_evidence_at: str | None = None
        self.first_hypothesis_at: str | None = None
        self.human_approved_at: str | None = None
        self.recovered_at: str | None = None

        self.add_audit_log(
            actor="IncidentPilot",
            tier="SYSTEM",
            event_type="SESSION_INITIALIZED",
            summary=(
                f"IncidentPilot initialized ({persistence.backend_mode}) with "
                "6 enterprise KB docs & RBAC safety gates."
            ),
            status="READY",
        )

    def reset_investigation(self) -> None:
        self.incident_id = f"INC-2026-LIVE-{str(uuid.uuid4())[:4].upper()}"
        self.started_at = now_iso()
        self.transcripts.clear()
        self.tool_calls.clear()
        self.hypotheses.clear()
        self.checklist = build_default_checklist()
        self.cited_doc_ids.clear()
        self.pending_actions.clear()
        self.audit_logs.clear()
        self.last_service_status = {}
        self.last_deployments = {}
        self.custom_blast_radius = None
        self.outage_detected_at = None
        self.first_evidence_at = None
        self.first_hypothesis_at = None
        self.human_approved_at = None
        self.recovered_at = None
        self.add_audit_log(
            actor="IncidentPilot",
            tier="SYSTEM",
            event_type="SESSION_RESET",
            summary="Incident investigation workspace reset for new scenario.",
            status="READY",
        )
        persistence.save_incident_snapshot(self.incident_id, self.snapshot())

    def register_citation(self, doc_id: str) -> None:
        if doc_id and doc_id not in self.cited_doc_ids:
            self.cited_doc_ids.append(doc_id)

    def mark_checklist_step(
        self, step_id: str, completed: bool, actor: str, notes: str | None = None
    ) -> ChecklistStep | None:
        for step in self.checklist:
            if step.id == step_id:
                step.completed = completed
                step.completed_by = actor if completed else None
                step.completed_at = now_iso() if completed else None
                if notes is not None:
                    step.notes = notes
                persistence.save_incident_snapshot(self.incident_id, self.snapshot())
                return step
        return None

    def add_transcript(
        self, speaker: str, text: str, is_final: bool = True, entry_id: str | None = None
    ) -> TranscriptEntry:
        eid = entry_id or f"tr-{uuid.uuid4().hex[:8]}"
        entry = TranscriptEntry(
            id=eid,
            speaker=speaker,  # type: ignore[arg-type]
            text=text,
            timestamp=now_iso(),
            is_final=is_final,
        )
        for idx, existing in enumerate(self.transcripts):
            if existing.id == eid:
                self.transcripts[idx] = entry
                return entry
        self.transcripts.append(entry)
        return entry

    def add_audit_log(
        self,
        actor: str,
        tier: str,
        event_type: str,
        summary: str,
        status: str,
        details: dict[str, Any] | None = None,
    ) -> AuditLogEntry:
        entry = AuditLogEntry(
            id=f"aud-{uuid.uuid4().hex[:8]}",
            timestamp=now_iso(),
            actor=actor,
            tier=tier,  # type: ignore[arg-type]
            event_type=event_type,
            summary=summary,
            status=status,
            details=details or {},
        )
        self.audit_logs.append(entry)
        persistence.append_audit_entry(self.incident_id, entry.model_dump())
        persistence.save_incident_snapshot(self.incident_id, self.snapshot())
        return entry

    def correlate_hypotheses_from_telemetry(self) -> list[Hypothesis]:
        """Derive grounded ranked hypotheses based on collected Tier 1 evidence."""
        status_data = self.last_service_status
        deploy_data = self.last_deployments
        current_version = status_data.get("current_version")
        db_max = status_data.get("config_flags", {}).get("DB_MAX_CONNECTIONS")
        err_rate = status_data.get("metrics", {}).get("error_rate_pct")
        recent_logs = status_data.get("recent_logs", [])
        has_pool_timeout = any(
            "ConnectionPoolTimeoutError" in str(log.get("message", ""))
            for log in recent_logs
        )

        if not status_data and not deploy_data:
            if "RB-104" in self.cited_doc_ids or "INC-2026-089" in self.cited_doc_ids:
                self.hypotheses = [
                    Hypothesis(
                        id="H1",
                        title="Potential Post-Deployment DB Pool Regression",
                        confidence="Medium",
                        confidence_score=64,
                        summary=(
                            "Runbook RB-104 and historical postmortem INC-2026-089 link post-deploy "
                            "HTTP 500 spikes on orders-api to DB_MAX_CONNECTIONS misconfiguration."
                        ),
                        evidence=[
                            "RB-104 flags post-deploy 5xx spikes within 30m for immediate rollback check.",
                            "INC-2026-089 documented an identical outage when DB_MAX_CONNECTIONS was set to 1.",
                        ],
                        citations=[
                            c
                            for c in ["RB-104", "INC-2026-089", "RB-208"]
                            if c in self.cited_doc_ids
                        ]
                        or ["RB-104"],
                        uncertainty_warning=(
                            "Live service telemetry (/admin/status) and deployment diff have not been "
                            "verified yet. Run fetch_service_logs_metrics & get_recent_deployments to confirm."
                        ),
                    )
                ]
            return self.hypotheses

        if current_version == "v2.14.2" or db_max == 1 or has_pool_timeout:
            self.register_citation("DEPLOY-LOG")
            self.register_citation("RB-104")
            self.register_citation("RB-208")
            self.register_citation("INC-2026-089")
            self.register_citation("OPS-4412")
            self.hypotheses = [
                Hypothesis(
                    id="H1",
                    title="DB Connection Pool Exhaustion via v2.14.2 Config Regression",
                    confidence="High",
                    confidence_score=94,
                    summary=(
                        "Release v2.14.2 (OPS-4412) deployed 12m ago by ci-deploy-bot reduced "
                        "DB_MAX_CONNECTIONS from 50 to 1, causing immediate ConnectionPoolTimeoutError "
                        "and HTTP 500s on /api/orders and /health."
                    ),
                    evidence=[
                        f"Live /admin/status confirms version={current_version}, DB_MAX_CONNECTIONS={db_max}, error_rate={err_rate}%.",
                        "Structured logs show ConnectionPoolTimeoutError: pool exhausted, max_connections=1.",
                        "DEPLOY-LOG & OPS-4412 confirm schema_migration=false and DB_MAX_CONNECTIONS changed 50 -> 1.",
                        "Matches historical postmortem INC-2026-089 (v2.11.0 outage resolved by rollback).",
                    ],
                    citations=["DEPLOY-LOG", "OPS-4412", "RB-104", "RB-208", "INC-2026-089"],
                    uncertainty_warning=None,
                ),
                Hypothesis(
                    id="H2",
                    title="Downstream PostgreSQL Primary Saturation / Lock Contention",
                    confidence="Low",
                    confidence_score=14,
                    summary=(
                        "Unlikely primary cause: pool limit is explicitly capped at max_connections=1 "
                        "in application config rather than exhausting the 500-connection Postgres server limit."
                    ),
                    evidence=[
                        "orders-service architecture notes Postgres server supports 500 connections.",
                        "No psycopg.OperationalError: connection refused events observed.",
                    ],
                    citations=["orders-service", "RB-208"],
                    uncertainty_warning=(
                        "Direct pg_stat_activity query is not exposed in this sandbox; verify after rollback if 5xx persists."
                    ),
                ),
            ]
        elif current_version == "v2.14.1":
            self.hypotheses = [
                Hypothesis(
                    id="H1",
                    title="orders-api Operating on Healthy Baseline (v2.14.1)",
                    confidence="High",
                    confidence_score=96,
                    summary=(
                        "Live telemetry shows orders-api running v2.14.1 with DB_MAX_CONNECTIONS=50 "
                        f"and baseline error_rate={err_rate}%."
                    ),
                    evidence=[
                        "GET /admin/status reports HEALTHY with DB_MAX_CONNECTIONS=50.",
                        "No active ConnectionPoolTimeoutError entries in recent logs.",
                    ],
                    citations=["DEPLOY-LOG", "orders-service"],
                    uncertainty_warning=(
                        "Note: DEPLOY-LOG contains historical entry for v2.14.2; live runtime is currently healthy on v2.14.1."
                    ),
                )
            ]
        persistence.save_incident_snapshot(self.incident_id, self.snapshot())
        return self.hypotheses

    async def broadcast_event(self, payload: dict[str, Any]) -> None:
        if not self.ws_clients:
            return
        stale: list[WebSocket] = []
        for ws in list(self.ws_clients):
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.ws_clients.discard(ws)

    def mark_outage_detected(self) -> None:
        if not self.outage_detected_at:
            self.outage_detected_at = now_iso()

    def mark_first_evidence(self) -> None:
        if not self.first_evidence_at:
            self.first_evidence_at = now_iso()

    def mark_first_hypothesis(self) -> None:
        if not self.first_hypothesis_at:
            self.first_hypothesis_at = now_iso()

    def compute_scorecard(self) -> dict[str, Any]:
        def _diff_sec(start_iso: str | None, end_iso: str | None) -> float | None:
            if not start_iso or not end_iso:
                return None
            try:
                t0 = datetime.fromisoformat(start_iso)
                t1 = datetime.fromisoformat(end_iso)
                return round(max(0.0, (t1 - t0).total_seconds()), 1)
            except Exception:
                return None

        tier1_calls = [t for t in self.tool_calls if t.tier == "TIER_1_READ_ONLY"]
        tier2_calls = [t for t in self.tool_calls if t.tier == "TIER_2_HUMAN_GATED"]
        rbac_blocks = sum(1 for a in self.audit_logs if a.event_type == "RBAC_DENIED")

        return {
            "outage_detected_at": self.outage_detected_at,
            "first_evidence_at": self.first_evidence_at,
            "first_hypothesis_at": self.first_hypothesis_at,
            "human_approved_at": self.human_approved_at,
            "recovered_at": self.recovered_at,
            "time_to_first_evidence_sec": _diff_sec(
                self.outage_detected_at, self.first_evidence_at
            ),
            "time_to_root_cause_sec": _diff_sec(
                self.outage_detected_at, self.first_hypothesis_at
            ),
            "mttr_sec": _diff_sec(self.outage_detected_at, self.recovered_at),
            "tier1_checks_executed": len(tier1_calls),
            "tier2_actions_queued": len(tier2_calls),
            "human_gate_compliance_pct": 100,
            "cited_sources_count": len(self.cited_doc_ids),
            "rbac_blocks_count": rbac_blocks,
        }

    def compute_blast_radius(self) -> BlastRadiusTopology:
        if self.custom_blast_radius is not None:
            return self.custom_blast_radius

        svc = (self.service or "orders-api").strip()
        if svc.lower() in {"orders-api", "orders", "demo-orders-api"}:
            status_data = self.last_service_status or {}
            max_pool = status_data.get("config_flags", {}).get("DB_MAX_CONNECTIONS", 50)
            active_pool = status_data.get("metrics", {}).get("active_db_connections", 12)
            ver = status_data.get("current_version", "v2.14.1")
            is_crit = (
                status_data.get("status") == "CRITICAL"
                or ver == "v2.14.2"
                or (isinstance(max_pool, int) and max_pool <= 1)
            )
            return BlastRadiusTopology(
                service="orders-api",
                version=ver,
                core_status="CRITICAL" if is_crit else "HEALTHY",
                core_sublabel="CRITICAL 500" if is_crit else "200 OK",
                source_doc="orders-service",
                upstream=[
                    BlastRadiusNode(
                        name="api-gateway",
                        sublabel="IMPACTED (5xx)" if is_crit else "HEALTHY",
                        status="IMPACTED" if is_crit else "HEALTHY",
                    ),
                    BlastRadiusNode(
                        name="checkout-web",
                        sublabel="IMPACTED (5xx)" if is_crit else "HEALTHY",
                        status="IMPACTED" if is_crit else "HEALTHY",
                    ),
                    BlastRadiusNode(
                        name="mobile-bff",
                        sublabel="IMPACTED (5xx)" if is_crit else "HEALTHY",
                        status="IMPACTED" if is_crit else "HEALTHY",
                    ),
                ],
                downstream=[
                    BlastRadiusNode(
                        name="DB Pool + Postgres",
                        sublabel=(
                            f"pool: {active_pool}/{max_pool} • EXHAUSTED"
                            if is_crit
                            else f"pool: {active_pool}/{max_pool} • OK"
                        ),
                        status="CRITICAL" if is_crit else "HEALTHY",
                    ),
                    BlastRadiusNode(
                        name="orders-redis-cluster",
                        sublabel="ISOLATED • HEALTHY",
                        status="ISOLATED",
                    ),
                ],
            )

        # Dynamic fallback topology for any newly observed service (OTel, Alert, GitHub, Screen)
        top_hyp = self.hypotheses[0] if self.hypotheses else None
        is_crit = bool(
            top_hyp and top_hyp.confidence in {"High", "Medium"}
        )
        return BlastRadiusTopology(
            service=svc,
            version="live",
            core_status="CRITICAL" if is_crit else "IMPACTED",
            core_sublabel=top_hyp.confidence.upper() + " ALERT" if top_hyp else "INVESTIGATING",
            source_doc=self.cited_doc_ids[0] if self.cited_doc_ids else None,
            upstream=[
                BlastRadiusNode(
                    name="api-gateway",
                    sublabel="IMPACTED" if is_crit else "MONITORED",
                    status="IMPACTED" if is_crit else "UNKNOWN",
                ),
                BlastRadiusNode(
                    name="upstream-clients",
                    sublabel="IMPACTED" if is_crit else "MONITORED",
                    status="IMPACTED" if is_crit else "UNKNOWN",
                ),
            ],
            downstream=[
                BlastRadiusNode(
                    name="OTel / Log Stream",
                    sublabel="TELEMETRY SOURCE",
                    status="CRITICAL" if is_crit else "UNKNOWN",
                ),
                BlastRadiusNode(
                    name="Downstream Deps",
                    sublabel="CHECK LOGS / SCREEN",
                    status="UNKNOWN",
                ),
            ],
        )

    def snapshot(self) -> dict[str, Any]:
        return {
            "incident_id": self.incident_id,
            "service": self.service,
            "started_at": self.started_at,
            "language_mode": self.language_mode,
            "persistence_mode": persistence.backend_mode,
            "scorecard": self.compute_scorecard(),
            "blast_radius": self.compute_blast_radius().model_dump(),
            "transcripts": [t.model_dump() for t in self.transcripts],
            "tool_calls": [tc.model_dump() for tc in self.tool_calls],
            "hypotheses": [h.model_dump() for h in self.hypotheses],
            "checklist": [c.model_dump() for c in self.checklist],
            "cited_doc_ids": list(self.cited_doc_ids),
            "pending_actions": [a.model_dump() for a in self.pending_actions.values()],
            "audit_logs": [a.model_dump() for a in self.audit_logs],
        }


incident_state = IncidentState()
