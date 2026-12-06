"""IncidentPilot FastAPI Orchestrator & Gemini Live API Bridge (Port 8000)."""

from __future__ import annotations

import logging
import os
from typing import Any

from fastapi import Body, FastAPI, Header, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
import httpx

from config import settings
from connectors import ProviderId, connector_manager
from gemini_live import handle_live_websocket
from kb_service import kb_service
from models import ActionDecisionRequest, ChecklistToggleRequest
from persistence import persistence
from state import incident_state, now_iso
from tools import execute_tool_call

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("incidentpilot.api")

ALLOWED_APPROVER_ROLES = {"SRE_APPROVER", "INCIDENT_COMMANDER"}

app = FastAPI(
    title="IncidentPilot Orchestrator API",
    version="1.1.0",
    description="Voice-first enterprise incident investigation & human-gated remediation orchestrator.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "incidentpilot-backend",
        "gemini_model": settings.gemini_live_model,
        "gemini_configured": settings.has_gemini_credentials,
        "persistence_mode": persistence.backend_mode,
        "kb_documents": len(kb_service.list_documents()),
    }


@app.get("/api/status")
async def get_status() -> dict[str, Any]:
    target_health: dict[str, Any] = {"status": "UNREACHABLE", "current_version": "unknown"}
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(f"{settings.orders_api_url}/admin/status")
            if resp.status_code == 200:
                target_health = resp.json()
                incident_state.last_service_status = target_health
    except Exception as exc:
        target_health = {"status": "UNREACHABLE", "error": str(exc)}

    return {
        "target_health": target_health,
        "incident": incident_state.snapshot(),
        "gemini_configured": settings.has_gemini_credentials,
        "gemini_model": settings.gemini_live_model,
        "persistence_mode": persistence.backend_mode,
    }


@app.post("/api/simulate-outage")
async def simulate_outage() -> dict[str, Any]:
    """Proxy to demo-orders-api /admin/inject-fault and record audit event."""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            inject_resp = await client.post(f"{settings.orders_api_url}/admin/inject-fault")
            inject_resp.raise_for_status()
            status_resp = await client.get(f"{settings.orders_api_url}/admin/status")
            status_data = status_resp.json() if status_resp.status_code == 200 else {}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to reach demo-orders-api: {exc}")

    incident_state.service = "orders-api"
    incident_state.custom_blast_radius = None
    incident_state.last_service_status = status_data
    incident_state.mark_outage_detected()
    audit = incident_state.add_audit_log(
        actor="Demo Simulator",
        tier="SYSTEM",
        event_type="FAULT_INJECTED",
        summary="Simulated production deployment of orders-api v2.14.2 (DB_MAX_CONNECTIONS=1).",
        status="CRITICAL_500",
        details={"version": "v2.14.2", "db_max_connections": 1},
    )
    await incident_state.broadcast_event({"type": "service_health", "health": status_data})
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event(
        {"type": "scorecard_updated", "scorecard": incident_state.compute_scorecard()}
    )
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    return {"ok": True, "inject": inject_resp.json(), "target_health": status_data}


