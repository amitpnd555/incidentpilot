---
id: orders-service
title: orders-api Service Architecture, Dependencies, SLOs & Rollback Rules
type: architecture
service: orders-api
last_updated: 2026-11-20
owner: Core Commerce Platform
tier: Tier-0 Critical
---

# Service Architecture: `orders-api`

## Overview
`orders-api` is the Tier-0 transactional microservice responsible for order creation, order lookup (`GET /api/orders`), and fulfillment state transitions.

## Dependency Map
- **Upstream Callers**: `api-gateway`, `checkout-web`, `mobile-bff`
- **Primary Datastore**: `orders-postgres-primary` (Cloud SQL PostgreSQL 16, max server connections: 500)
- **Connection Pooler**: PgBouncer / in-app SQLAlchemy pool (`DB_MAX_CONNECTIONS` baseline = `50` per pod)
- **Cache**: `orders-redis-cluster` (read-through cache for order status; non-blocking fallback to DB on miss)
- **Downstream Events**: Publishes `order.created` to `commerce-pubsub-topic`

## Observability & Log Locations (For Live Triage & Screen-Share Guidance)
- **Grafana Alert Dashboard**: `Core Commerce / orders-api Golden Signals` (panels: `5xx Error Rate`, `p99 Latency`, `DB Pool Saturation`)
- **Log Stream (Loki / Grafana Explore)**: `{service="orders-api", env="prod"} |= "ERROR"`
- **Kubernetes / Restricted Host CLI**: `kubectl logs -n prod -l app=orders-api --tail=100` (or `/var/log/orders-api/app.log` on VM hosts)
- **Demo / Sidecar Status Endpoint**: `GET http://localhost:8001/admin/status`

## Service Level Objectives (SLOs)
- **Availability SLO**: `99.95%` (`HTTP 2xx/3xx` over 30-day rolling window)
- **Latency SLO**: `p99 < 250ms` for `GET /api/orders`
- **Error Budget Alert Threshold**: Immediate SEV-1 page if `5xx > 5%` for 2 consecutive minutes.

## Rollback Safety Rules
1. **Stateless Releases**: All `v2.14.x` releases are backward-compatible and contain **no** destructive database schema migrations.
2. **Mandatory Human Gate**: Autonomous AI agents may run read-only diagnostics (`/health`, `/admin/status`, `DEPLOY-LOG`) without approval, **but MUST obtain explicit human SRE approval** before invoking `/admin/rollback` or altering production traffic.
3. **Baseline Config Contract**: Production pods must run with `DB_MAX_CONNECTIONS >= 50`. Values below `10` are strictly prohibited in production.
