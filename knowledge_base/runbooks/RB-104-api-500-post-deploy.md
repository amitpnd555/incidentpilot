---
id: RB-104
title: Post-Deployment HTTP 500/502 Triage and Rollback Runbook (orders-api)
type: runbook
service: orders-api
last_updated: 2026-11-28
owner: Core Commerce SRE
severity_scope: SEV-1 / SEV-2
---

# RB-104: Post-Deployment HTTP 500/502 Triage and Rollback (orders-api)

## Purpose
Standard operating procedure for diagnosing and mitigating sudden spikes in `HTTP 500` or `HTTP 502` responses on `orders-api` within 30 minutes of a production deployment.

## Immediate Triage Checklist (Tier 1 — Read-Only)
1. **Verify Service Health & Error Rate**
   - Query `/admin/status` or Grafana `orders-api / Golden Signals`.
   - Confirm whether `error_rate > 2.0%` or `5xx_count` spiked immediately following a release timestamp.
2. **Correlate Recent Deployments**
   - Inspect `DEPLOY-LOG` for deployments in the last 60 minutes.
   - Check configuration diffs (`env_diff`, `DB_MAX_CONNECTIONS`, `THREAD_POOL_SIZE`, feature flags).
3. **Inspect Structured Application Logs**
   - Look for `ConnectionPoolTimeoutError`, `OperationalError`, or upstream dependency timeouts.
   - If logs show `ConnectionPoolTimeoutError: pool exhausted, max_connections=1`, cross-reference **RB-208** and historical incident **INC-2026-089**.

## Rollback Criteria (Tier 2 — Human Approval Required)
Execute an immediate rollback to the last known healthy baseline release if **ALL** of the following hold:
- A deployment occurred within the last 30 minutes (`DEPLOY-LOG`).
- Production `HTTP 500` error rate exceeds `5%` on `/health` or `/api/orders`.
- No database schema migration was executed in the release (verify `schema_migration: false` in `DEPLOY-LOG` or change ticket).

## Safe Rollback Procedure
1. **Queue Rollback Approval**: Propose rollback of `orders-api` to the previous healthy tag (e.g., `v2.14.1`) citing `RB-104`.
2. **Human Gate**: Wait for explicit on-call SRE sign-off before triggering `/admin/rollback` or `kubectl rollout undo`.
3. **Post-Rollback Verification**:
   - Confirm `/health` returns `HTTP 200 OK`.
   - Confirm `DB_MAX_CONNECTIONS` is restored to baseline (`50`).
   - Monitor error rate for 5 minutes until it drops below `0.1%`.
   - Generate incident handover summary and notify `#ops-orders-alerts`.
