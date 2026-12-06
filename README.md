# IncidentPilot — Voice-First Enterprise SRE Investigation Partner

**Team:** OpsBeacon | **Problem Statement:** PS1 – Voice-Powered Enterprise Knowledge & Decision Agent | **Hackathon:** Build with Google Gemini

IncidentPilot connects live incident voice/text triage (**Gemini Multimodal Live API** with native bidirectional audio, sub-second barge-in, and English/Hinglish code-switching) with grounded enterprise knowledge retrieval, ranked root-cause hypotheses, and a strict **Two-Tier Human-Approval Gate** before any production remediation executes.

---

## Architecture & Repository Structure

```text
IncidentPilot/
├── demo-orders-api/     # Port 8001: Breakable target microservice (HTTP 500 fault injection & rollback)
├── backend/             # Port 8000: FastAPI orchestrator, 2-tier tool runner & Gemini Live WS bridge
├── knowledge_base/      # 6 enterprise docs (runbooks, postmortems, deployment log, architecture, ticket)
└── frontend/            # Port 3000: Next.js 15 + React 19 + Tailwind CSS 3-panel SRE console
```

### Two-Tier Tool Governance & Enterprise Capabilities
1. **Tier 1 (Auto-Executed Read-Only Tools)**
   - `search_knowledge_base(query)` — Grounded snippet search across `/knowledge_base` with exact `source_id` citations (`RB-104`, `RB-208`, `INC-2026-089`, `OPS-4412`, `orders-service`) and Hinglish/regional keyword support.
   - `get_recent_deployments(service)` — Correlates `DEPLOY-LOG.json` with live target version state.
   - `fetch_service_logs_metrics(service)` — Queries `demo-orders-api /admin/status` for live Golden Signals (5xx error rate, p99 latency, `DB_MAX_CONNECTIONS`) and structured logs.
   - `update_hypotheses(hypotheses)` — Publishes ranked causes (`High`/`Medium`/`Low`) and uncertainty warnings to the console.
2. **Tier 2 (RBAC-Enforced Human-Approval-Gated Remediation)**
   - `propose_rollback_deployment(service, target_version, reason, runbook_id)` — Queues a `PENDING_APPROVAL` action card in the UI.
   - **Layer 5 RBAC Enforcement**: Only `SRE_APPROVER` and `INCIDENT_COMMANDER` roles can approve/reject rollbacks (`VIEWER` returns `403 Forbidden` and writes a `SECURITY_RBAC` audit entry).
3. **Interactive Guided Troubleshooting & Cloud Firestore Persistence**
   - `RB-104` / `RB-208` diagnostic steps auto-check as Tier 1/2 tools complete and can be manually toggled (`POST /api/checklist/{step_id}/toggle`).
   - Incident snapshots and immutable audit logs persist to **Cloud Firestore** when `FIRESTORE_ENABLED=true` (falling back cleanly to in-memory locally).
4. **Multi-Regional Voice & Live Barge-In**
   - Supports live language switching (`Auto EN + Hinglish`, `Hindi`, `Marathi`, `Tamil`, `Telugu`, `Bengali`) over `gemini-3.8-live`.

---

## Running Locally (Windows PowerShell / macOS / Linux)

Open **3 terminals** from `d:\IncidentPilot` (or your repo root):

### Terminal 1 — `demo-orders-api` (Port 8001)
```powershell
cd demo-orders-api
.\.venv\Scripts\Activate.ps1    # macOS/Linux: source .venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

### Terminal 2 — `backend` (Port 8000)
First configure credentials in `backend/.env` (copy from `backend/.env.example`):
```powershell
cd backend
Copy-Item .env.example .env
# Edit .env to set GEMINI_API_KEY=... (or GOOGLE_GENAI_USE_VERTEXAI=true + GOOGLE_CLOUD_PROJECT)
.\.venv\Scripts\Activate.ps1    # macOS/Linux: source .venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

### Terminal 3 — `frontend` (Port 3000)
```powershell
cd frontend
Copy-Item .env.example .env.local
npm run dev
```

Open **http://localhost:3000** in Chrome or Edge.

---

## Live Hackathon Demo Walkthrough