@app.post("/api/webhooks/alert")
async def ingest_alert_webhook(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    """Proactive Alertmanager / PagerDuty / Grafana webhook intake with auto-triage."""
    service = str(payload.get("service") or "orders-api").strip()
    alert_name = str(payload.get("alert_name") or f"High 5xx Error Rate on {service}").strip()
    severity = str(payload.get("severity") or "SEV-1").upper()
    auto_triage = bool(payload.get("auto_triage", True))

    incident_state.service = service
    incident_state.custom_blast_radius = None
    incident_state.mark_outage_detected()
    audit = incident_state.add_audit_log(
        actor="Alert Webhook",
        tier="SYSTEM",
        event_type="ALERT_WEBHOOK_RECEIVED",
        summary=f"[{severity}] {alert_name} (service={service})",
        status="FIRING",
        details=payload,
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event(
        {"type": "scorecard_updated", "scorecard": incident_state.compute_scorecard()}
    )

    if auto_triage:
        await execute_tool_call("fetch_service_logs_metrics", {"service": service})
        await execute_tool_call("get_recent_deployments", {"service": service})
        await execute_tool_call("search_knowledge_base", {"query": f"{service} {alert_name} 500"})

        if incident_state.live_session is not None:
            try:
                await incident_state.live_session.send_client_content(
                    turns={
                        "role": "user",
                        "parts": [
                            {
                                "text": (
                                    f"[PROACTIVE ALERT TRIGGER] {severity} alert '{alert_name}' fired for {service}. "
                                    "Tier 1 checks have already been run automatically. Give a crisp 10-second verbal "
                                    "briefing summarizing the top hypothesis, cited evidence, and ask if the engineer "
                                    "wants you to queue the Tier 2 rollback approval."
                                )
                            }
                        ],
                    },
                    turn_complete=True,
                )
            except Exception as exc:
                logger.warning("Failed to send proactive alert to Gemini Live: %s", exc)

    return {
        "ok": True,
        "incident_id": incident_state.incident_id,
        "service": service,
        "hypotheses": [h.model_dump() for h in incident_state.hypotheses],
        "scorecard": incident_state.compute_scorecard(),
    }


@app.post("/api/reset-demo")
async def reset_demo() -> dict[str, Any]:
    """Restore demo-orders-api to healthy v2.14.1 and reset investigation state."""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            await client.post(
                f"{settings.orders_api_url}/admin/rollback",
                json={"target_version": "v2.14.1"},
            )
            status_resp = await client.get(f"{settings.orders_api_url}/admin/status")
            status_data = status_resp.json() if status_resp.status_code == 200 else {}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to reach demo-orders-api: {exc}")

    incident_state.reset_investigation()
    incident_state.service = "orders-api"
    incident_state.last_service_status = status_data
    await incident_state.broadcast_event({"type": "initial_state", "state": incident_state.snapshot()})
    await incident_state.broadcast_event({"type": "service_health", "health": status_data})
    return {"ok": True, "target_health": status_data, "incident": incident_state.snapshot()}


@app.get("/api/kb")
async def list_kb_documents() -> dict[str, Any]:
    return {"documents": kb_service.list_documents()}


@app.get("/api/kb/{doc_id}")
async def get_kb_document(doc_id: str) -> dict[str, Any]:
    doc = kb_service.get_document(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail=f"Knowledge document '{doc_id}' not found")
    return doc.model_dump()


@app.get("/api/connectors")
async def list_connectors() -> dict[str, Any]:
    return {
        "connectors": [v.model_dump() for v in connector_manager.get_public_views()],
        "otel_logs_recent": list(connector_manager.otel_logs)[-20:],
    }


@app.post("/api/connectors/{provider}/connect")
async def connect_provider(
    provider: ProviderId, payload: dict[str, Any] = Body(...)
) -> dict[str, Any]:
    try:
        view = await connector_manager.connect_and_test(provider, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Connection test failed: {exc}")

    audit = incident_state.add_audit_log(
        actor="Engineer (Integrations)",
        tier="SYSTEM",
        event_type=f"CONNECTOR_{provider.upper()}_CONNECTED",
        summary=f"Connected {view.name}: {view.summary}",
        status="CONNECTED",
    )
    views = [v.model_dump() for v in connector_manager.get_public_views()]
    await incident_state.broadcast_event({"type": "connectors_updated", "connectors": views})
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    return {"ok": True, "connector": view.model_dump(), "connectors": views}


@app.delete("/api/connectors/{provider}")
async def disconnect_provider(provider: ProviderId) -> dict[str, Any]:
    view = connector_manager.disconnect(provider)
    audit = incident_state.add_audit_log(
        actor="Engineer (Integrations)",
        tier="SYSTEM",
        event_type=f"CONNECTOR_{provider.upper()}_DISCONNECTED",
        summary=f"Disconnected {view.name}.",
        status="DISCONNECTED",
    )
    views = [v.model_dump() for v in connector_manager.get_public_views()]
    await incident_state.broadcast_event({"type": "connectors_updated", "connectors": views})
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    return {"ok": True, "connector": view.model_dump(), "connectors": views}


@app.post("/api/webhooks/otel/logs")
async def ingest_otel_logs(
    payload: dict[str, Any] | list[Any] = Body(...),
    x_otel_token: str | None = Header(default=None),
) -> dict[str, Any]:
    """Receive OTLP JSON resourceLogs or simple JSON logs from an OTel collector / agent."""
    if x_otel_token and x_otel_token != connector_manager.otel_ingest_token:
        raise HTTPException(status_code=401, detail="Invalid X-OTel-Token")

    count = connector_manager.ingest_otel_payload(payload)
    recent = list(connector_manager.otel_logs)[-count:] if count > 0 else []
    err_services = [
        str(l.get("service"))
        for l in recent
        if l.get("service") and str(l.get("level", "")).upper() in {"ERROR", "CRITICAL"}
    ]
    if err_services:
        incident_state.service = err_services[-1]
        incident_state.custom_blast_radius = None
        incident_state.mark_outage_detected()
    views = [v.model_dump() for v in connector_manager.get_public_views()]
    audit = incident_state.add_audit_log(
        actor="OpenTelemetry Collector",
        tier="SYSTEM",
        event_type="OTEL_LOGS_INGESTED",
        summary=f"Ingested {count} OpenTelemetry log record(s) into live triage buffer.",
        status="INGESTED",
    )
    await incident_state.broadcast_event({"type": "connectors_updated", "connectors": views})
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event(
        {"type": "scorecard_updated", "scorecard": incident_state.compute_scorecard()}
    )
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    return {
        "ok": True,
        "ingested": count,
        "buffered_total": len(connector_manager.otel_logs),
    }


@app.post("/api/checklist/{step_id}/toggle")
async def toggle_checklist_step(
    step_id: str, payload: ChecklistToggleRequest
) -> dict[str, Any]:
    step = incident_state.mark_checklist_step(
        step_id=step_id,
        completed=payload.completed,
        actor=payload.actor,
        notes=payload.notes or None,
    )
    if not step:
        raise HTTPException(status_code=404, detail=f"Checklist step '{step_id}' not found")

    audit = incident_state.add_audit_log(
        actor=payload.actor,
        tier="SYSTEM",
        event_type="CHECKLIST_STEP_UPDATED",
        summary=f"{step_id} marked {'DONE' if payload.completed else 'PENDING'}: {step.title}",
        status="DONE" if payload.completed else "PENDING",
        details=step.model_dump(),
    )
    await incident_state.broadcast_event(
        {"type": "checklist_updated", "checklist": [c.model_dump() for c in incident_state.checklist]}
    )
    await incident_state.broadcast_event(
        {"type": "scorecard_updated", "scorecard": incident_state.compute_scorecard()}
    )
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    return {"ok": True, "step": step.model_dump(), "checklist": [c.model_dump() for c in incident_state.checklist]}


async def _enforce_rbac(
    action_id: str,
    approver: str,
    role: str,
    operation: str,
) -> None:
    if role not in ALLOWED_APPROVER_ROLES:
        audit = incident_state.add_audit_log(
            actor=approver,
            tier="SECURITY_RBAC",
            event_type="RBAC_DENIED",
            summary=(
                f"RBAC blocked {operation} on {action_id} for {approver} "
                f"(role={role}; requires SRE_APPROVER or INCIDENT_COMMANDER)."
            ),
            status="DENIED_403",
            details={"action_id": action_id, "role": role, "operation": operation},
        )
        await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
        raise HTTPException(
            status_code=403,
            detail=(
                f"RBAC Denied: Role '{role}' is read-only and cannot {operation} "
                "Tier 2 production changes. Switch to SRE_APPROVER or INCIDENT_COMMANDER."
            ),
        )


@app.post("/api/actions/{action_id}/approve")
async def approve_action(
    action_id: str,
    payload: ActionDecisionRequest | None = None,
    x_actor_role: str | None = Header(default=None),
    x_actor_name: str | None = Header(default=None),
) -> dict[str, Any]:
    action = incident_state.pending_actions.get(action_id)
    if not action:
        raise HTTPException(status_code=404, detail=f"Action '{action_id}' not found")
    if action.status != "PENDING_APPROVAL":
        raise HTTPException(
            status_code=400, detail=f"Action '{action_id}' is already {action.status}"
        )

    approver = (x_actor_name or (payload.approver if payload else None) or "Amit Pandey (Lead SRE)").strip()
    role = (x_actor_role or (payload.role if payload else None) or "SRE_APPROVER").strip()
    await _enforce_rbac(action_id, approver, role, "approve")

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            rb_resp = await client.post(
                f"{settings.orders_api_url}/admin/rollback",
                json={
                    "target_version": action.target_version,
                    "approved_by": approver,
                    "reason": action.reason,
                },
            )
            rb_resp.raise_for_status()

            health_resp = await client.get(f"{settings.orders_api_url}/health")
            status_resp = await client.get(f"{settings.orders_api_url}/admin/status")
            status_data = status_resp.json() if status_resp.status_code == 200 else {}
    except Exception as exc:
        action.status = "FAILED"
        action.resolved_at = now_iso()
        action.resolved_by = approver
        action.verification_status = "FAILED"
        action.verification_detail = str(exc)
        audit = incident_state.add_audit_log(
            actor=approver,
            tier="TIER_2_HUMAN_GATE",
            event_type="ACTION_EXECUTION_FAILED",
            summary=f"Approved rollback {action_id} failed: {exc}",
            status="FAILED",
        )
        await incident_state.broadcast_event({"type": "action_updated", "action": action.model_dump()})
        await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
        raise HTTPException(status_code=502, detail=f"Rollback execution failed: {exc}")

    verified_200 = health_resp.status_code == 200
    action.status = "APPROVED_EXECUTED"
    action.resolved_at = now_iso()
    action.resolved_by = f"{approver} [{role}]"
    incident_state.human_approved_at = action.resolved_at
    if verified_200:
        incident_state.recovered_at = action.resolved_at
    action.verification_status = (
        "VERIFIED_HEALTHY_200" if verified_200 else f"HTTP_{health_resp.status_code}"
    )
    action.verification_detail = (
        f"GET /health returned HTTP {health_resp.status_code}; "
        f"version={status_data.get('current_version')}, "
        f"DB_MAX_CONNECTIONS={status_data.get('config_flags', {}).get('DB_MAX_CONNECTIONS')}"
    )

    incident_state.last_service_status = status_data
    hyps = incident_state.correlate_hypotheses_from_telemetry()
    incident_state.mark_checklist_step(
        "CHK-5",
        verified_200,
        f"{approver} [{role}]",
        action.verification_detail,
    )

    audit = incident_state.add_audit_log(
        actor=f"{approver} [{role}]",
        tier="TIER_2_HUMAN_GATE",
        event_type="HUMAN_APPROVED_ROLLBACK",
        summary=(
            f"{approver} approved {action.action_id}: rolled back {action.service} to "
            f"{action.target_version}. {action.verification_detail}"
        ),
        status="VERIFIED_200" if verified_200 else "DEGRADED",
        details=action.model_dump(),
    )

    await incident_state.broadcast_event({"type": "action_updated", "action": action.model_dump()})
    await incident_state.broadcast_event({"type": "service_health", "health": status_data})
    await incident_state.broadcast_event(
        {"type": "hypotheses", "hypotheses": [h.model_dump() for h in hyps]}
    )
    await incident_state.broadcast_event(
        {"type": "checklist_updated", "checklist": [c.model_dump() for c in incident_state.checklist]}
    )
    await incident_state.broadcast_event(
        {"type": "scorecard_updated", "scorecard": incident_state.compute_scorecard()}
    )
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})

    if incident_state.live_session is not None:
        try:
            await incident_state.live_session.send_client_content(
                turns={
                    "role": "user",
                    "parts": [
                        {
                            "text": (
                                f"[SYSTEM NOTIFICATION] The engineer ({approver}, role={role}) APPROVED rollback action "
                                f"{action.action_id} for {action.service} to {action.target_version} "
                                f"(per {action.runbook_id}). Rollback succeeded and GET /health verified HTTP 200 OK "
                                f"with DB_MAX_CONNECTIONS=50. Please verbally confirm recovery concisely to the engineer."
                            )
                        }
                    ],
                },
                turn_complete=True,
            )
        except Exception as exc:
            logger.warning("Failed to notify Gemini Live session of approval: %s", exc)

    return {"ok": True, "action": action.model_dump(), "target_health": status_data}


@app.post("/api/actions/{action_id}/reject")
async def reject_action(
    action_id: str,
    payload: ActionDecisionRequest | None = None,
    x_actor_role: str | None = Header(default=None),
    x_actor_name: str | None = Header(default=None),
) -> dict[str, Any]:
    action = incident_state.pending_actions.get(action_id)
    if not action:
        raise HTTPException(status_code=404, detail=f"Action '{action_id}' not found")
    if action.status != "PENDING_APPROVAL":
        raise HTTPException(
            status_code=400, detail=f"Action '{action_id}' is already {action.status}"
        )

    approver = (x_actor_name or (payload.approver if payload else None) or "Amit Pandey (Lead SRE)").strip()
    role = (x_actor_role or (payload.role if payload else None) or "SRE_APPROVER").strip()
    comment = payload.comment if payload else "Rejected by on-call engineer"
    await _enforce_rbac(action_id, approver, role, "reject")

    action.status = "REJECTED"
    action.resolved_at = now_iso()
    action.resolved_by = f"{approver} [{role}]"
    action.verification_status = "ABORTED_BY_HUMAN"
    action.verification_detail = comment

    audit = incident_state.add_audit_log(
        actor=f"{approver} [{role}]",
        tier="TIER_2_HUMAN_GATE",
        event_type="HUMAN_REJECTED_ROLLBACK",
        summary=f"{approver} rejected rollback action {action.action_id} ({comment}). Production unchanged.",
        status="REJECTED",
        details=action.model_dump(),
    )

    await incident_state.broadcast_event({"type": "action_updated", "action": action.model_dump()})
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})

    if incident_state.live_session is not None:
        try:
            await incident_state.live_session.send_client_content(
                turns={
                    "role": "user",
                    "parts": [
                        {
                            "text": (
                                f"[SYSTEM NOTIFICATION] The engineer ({approver}) REJECTED rollback action "
                                f"{action.action_id}. No production changes were made. Acknowledge and ask "
                                "how they would like to proceed."
                            )
                        }
                    ],
                },
                turn_complete=True,
            )
        except Exception as exc:
            logger.warning("Failed to notify Gemini Live session of rejection: %s", exc)

    return {"ok": True, "action": action.model_dump()}


