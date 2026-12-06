"""Two-Tier Function Calling Tools for Gemini Live API."""

from __future__ import annotations

import time
from typing import Any
import uuid

import httpx
from google.genai import types

from config import settings
from connectors import connector_manager
from kb_service import kb_service
from models import (
    BlastRadiusNode,
    BlastRadiusTopology,
    Hypothesis,
    PendingAction,
    ToolCallRecord,
)
from state import incident_state, now_iso

SUPPORTED_DEMO_SERVICES = {"orders-api", "orders", "demo-orders-api"}


def _is_orders_service(service: str) -> bool:
    return service.strip().lower() in SUPPORTED_DEMO_SERVICES


def get_tool_declarations() -> list[types.FunctionDeclaration]:
    """Return Gemini Live FunctionDeclarations with Tier 1 & Tier 2 separation."""
    return [
        types.FunctionDeclaration(
            name="search_knowledge_base",
            description=(
                "Tier 1 Read-Only: Search enterprise runbooks, past postmortems, architecture docs, "
                "and change tickets in /knowledge_base. Always cite returned source_id values."
            ),
            behavior="NON_BLOCKING",
            parameters={
                "type": "OBJECT",
                "properties": {
                    "query": {
                        "type": "STRING",
                        "description": "Search keywords such as error messages, service name, or symptom visible on screen or reported by user.",
                    }
                },
                "required": ["query"],
            },
        ),
        types.FunctionDeclaration(
            name="get_recent_deployments",
            description=(
                "Tier 1 Read-Only: Retrieve recent deployment records from DEPLOY-LOG and inspect "
                "live version state for a specific service."
            ),
            behavior="NON_BLOCKING",
            parameters={
                "type": "OBJECT",
                "properties": {
                    "service": {
                        "type": "STRING",
                        "description": "Exact microservice name visible on screen or reported by the engineer.",
                    }
                },
                "required": ["service"],
            },
        ),
        types.FunctionDeclaration(
            name="fetch_service_logs_metrics",
            description=(
                "Tier 1 Read-Only: Query live service health, error rates, active configuration flags, "
                "and recent structured logs if a telemetry connector is configured for that exact service."
            ),
            behavior="NON_BLOCKING",
            parameters={
                "type": "OBJECT",
                "properties": {
                    "service": {
                        "type": "STRING",
                        "description": "Exact microservice name visible on screen or reported by the engineer.",
                    }
                },
                "required": ["service"],
            },
        ),
        types.FunctionDeclaration(
            name="update_hypotheses",
            description=(
                "Tier 1 Investigation State: Publish or refine ranked root-cause hypotheses with confidence "
                "levels, evidence bullets, document citations, and uncertainty warnings to the SRE dashboard."
            ),
            behavior="NON_BLOCKING",
            parameters={
                "type": "OBJECT",
                "properties": {
                    "hypotheses": {
                        "type": "ARRAY",
                        "description": "Ranked list of hypotheses (highest confidence first).",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "id": {"type": "STRING"},
                                "title": {"type": "STRING"},
                                "confidence": {
                                    "type": "STRING",
                                    "description": "One of: High, Medium, Low",
                                },
                                "confidence_score": {"type": "INTEGER"},
                                "summary": {"type": "STRING"},
                                "evidence": {
                                    "type": "ARRAY",
                                    "items": {"type": "STRING"},
                                },
                                "citations": {
                                    "type": "ARRAY",
                                    "items": {"type": "STRING"},
                                },
                                "uncertainty_warning": {"type": "STRING"},
                            },
                            "required": ["id", "title", "confidence", "confidence_score", "summary"],
                        },
                    }
                },
                "required": ["hypotheses"],
            },
        ),
        types.FunctionDeclaration(
            name="update_blast_radius",
            description=(
                "Tier 1 Investigation State: Dynamically update the Live Blast Radius Map in the UI "
                "for ANY service being investigated (e.g. payments-api, auth-service, orders-api) "
                "with upstream callers, downstream dependencies, and health/impact status."
            ),
            behavior="NON_BLOCKING",
            parameters={
                "type": "OBJECT",
                "properties": {
                    "service": {"type": "STRING"},
                    "version": {"type": "STRING"},
                    "core_status": {
                        "type": "STRING",
                        "description": "One of: HEALTHY, IMPACTED, CRITICAL, ISOLATED, UNKNOWN",
                    },
                    "core_sublabel": {"type": "STRING"},
                    "upstream": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "name": {"type": "STRING"},
                                "sublabel": {"type": "STRING"},
                                "status": {"type": "STRING"},
                            },
                            "required": ["name"],
                        },
                    },
                    "downstream": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "name": {"type": "STRING"},
                                "sublabel": {"type": "STRING"},
                                "status": {"type": "STRING"},
                            },
                            "required": ["name"],
                        },
                    },
                },
                "required": ["service", "core_status"],
            },
        ),
        types.FunctionDeclaration(
            name="propose_rollback_deployment",
            description=(
                "Tier 2 Human-Approval-Gated Remediation: Queue a production rollback proposal for "
                "explicit human SRE approval in the UI. NEVER executes rollback directly."
            ),
            behavior="NON_BLOCKING",
            parameters={
                "type": "OBJECT",
                "properties": {
                    "service": {
                        "type": "STRING",
                        "description": "Target microservice name, e.g. 'orders-api'.",
                    },
                    "target_version": {
                        "type": "STRING",
                        "description": "Healthy baseline version to roll back to, e.g. 'v2.14.1'.",
                    },
                    "reason": {
                        "type": "STRING",
                        "description": "Concise evidence-backed justification for the rollback.",
                    },
                    "runbook_id": {
                        "type": "STRING",
                        "description": "Authorizing runbook ID, e.g. 'RB-104'.",
                    },
                },
                "required": ["service", "target_version", "reason", "runbook_id"],
            },
        ),
    ]


