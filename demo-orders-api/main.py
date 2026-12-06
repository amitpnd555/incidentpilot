"""
demo-orders-api — Breakable Target Microservice for IncidentPilot (Port 8001).

Simulates live production HTTP 500 outages caused by DB_MAX_CONNECTIONS=1
on release v2.14.2 and real rollbacks back to healthy baseline v2.14.1.
"""

from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import os
from typing import Any
import uuid

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

app = FastAPI(
    title="orders-api (Demo Target Microservice)",
    version="2.14.1",
    description="Breakable orders microservice for IncidentPilot live incident demos.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ServiceState:
    """In-memory operational state and structured log ring buffer."""

    def __init__(self) -> None:
        self.service: str = "orders-api"
        self.current_version: str = "v2.14.1"
        self.db_max_connections: int = 50
        self.worker_concurrency: int = 16
        self.error_rate_pct: float = 0.02
        self.p99_latency_ms: int = 42
        self.active_db_connections: int = 12
        self.total_requests: int = 14820
        self.failed_requests: int = 3
        self.logs: deque[dict[str, Any]] = deque(maxlen=100)
        self._seed_healthy_logs()

    def _now_iso(self) -> str:
        return datetime.now(timezone.utc).isoformat()

    def add_log(
        self,
        level: str,
        message: str,
        endpoint: str = "/api/orders",
        status_code: int = 200,
        extra: dict[str, Any] | None = None,
    ) -> None:
        entry: dict[str, Any] = {
            "timestamp": self._now_iso(),
            "level": level,
            "service": self.service,
            "version": self.current_version,
            "endpoint": endpoint,
            "status_code": status_code,
            "trace_id": str(uuid.uuid4())[:8],
            "message": message,
        }
        if extra:
            entry["meta"] = extra
        self.logs.append(entry)

    def _seed_healthy_logs(self) -> None:
        self.add_log("INFO", "orders-api v2.14.1 initialized with DB_MAX_CONNECTIONS=50", "/startup", 200)
        self.add_log("INFO", "GET /api/orders completed in 28ms (pool_active=11/50)", "/api/orders", 200)
        self.add_log("INFO", "GET /health check passed (postgres=ok, redis=ok)", "/health", 200)

    def inject_fault(self) -> None:
        self.current_version = "v2.14.2"
        self.db_max_connections = 1
        self.error_rate_pct = 94.6
        self.p99_latency_ms = 4890
        self.active_db_connections = 1
        self.failed_requests += 47

        self.add_log(
            "WARN",
            "ci-deploy-bot promoted orders-api v2.14.2 (ticket OPS-4412): DB_MAX_CONNECTIONS changed 50 -> 1",
            "/deploy",
            200,
            {"deployed_by": "ci-deploy-bot", "ticket": "OPS-4412"},
        )
        self.add_log(
            "ERROR",
            "ConnectionPoolTimeoutError: pool exhausted, max_connections=1 (wait_time=3002ms, waiting_threads=15)",
            "/api/orders",
            500,
            {"db_max_connections": 1, "active_connections": 1},
        )
        self.add_log(
            "ERROR",
            "HTTP 500 Internal Server Error on GET /api/orders: failed to acquire database connection within 3000ms",
            "/api/orders",
            500,
            {"error_type": "ConnectionPoolTimeoutError"},
        )
        self.add_log(
            "CRITICAL",
            "HTTP 500 Internal Server Error on GET /health: ConnectionPoolTimeoutError: pool exhausted, max_connections=1",
            "/health",
            500,
            {"error_rate_pct": self.error_rate_pct},
        )

    def rollback(self, target_version: str = "v2.14.1") -> None:
        previous_version = self.current_version
        self.current_version = target_version
        self.db_max_connections = 50
        self.error_rate_pct = 0.02
        self.p99_latency_ms = 41
        self.active_db_connections = 10

        self.add_log(
            "INFO",
            f"Rollback executed: {previous_version} -> {self.current_version} (DB_MAX_CONNECTIONS restored 1 -> 50)",
            "/admin/rollback",
            200,
            {"previous_version": previous_version, "restored_version": self.current_version},
        )
        self.add_log(
            "INFO",
            "GET /health check passed: 200 OK (pool_active=10/50)",
            "/health",
            200,
        )
        self.add_log(
            "INFO",
            "GET /api/orders recovered: 200 OK in 31ms",
            "/api/orders",
            200,
        )


state = ServiceState()

SAMPLE_ORDERS = [
    {
        "order_id": "ORD-90412",
        "customer_id": "CUST-1840",
        "status": "CONFIRMED",
        "amount_inr": 4299.00,
        "items": 3,
    },
    {
        "order_id": "ORD-90413",
        "customer_id": "CUST-2291",
        "status": "PACKED",
        "amount_inr": 1850.50,
        "items": 1,
    },
    {
        "order_id": "ORD-90414",
        "customer_id": "CUST-7712",
        "status": "SHIPPED",
        "amount_inr": 9120.00,
        "items": 5,
    },
]


class RollbackRequest(BaseModel):
    target_version: str = "v2.14.1"
    approved_by: str = "oncall-sre"
    reason: str = "Human-approved rollback via IncidentPilot"


@app.get("/health")
def health() -> JSONResponse:
    state.total_requests += 1
    if state.current_version == "v2.14.2":
        state.failed_requests += 1
        err_msg = "ConnectionPoolTimeoutError: pool exhausted, max_connections=1"
        state.add_log("ERROR", f"GET /health failed: {err_msg}", "/health", 500)
        return JSONResponse(
            status_code=500,
            content={
                "status": "CRITICAL",
                "service": state.service,
                "version": state.current_version,
                "error": err_msg,
                "db_max_connections": state.db_max_connections,
            },
        )

    return JSONResponse(
        status_code=200,
        content={
            "status": "HEALTHY",
            "service": state.service,
            "version": state.current_version,
            "db_max_connections": state.db_max_connections,
        },
    )


@app.get("/api/orders")
def list_orders() -> JSONResponse:
    state.total_requests += 1
    if state.current_version == "v2.14.2":
        state.failed_requests += 1
        err_msg = "ConnectionPoolTimeoutError: pool exhausted, max_connections=1"
        state.add_log("ERROR", f"GET /api/orders failed: {err_msg}", "/api/orders", 500)
        return JSONResponse(
            status_code=500,
            content={
                "error": "Internal Server Error",
                "detail": err_msg,
                "service": state.service,
                "version": state.current_version,
                "db_max_connections": state.db_max_connections,
            },
        )

    state.add_log("INFO", "GET /api/orders returned 3 orders in 29ms", "/api/orders", 200)
    return JSONResponse(
        status_code=200,
        content={
            "service": state.service,
            "version": state.current_version,
            "orders": SAMPLE_ORDERS,
        },
    )


@app.get("/admin/status")
def admin_status() -> dict[str, Any]:
    is_healthy = state.current_version == "v2.14.1"
    return {
        "service": state.service,
        "status": "HEALTHY" if is_healthy else "CRITICAL",
        "current_version": state.current_version,
        "config_flags": {
            "DB_MAX_CONNECTIONS": state.db_max_connections,
            "WORKER_CONCURRENCY": state.worker_concurrency,
        },
        "metrics": {
            "error_rate_pct": state.error_rate_pct,
            "p99_latency_ms": state.p99_latency_ms,
            "active_db_connections": state.active_db_connections,
            "total_requests": state.total_requests,
            "failed_requests": state.failed_requests,
        },
        "recent_logs": list(state.logs)[-25:],
    }


@app.post("/admin/inject-fault")
def inject_fault() -> dict[str, Any]:
    state.inject_fault()
    return {
        "ok": True,
        "message": "Simulated deployment of orders-api v2.14.2 with DB_MAX_CONNECTIONS=1",
        "status": "CRITICAL",
        "current_version": state.current_version,
        "db_max_connections": state.db_max_connections,
    }


@app.post("/admin/rollback")
def rollback(payload: RollbackRequest | None = None) -> dict[str, Any]:
    target = payload.target_version if payload else "v2.14.1"
    state.rollback(target_version=target)
    return {
        "ok": True,
        "message": f"Service restored to {state.current_version} (DB_MAX_CONNECTIONS={state.db_max_connections})",
        "status": "HEALTHY",
        "current_version": state.current_version,
        "db_max_connections": state.db_max_connections,
    }


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8001"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