1. Verify the top badge reads `orders-api: HEALTHY v2.14.1` (`DB_MAX_CONNECTIONS=50`).
2. Click **Simulate Outage (Deploy v2.14.2)** — the badge flips to `CRITICAL 500 v2.14.2` (`DB_MAX_CONNECTIONS=1`).
3. Click **Start Live Mic** (or type/click a Hinglish or English prompt):
   - *"Yaar prod mein orders-api pe 500 errors aa rahe hain deploy ke baad, check karo kya hua?"*
4. Watch IncidentPilot autonomously invoke Tier 1 tools (`fetch_service_logs_metrics`, `get_recent_deployments`, `search_knowledge_base`), rank `H1: DB Connection Pool Exhaustion` with citations (`DEPLOY-LOG`, `OPS-4412`, `RB-104`, `INC-2026-089`), and queue the **Tier 2 Human Approval Card**.
5. Speak over the agent at any time to demonstrate **sub-second Gemini Live barge-in**.
6. Click **Approve & Execute** on the Human Approval Card — backend rolls back `demo-orders-api` to `v2.14.1`, verifies `GET /health` returns `200 OK`, logs the audit trail, and IncidentPilot verbally confirms recovery.
7. Click **Export Handover RCA** to copy or download the Markdown post-incident report.

---

## Deploying to Google Cloud Run (with Hackathon GCP Credits)

Set your project and region (PowerShell):
```powershell
$PROJECT_ID = "your-gcp-project-id"
$REGION = "us-central1"
gcloud config set project $PROJECT_ID
gcloud services enable run.googleapis.com artifactregistry.googleapis.com aiplatform.googleapis.com cloudbuild.googleapis.com firestore.googleapis.com
gcloud artifacts repositories create incidentpilot --repository-format=docker --location=$REGION
```

### 1. Deploy `demo-orders-api`
```powershell
gcloud run deploy demo-orders-api `
  --source ./demo-orders-api `
  --region $REGION `
  --allow-unauthenticated `
  --port 8001 `
  --min-instances 0 `
  --max-instances 2

$ORDERS_API_URL = (gcloud run services describe demo-orders-api --region $REGION --format="value(status.url)")
```

### 2. Deploy `backend` (Orchestrator + Gemini Live API via Vertex AI)
```powershell
$BACKEND_IMAGE = "$REGION-docker.pkg.dev/$PROJECT_ID/incidentpilot/backend:latest"
gcloud builds submit . --config cloudbuild.backend.yaml --substitutions "_IMAGE_URI=$BACKEND_IMAGE"

gcloud run deploy incidentpilot-backend `
  --image $BACKEND_IMAGE `
  --region $REGION `
  --allow-unauthenticated `
  --port 8000 `
  --timeout 3600 `
  --session-affinity `
  --min-instances 0 `
  --max-instances 2 `
  --set-env-vars "GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=$PROJECT_ID,GOOGLE_CLOUD_LOCATION=$REGION,GEMINI_LIVE_MODEL=gemini-3.8-live,FIRESTORE_ENABLED=true,ORDERS_API_URL=$ORDERS_API_URL,ALLOWED_ORIGINS=*"

$BACKEND_URL = (gcloud run services describe incidentpilot-backend --region $REGION --format="value(status.url)")
$WS_URL = ($BACKEND_URL -replace '^https://', 'wss://') + "/ws/live"
```
*(Ensure the Cloud Run compute service account has `roles/aiplatform.user` and `roles/datastore.user` IAM roles.)*

### 3. Deploy `frontend`
```powershell
$FRONTEND_IMAGE = "$REGION-docker.pkg.dev/$PROJECT_ID/incidentpilot/frontend:latest"
gcloud builds submit . --config cloudbuild.frontend.yaml --substitutions "_IMAGE_URI=$FRONTEND_IMAGE,_BACKEND_URL=$BACKEND_URL,_WS_URL=$WS_URL,_ORDERS_API_URL=$ORDERS_API_URL"

gcloud run deploy incidentpilot-frontend `
  --image $FRONTEND_IMAGE `
  --region $REGION `
  --allow-unauthenticated `
  --port 3000 `
  --min-instances 0 `
  --max-instances 2
```