async def execute_tool_call(name: str, args: dict[str, Any]) -> dict[str, Any]:
    """Execute a Tier 1 or Tier 2 tool and broadcast structured events to UI."""
    call_id = f"tc-{uuid.uuid4().hex[:8]}"
    tier: Any = (
        "TIER_2_HUMAN_GATED" if name == "propose_rollback_deployment" else "TIER_1_READ_ONLY"
    )
    record = ToolCallRecord(
        id=call_id,
        tool_name=name,
        tier=tier,
        arguments=args,
        status="running",
        started_at=now_iso(),
    )
    incident_state.tool_calls.append(record)
    await incident_state.broadcast_event({"type": "tool_call", "tool_call": record.model_dump()})

    t0 = time.perf_counter()
    citations: list[str] = []
    result: dict[str, Any] = {}
    summary = ""
    final_status: Any = "completed"

    try:
        if name == "search_knowledge_base":
            query = str(args.get("query", "")).strip()
            local_hits = [h.model_dump() for h in kb_service.search(query, top_k=4)] if query else []
            jira_hits = await connector_manager.search_jira_issues(query) if query else []
            conf_hits = await connector_manager.search_confluence_pages(query) if query else []
            all_hits = local_hits + conf_hits + jira_hits

            citations = [str(h["source_id"]) for h in all_hits]
            for cid in citations:
                incident_state.register_citation(cid)
            if all_hits:
                step = incident_state.mark_checklist_step(
                    "CHK-3",
                    True,
                    "IncidentPilot (Tier 1)",
                    f"Cited {', '.join(citations[:5])}",
                )
                if step:
                    await incident_state.broadcast_event(
                        {
                            "type": "checklist_updated",
                            "checklist": [c.model_dump() for c in incident_state.checklist],
                        }
                    )
            result = {
                "query": query,
                "hit_count": len(all_hits),
                "hits": all_hits,
                "connected_sources": {
                    "local_kb": True,
                    "confluence": connector_manager.is_connected("confluence"),
                    "jira": connector_manager.is_connected("jira"),
                },
                "note": (
                    "Only cite hits that actually match the service and symptom under investigation."
                    if all_hits
                    else "No matching documents found in /knowledge_base or connected Jira/Confluence."
                ),
            }
            summary = f"Found {len(all_hits)} docs ({', '.join(citations[:5]) or 'none'}) for '{query}'"

        elif name == "get_recent_deployments":
            service = str(args.get("service", "")).strip()
            if service:
                incident_state.service = service
            github_deploys = await connector_manager.fetch_github_deployments(service)

            if not _is_orders_service(service) and not github_deploys:
                result = {
                    "service": service,
                    "found": False,
                    "deployments": [],
                    "message": (
                        f"No deployment log integration is configured for '{service}'. "
                        "Connect GitHub in the Integrations sidebar or verify recent deployments on screen."
                    ),
                }
                summary = f"No deployment connector configured for '{service}'"
            else:
                deployments_out: list[dict[str, Any]] = []
                live_version = "unknown"
                live_status = "UNKNOWN"

                if _is_orders_service(service):
                    deploy_log = kb_service.get_deploy_log_json()
                    incident_state.register_citation("DEPLOY-LOG")
                    incident_state.register_citation("OPS-4412")
                    citations.extend(["DEPLOY-LOG", "OPS-4412"])
                    deployments_out = deploy_log.get("deployments", [])
                    incident_state.last_deployments = deploy_log
                    try:
                        async with httpx.AsyncClient(timeout=4.0) as client:
                            resp = await client.get(f"{settings.orders_api_url}/admin/status")
                            if resp.status_code == 200:
                                data = resp.json()
                                live_version = data.get("current_version", "unknown")
                                live_status = data.get("status", "UNKNOWN")
                                incident_state.last_service_status = data
                    except Exception as exc:
                        live_status = f"ERROR: {exc}"

                if github_deploys:
                    citations.append(f"GITHUB:{github_deploys['repo']}")
                    incident_state.register_citation(f"GITHUB:{github_deploys['repo']}")

                step = incident_state.mark_checklist_step(
                    "CHK-2",
                    True,
                    "IncidentPilot (Tier 1)",
                    f"Checked deployments for {service}" + (f" (GitHub: {github_deploys['repo']})" if github_deploys else ""),
                )
                if step:
                    await incident_state.broadcast_event(
                        {
                            "type": "checklist_updated",
                            "checklist": [c.model_dump() for c in incident_state.checklist],
                        }
                    )
                result = {
                    "service": service,
                    "found": True,
                    "live_runtime_version": live_version,
                    "live_runtime_status": live_status,
                    "deployments": deployments_out,
                    "github": github_deploys,
                }
                summary = f"Deployments checked for {service}" + (
                    f" + GitHub {github_deploys['repo']}" if github_deploys else ""
                )
                if _is_orders_service(service):
                    hyps = incident_state.correlate_hypotheses_from_telemetry()
                    if hyps:
                        await incident_state.broadcast_event(
                            {"type": "hypotheses", "hypotheses": [h.model_dump() for h in hyps]}
                        )

        elif name == "fetch_service_logs_metrics":
            service = str(args.get("service", "")).strip()
            if service:
                incident_state.service = service
            otel_logs = connector_manager.query_otel_logs(service) if connector_manager.is_connected("otel") else []
            otel_pull = await connector_manager.fetch_otel_pull(service) if connector_manager.is_connected("otel") else None

            if not _is_orders_service(service) and not otel_logs and not otel_pull:
                result = {
                    "service": service,
                    "reachable": False,
                    "message": (
                        f"No direct server or OpenTelemetry logs found for '{service}'. "
                        "Connect OpenTelemetry in the Integrations sidebar (Push or Pull) OR open "
                        f"logs for '{service}' on your shared screen for visual inspection."
                    ),
                }
                summary = f"No live telemetry/OTel logs for '{service}' — connect OTel or share log view"
            elif not _is_orders_service(service):
                step = incident_state.mark_checklist_step(
                    "CHK-1",
                    True,
                    "IncidentPilot (Tier 1)",
                    f"Read {len(otel_logs)} OpenTelemetry logs for {service}",
                )
                if step:
                    await incident_state.broadcast_event(
                        {"type": "checklist_updated", "checklist": [c.model_dump() for c in incident_state.checklist]}
                    )
                result = {
                    "service": service,
                    "source": "opentelemetry",
                    "otel_logs": otel_logs,
                    "otel_pull_response": otel_pull,
                }
                summary = f"Fetched {len(otel_logs)} OpenTelemetry logs for '{service}'"
            else:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    resp = await client.get(f"{settings.orders_api_url}/admin/status")
                    resp.raise_for_status()
                    data = resp.json()

                if otel_logs:
                    data["otel_logs"] = otel_logs
                if otel_pull:
                    data["otel_pull_response"] = otel_pull

                incident_state.last_service_status = data
                result = data
                ver = data.get("current_version")
                db_max = data.get("config_flags", {}).get("DB_MAX_CONNECTIONS")
                err_rate = data.get("metrics", {}).get("error_rate_pct")
                summary = f"{service} {ver}: status={data.get('status')}, DB_MAX_CONNECTIONS={db_max}, error_rate={err_rate}%"

                step = incident_state.mark_checklist_step(
                    "CHK-1",
                    True,
                    "IncidentPilot (Tier 1)",
                    summary,
                )
                if step:
                    await incident_state.broadcast_event(
                        {
                            "type": "checklist_updated",
                            "checklist": [c.model_dump() for c in incident_state.checklist],
                        }
                    )

                hyps = incident_state.correlate_hypotheses_from_telemetry()
                if hyps:
                    await incident_state.broadcast_event(
                        {"type": "hypotheses", "hypotheses": [h.model_dump() for h in hyps]}
                    )
                await incident_state.broadcast_event({"type": "service_health", "health": data})

        elif name == "update_hypotheses":
            raw_hyps = args.get("hypotheses", [])
            parsed: list[Hypothesis] = []
            for idx, item in enumerate(raw_hyps):
                conf = str(item.get("confidence", "Medium")).capitalize()
                if conf not in {"High", "Medium", "Low"}:
                    conf = "Medium"
                cits = [str(c) for c in item.get("citations", [])]
                for c in cits:
                    incident_state.register_citation(c)
                    citations.append(c)
                parsed.append(
                    Hypothesis(
                        id=str(item.get("id") or f"H{idx + 1}"),
                        title=str(item.get("title", "Unnamed hypothesis")),
                        confidence=conf,  # type: ignore[arg-type]
                        confidence_score=max(0, min(100, int(item.get("confidence_score", 50)))),
                        summary=str(item.get("summary", "")),
                        evidence=[str(e) for e in item.get("evidence", [])],
                        citations=cits,
                        uncertainty_warning=item.get("uncertainty_warning"),
                    )
                )
            if parsed:
                incident_state.hypotheses = parsed
                await incident_state.broadcast_event(
                    {"type": "hypotheses", "hypotheses": [h.model_dump() for h in parsed]}
                )
            result = {"ok": True, "hypothesis_count": len(parsed)}
            summary = f"Published {len(parsed)} ranked root-cause hypotheses"

        elif name == "update_blast_radius":
            svc = str(args.get("service", incident_state.service or "unknown-service")).strip()
            incident_state.service = svc
            valid_statuses = {"HEALTHY", "IMPACTED", "CRITICAL", "ISOLATED", "UNKNOWN"}

            def _norm_status(val: Any) -> Any:
                s = str(val or "UNKNOWN").upper()
                return s if s in valid_statuses else "UNKNOWN"

            up_nodes = [
                BlastRadiusNode(
                    name=str(item.get("name", "upstream")),
                    sublabel=str(item.get("sublabel", "")),
                    status=_norm_status(item.get("status", "IMPACTED")),
                )
                for item in (args.get("upstream") or [])
                if isinstance(item, dict)
            ]
            down_nodes = [
                BlastRadiusNode(
                    name=str(item.get("name", "dependency")),
                    sublabel=str(item.get("sublabel", "")),
                    status=_norm_status(item.get("status", "UNKNOWN")),
                )
                for item in (args.get("downstream") or [])
                if isinstance(item, dict)
            ]
            topo = BlastRadiusTopology(
                service=svc,
                version=str(args.get("version") or ""),
                core_status=_norm_status(args.get("core_status", "IMPACTED")),
                core_sublabel=str(args.get("core_sublabel") or ""),
                source_doc=incident_state.cited_doc_ids[0] if incident_state.cited_doc_ids else None,
                upstream=up_nodes,
                downstream=down_nodes,
            )
            incident_state.custom_blast_radius = topo
            result = {"ok": True, "service": svc, "core_status": topo.core_status}
            summary = f"Updated Live Blast Radius Map for '{svc}' ({topo.core_status})"

        elif name == "propose_rollback_deployment":
            service = str(args.get("service", "")).strip()
            if not _is_orders_service(service):
                final_status = "error"
                result = {
                    "ok": False,
                    "message": (
                        f"Automated rollback API is only wired to 'orders-api', not '{service}'. "
                        "Provide the manual rollback CLI command and ask the engineer to run it safely."
                    ),
                }
                summary = f"No automated rollback connector for '{service}'"
            else:
                target_version = str(args.get("target_version", "v2.14.1"))
                reason = str(args.get("reason", "Rollback recommended per RB-104"))
                runbook_id = str(args.get("runbook_id", "RB-104"))
                incident_state.register_citation(runbook_id)
                citations = [runbook_id]

                existing_pending = next(
                    (
                        a
                        for a in incident_state.pending_actions.values()
                        if a.status == "PENDING_APPROVAL"
                        and a.service == service
                        and a.target_version == target_version
                    ),
                    None,
                )
                if existing_pending:
                    action = existing_pending
                else:
                    action = PendingAction(
                        action_id=f"act-{uuid.uuid4().hex[:8]}",
                        action_type="ROLLBACK_DEPLOYMENT",
                        service=service,
                        target_version=target_version,
                        reason=reason,
                        runbook_id=runbook_id,
                        status="PENDING_APPROVAL",
                        created_at=now_iso(),
                    )
                    incident_state.pending_actions[action.action_id] = action

                final_status = "queued"
                summary = f"Queued human approval gate {action.action_id}: rollback {service} -> {target_version}"
                result = {
                    "action_id": action.action_id,
                    "status": "PENDING_APPROVAL",
                    "message": (
                        "Rollback action queued for human approval in the UI. "
                        "Ask the engineer to review and click Approve."
                    ),
                }
                await incident_state.broadcast_event(
                    {"type": "approval_required", "action": action.model_dump()}
                )
        else:
            final_status = "error"
            result = {"error": f"Unknown tool: {name}"}
            summary = f"Unknown tool: {name}"

    except Exception as exc:
        final_status = "error"
        result = {"error": str(exc)}
        summary = f"Tool error: {exc}"

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    record.status = final_status
    record.summary = summary
    record.citations = list(dict.fromkeys(citations))
    record.duration_ms = elapsed_ms

    if tier == "TIER_1_READ_ONLY" and final_status == "completed":
        incident_state.mark_first_evidence()
    if incident_state.hypotheses:
        incident_state.mark_first_hypothesis()

    audit_tier: Any = (
        "TIER_2_HUMAN_GATE" if name == "propose_rollback_deployment" else "TIER_1_READ_ONLY"
    )
    audit = incident_state.add_audit_log(
        actor="IncidentPilot (Gemini Live)",
        tier=audit_tier,
        event_type=f"TOOL_{name.upper()}",
        summary=summary,
        status=final_status.upper(),
        details={"arguments": args, "citations": record.citations, "duration_ms": elapsed_ms},
    )

    await incident_state.broadcast_event({"type": "tool_result", "tool_call": record.model_dump()})
    await incident_state.broadcast_event(
        {"type": "evidence_cited", "cited_doc_ids": list(incident_state.cited_doc_ids)}
    )
    await incident_state.broadcast_event(
        {"type": "scorecard_updated", "scorecard": incident_state.compute_scorecard()}
    )
    await incident_state.broadcast_event(
        {"type": "blast_radius_updated", "blast_radius": incident_state.compute_blast_radius().model_dump()}
    )
    await incident_state.broadcast_event({"type": "audit_log", "entry": audit.model_dump()})

    return result