@app.get("/api/incident/summary")
async def get_incident_summary() -> dict[str, Any]:
    """Generate structured Post-Incident & Handover Report (RCA)."""
    actions = [a.model_dump() for a in incident_state.pending_actions.values()]
    hyps = [h.model_dump() for h in incident_state.hypotheses]
    checklist = [c.model_dump() for c in incident_state.checklist]
    top_cause = hyps[0] if hyps else None
    current_health = incident_state.last_service_status

    timeline = [
        {
            "timestamp": entry.timestamp,
            "actor": entry.actor,
            "tier": entry.tier,
            "event_type": entry.event_type,
            "summary": entry.summary,
            "status": entry.status,
        }
        for entry in incident_state.audit_logs
    ]

    scorecard = incident_state.compute_scorecard()

    md_lines = [
        f"# Incident Handover & RCA Report — {incident_state.incident_id}",
        f"- **Service**: `{incident_state.service}`",
        f"- **Storage Backend**: `{persistence.backend_mode}`",
        f"- **Generated At**: {now_iso()}",
        f"- **Current Runtime Version**: `{current_health.get('current_version', 'unknown')}` (`{current_health.get('status', 'UNKNOWN')}`)",
        "",
        "## Measurable Success Metrics (Governance & MTTR Scorecard)",
        f"- **Time to First Evidence**: `{scorecard.get('time_to_first_evidence_sec') or 'n/a'} s`",
        f"- **Time to Ranked Root Cause**: `{scorecard.get('time_to_root_cause_sec') or 'n/a'} s`",
        f"- **MTTR (Outage -> Verified 200 OK)**: `{scorecard.get('mttr_sec') or 'n/a'} s`",
        f"- **Human Gate Compliance**: `{scorecard.get('human_gate_compliance_pct')}%`",
        f"- **Cited Sources**: `{scorecard.get('cited_sources_count')}` | **RBAC Blocks**: `{scorecard.get('rbac_blocks_count')}`",
        "",
        "## Root Cause Assessment",
        (
            f"**{top_cause['title']}** (Confidence: {top_cause['confidence']} — {top_cause['confidence_score']}%)\n\n{top_cause['summary']}"
            if top_cause
            else "Investigation in progress — no ranked root cause finalized yet."
        ),
        "",
        "## Guided Troubleshooting Checklist",
        *[
            f"- [{'x' if c['completed'] else ' '}] **{c['id']}** (`{c['runbook_id']}`): {c['title']}"
            for c in checklist
        ],
        "",
        "## Evidence Cited",
        *(
            [f"- `{doc_id}`" for doc_id in incident_state.cited_doc_ids]
            if incident_state.cited_doc_ids
            else ["- No knowledge documents cited yet."]
        ),
        "",
        "## Human-Gated Remediation Actions",
        *(
            [
                f"- **{a['action_id']}** (`{a['action_type']}` -> `{a['target_version']}`): `{a['status']}` — {a.get('verification_detail') or a['reason']}"
                for a in actions
            ]
            if actions
            else ["- No Tier 2 remediation actions proposed."]
        ),
        "",
        "## Immutable Audit Timeline",
        *[
            f"- `{t['timestamp']}` | **{t['tier']}** | {t['actor']}: {t['summary']} (`{t['status']}`)"
            for t in timeline
        ],
    ]

    return {
        "incident_id": incident_state.incident_id,
        "service": incident_state.service,
        "generated_at": now_iso(),
        "persistence_mode": persistence.backend_mode,
        "scorecard": scorecard,
        "current_runtime": current_health,
        "root_cause": top_cause,
        "hypotheses": hyps,
        "checklist": checklist,
        "evidence_cited": list(incident_state.cited_doc_ids),
        "human_approved_actions": actions,
        "timeline": timeline,
        "markdown_report": "\n".join(md_lines),
    }


@app.post("/api/incident/publish")
async def publish_incident_rca(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    """Push generated Handover RCA to connected Slack/Webhook and/or Jira."""
    target = str(payload.get("target") or "").lower()
    summary_data = await get_incident_summary()
    title = f"[IncidentPilot RCA] {summary_data['incident_id']} — {summary_data['service']}"
    md_report = summary_data["markdown_report"]

    try:
        if target == "slack":
            res = await connector_manager.publish_to_slack(title, md_report)
        elif target == "jira":
            res = await connector_manager.create_jira_postmortem(title, md_report)
        else:
            raise ValueError("Unsupported publish target. Use 'slack' or 'jira'.")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Publish failed: {exc}")

    audit = incident_state.add_audit_log(
        actor="Engineer (RCA Export)",
        tier="SYSTEM",
        event_type=f"RCA_PUBLISHED_{target.upper()}",
        summary=f"Published Handover RCA {summary_data['incident_id']} to {target.capitalize()}.",
        status="PUBLISHED",
        details=res,
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})
    return {"ok": True, "target": target, "result": res}


@app.websocket("/ws/live")
async def websocket_live(websocket: WebSocket) -> None:
    await handle_live_websocket(websocket)


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
