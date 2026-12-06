---
id: RB-208
title: Database Connection Pool Exhaustion & DB_MAX_CONNECTIONS Remediation
type: runbook
service: orders-api
last_updated: 2026-11-24
owner: Database Reliability Engineering (DBRE)
severity_scope: SEV-1 / SEV-2
---

# RB-208: Database Connection Pool Exhaustion (`ConnectionPoolTimeoutError`)

## Symptoms
- Elevated `HTTP 500 Internal Server Error` on read/write endpoints (`/api/orders`, `/health`).
- Structured logs contain:
  - `ConnectionPoolTimeoutError: pool exhausted, max_connections=1`
  - `TimeoutError: QueuePool limit of size 1 overflow 0 reached`
- Database CPU remains normal (< 25%) while API worker threads block waiting for connections.

## Common Root Causes
1. **`DB_MAX_CONNECTIONS` Misconfiguration**: Environment variable or Helm/Cloud Run override accidentally set to `1` (common when local dev/test defaults leak into production manifests).
2. **Long-running unindexed transactions**: Queries holding connections open > 5s.
3. **Replica lag or failover stall**: Postgres primary unreachable; look for `psycopg.OperationalError: connection refused` (different from pool exhaustion).

## Diagnostic Decision Tree
- **Case A (`DB_MAX_CONNECTIONS < 10` in prod)**:
  - High confidence (`>= 85%`) config regression from recent deployment.
  - Action: Do **not** hot-patch env vars manually in production if a clean previous artifact exists; follow **RB-104** to roll back to the previous known-good release (`DB_MAX_CONNECTIONS=50`).
- **Case B (`DB_MAX_CONNECTIONS == 50` and active connections == 50)**:
  - Check `pg_stat_activity` for lock contention or slow queries before scaling pods.
  - Escalate to DBRE on-call if database CPU > 85%.

## Verification Signals
- `DB_MAX_CONNECTIONS` equals `50` in `/admin/status`.
- Zero `ConnectionPoolTimeoutError` events over 60 seconds.
- `GET /health` and `GET /api/orders` consistently return `200 OK`.
