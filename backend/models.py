"""Pydantic domain models for IncidentPilot."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class KnowledgeDocument(BaseModel):
    id: str
    title: str
    type: str
    service: str
    last_updated: str
    filename: str
    relative_path: str
    content: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class KnowledgeSearchHit(BaseModel):
    source_id: str
    title: str
    type: str
    service: str
    score: float
    snippet: str


class Hypothesis(BaseModel):
    id: str
    title: str
    confidence: Literal["High", "Medium", "Low"]
    confidence_score: int = Field(ge=0, le=100)
    summary: str
    evidence: list[str] = Field(default_factory=list)
    citations: list[str] = Field(default_factory=list)
    uncertainty_warning: str | None = None


class ToolCallRecord(BaseModel):
    id: str
    tool_name: str
    tier: Literal["TIER_1_READ_ONLY", "TIER_2_HUMAN_GATED"]
    arguments: dict[str, Any] = Field(default_factory=dict)
    status: Literal["running", "completed", "queued", "error"]
    summary: str = ""
    citations: list[str] = Field(default_factory=list)
    started_at: str
    duration_ms: int | None = None


class ChecklistStep(BaseModel):
    id: str
    title: str
    runbook_id: str
    tier: Literal["TIER_1_READ_ONLY", "TIER_2_HUMAN_GATE", "MANUAL_SRE"]
    completed: bool = False
    completed_by: str | None = None
    completed_at: str | None = None
    notes: str = ""


class PendingAction(BaseModel):
    action_id: str
    action_type: str = "ROLLBACK_DEPLOYMENT"
    service: str
    target_version: str
    reason: str
    runbook_id: str
    status: Literal["PENDING_APPROVAL", "APPROVED_EXECUTED", "REJECTED", "FAILED"] = (
        "PENDING_APPROVAL"
    )
    created_at: str
    resolved_at: str | None = None
    resolved_by: str | None = None
    verification_status: str | None = None
    verification_detail: str | None = None


class AuditLogEntry(BaseModel):
    id: str
    timestamp: str
    actor: str
    tier: Literal["SYSTEM", "TIER_1_READ_ONLY", "TIER_2_HUMAN_GATE", "SECURITY_RBAC"]
    event_type: str
    summary: str
    status: str
    details: dict[str, Any] = Field(default_factory=dict)


class TranscriptEntry(BaseModel):
    id: str
    speaker: Literal["engineer", "agent", "system"]
    text: str
    timestamp: str
    is_final: bool = True


class BlastRadiusNode(BaseModel):
    name: str
    sublabel: str = ""
    status: Literal["HEALTHY", "IMPACTED", "CRITICAL", "ISOLATED", "UNKNOWN"] = "HEALTHY"


class BlastRadiusTopology(BaseModel):
    service: str
    version: str = ""
    core_status: Literal["HEALTHY", "IMPACTED", "CRITICAL", "ISOLATED", "UNKNOWN"] = "HEALTHY"
    core_sublabel: str = ""
    source_doc: str | None = None
    upstream: list[BlastRadiusNode] = Field(default_factory=list)
    downstream: list[BlastRadiusNode] = Field(default_factory=list)


class ActionDecisionRequest(BaseModel):
    approver: str = "Amit Pandey (Lead SRE)"
    role: Literal["SRE_APPROVER", "INCIDENT_COMMANDER", "VIEWER"] = "SRE_APPROVER"
    comment: str = ""


class ChecklistToggleRequest(BaseModel):
    actor: str = "Amit Pandey (Lead SRE)"
    completed: bool
    notes: str = ""
