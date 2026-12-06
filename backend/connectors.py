"""Pluggable Enterprise Connectors (GitHub, Jira, Confluence, OpenTelemetry) with masked secrets."""

from __future__ import annotations

import base64
from collections import deque
from datetime import datetime, timezone
import secrets
from typing import Any, Literal
import uuid

import httpx
from pydantic import BaseModel, Field

ProviderId = Literal["github", "jira", "confluence", "otel", "slack"]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _mask_secret(value: str | None) -> str:
    if not value:
        return ""
    if len(value) <= 6:
        return "•" * len(value)
    return f"{'•' * 8}{value[-4:]}"


class ConnectorStatusView(BaseModel):
    provider: ProviderId
    name: str
    connected: bool
    auth_method: str
    summary: str = ""
    last_checked: str | None = None
    last_error: str | None = None
    config_masked: dict[str, Any] = Field(default_factory=dict)


class ConnectorManager:
    """In-memory runtime store for user-supplied enterprise connector credentials."""

    def __init__(self) -> None:
        self._configs: dict[ProviderId, dict[str, Any]] = {}
        self._status_meta: dict[ProviderId, dict[str, Any]] = {
            "github": {"connected": False, "summary": "", "last_checked": None, "last_error": None},
            "jira": {"connected": False, "summary": "", "last_checked": None, "last_error": None},
            "confluence": {"connected": False, "summary": "", "last_checked": None, "last_error": None},
            "otel": {"connected": False, "summary": "", "last_checked": None, "last_error": None},
            "slack": {"connected": False, "summary": "", "last_checked": None, "last_error": None},
        }
        self.otel_ingest_token: str = f"otel_{secrets.token_urlsafe(12)}"
        self.otel_logs: deque[dict[str, Any]] = deque(maxlen=250)

    def reset(self) -> None:
        self.otel_logs.clear()

    def get_public_views(self) -> list[ConnectorStatusView]:
        definitions: list[tuple[ProviderId, str, str]] = [
            ("github", "GitHub", "Personal Access Token / Repo"),
            ("jira", "Jira Cloud / Server", "Email + API Token"),
            ("confluence", "Confluence", "Email + API Token"),
            ("otel", "OpenTelemetry Logs", "OTLP Push Token / Query Endpoint"),
            ("slack", "Slack / Webhook Alerts", "Incoming Webhook URL"),
        ]
        views: list[ConnectorStatusView] = []
        for pid, name, auth_method in definitions:
            raw = self._configs.get(pid, {})
            meta = self._status_meta[pid]
            masked: dict[str, Any] = {}
            for k, v in raw.items():
                if any(s in k.lower() for s in ("token", "secret", "password", "key")):
                    masked[k] = _mask_secret(str(v))
                else:
                    masked[k] = v
            if pid == "otel":
                masked.setdefault("ingest_token", self.otel_ingest_token)
                masked["ingested_log_count"] = len(self.otel_logs)
            views.append(
                ConnectorStatusView(
                    provider=pid,
                    name=name,
                    connected=bool(meta["connected"]),
                    auth_method=auth_method,
                    summary=str(meta.get("summary") or ""),
                    last_checked=meta.get("last_checked"),
                    last_error=meta.get("last_error"),
                    config_masked=masked,
                )
            )
        return views

    def is_connected(self, provider: ProviderId) -> bool:
        return bool(self._status_meta[provider]["connected"])

    def disconnect(self, provider: ProviderId) -> ConnectorStatusView:
        self._configs.pop(provider, None)
        self._status_meta[provider] = {
            "connected": False,
            "summary": "",
            "last_checked": _now_iso(),
            "last_error": None,
        }
        return next(v for v in self.get_public_views() if v.provider == provider)

    async def connect_and_test(
        self, provider: ProviderId, payload: dict[str, Any]
    ) -> ConnectorStatusView:
        cleaned = {k: (v.strip() if isinstance(v, str) else v) for k, v in payload.items()}

        try:
            if provider == "github":
                raw_repo = str(cleaned.get("owner_repo") or "").strip()
                # Normalize full GitHub URLs like https://github.com/owner/repo.git or /tree/dev
                for prefix in (
                    "https://github.com/",
                    "http://github.com/",
                    "github.com/",
                ):
                    if raw_repo.lower().startswith(prefix):
                        raw_repo = raw_repo[len(prefix) :]
                        break
                raw_repo = raw_repo.strip("/")
                if "/tree/" in raw_repo:
                    raw_repo = raw_repo.split("/tree/", 1)[0]
                if raw_repo.endswith(".git"):
                    raw_repo = raw_repo[:-4]
                parts = [p for p in raw_repo.split("/") if p]
                if len(parts) < 2:
                    raise ValueError(
                        "Provide repository as 'owner/repo' or full URL 'https://github.com/owner/repo'."
                    )
                repo = f"{parts[0]}/{parts[1]}"

                token = str(cleaned.get("token") or "")
                requested_branch = str(cleaned.get("branch") or "").strip()
                headers = {
                    "Accept": "application/vnd.github+json",
                    "User-Agent": "IncidentPilot-Connector",
                    "X-GitHub-Api-Version": "2022-11-28",
                }
                if token:
                    headers["Authorization"] = f"Bearer {token}"

                async with httpx.AsyncClient(timeout=8.0) as client:
                    resp = await client.get(f"https://api.github.com/repos/{repo}", headers=headers)
                    if resp.status_code == 404:
                        raise ValueError(
                            f"GitHub returned 404 for '{repo}'. Verify the owner/repo spelling, and if it is a private repo ensure your token has 'repo' (classic) or 'Metadata + Contents: Read' (fine-grained) access to this repo."
                        )
                    if resp.status_code >= 400:
                        raise ValueError(f"GitHub returned HTTP {resp.status_code}: {resp.text[:160]}")
                    info = resp.json()

                    branch = requested_branch or info.get("default_branch", "main")
                    if requested_branch:
                        br_resp = await client.get(
                            f"https://api.github.com/repos/{repo}/branches/{requested_branch}",
                            headers=headers,
                        )
                        if br_resp.status_code == 404:
                            raise ValueError(
                                f"Repository '{repo}' connected, but branch '{requested_branch}' was not found (default branch is '{info.get('default_branch', 'main')}')."
                            )

                self._configs["github"] = {
                    "owner_repo": repo,
                    "branch": branch,
                    "token": token,
                }
                self._status_meta["github"] = {
                    "connected": True,
                    "summary": f"Connected to {info.get('full_name', repo)} (branch: {branch})",
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "slack":
                webhook_url = str(cleaned.get("webhook_url") or "").strip()
                channel = str(cleaned.get("channel") or "#ops-orders-alerts").strip()
                if not webhook_url.startswith("https://") and not webhook_url.startswith("http://"):
                    raise ValueError("Provide a valid Slack / Teams / Discord incoming webhook URL.")
                self._configs["slack"] = {
                    "webhook_url": webhook_url,
                    "channel": channel,
                }
                self._status_meta["slack"] = {
                    "connected": True,
                    "summary": f"Webhook configured for {channel}",
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "jira":
                base_url = str(cleaned.get("base_url") or "").rstrip("/")
                email = str(cleaned.get("email") or "")
                api_token = str(cleaned.get("api_token") or "")
                project_key = str(cleaned.get("project_key") or "")
                if not base_url.startswith("http") or not email or not api_token:
                    raise ValueError("Provide Jira base_url, email, and api_token.")
                auth_header = self._basic_auth(email, api_token)
                async with httpx.AsyncClient(timeout=8.0) as client:
                    resp = await client.get(
                        f"{base_url}/rest/api/3/myself",
                        headers={"Authorization": auth_header, "Accept": "application/json"},
                    )
                    if resp.status_code >= 400:
                        raise ValueError(f"Jira returned HTTP {resp.status_code}: {resp.text[:160]}")
                    me = resp.json()
                self._configs["jira"] = {
                    "base_url": base_url,
                    "email": email,
                    "api_token": api_token,
                    "project_key": project_key,
                }
                self._status_meta["jira"] = {
                    "connected": True,
                    "summary": f"Authenticated as {me.get('displayName', email)}"
                    + (f" (Project {project_key})" if project_key else ""),
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "slack":
                webhook_url = str(cleaned.get("webhook_url") or "").strip()
                channel = str(cleaned.get("channel") or "#ops-orders-alerts").strip()
                if not webhook_url.startswith("https://") and not webhook_url.startswith("http://"):
                    raise ValueError("Provide a valid Slack / Teams / Discord incoming webhook URL.")
                self._configs["slack"] = {
                    "webhook_url": webhook_url,
                    "channel": channel,
                }
                self._status_meta["slack"] = {
                    "connected": True,
                    "summary": f"Webhook configured for {channel}",
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "confluence":
                base_url = str(cleaned.get("base_url") or "").rstrip("/")
                email = str(cleaned.get("email") or "")
                api_token = str(cleaned.get("api_token") or "")
                space_key = str(cleaned.get("space_key") or "")
                if not base_url.startswith("http") or not email or not api_token:
                    raise ValueError("Provide Confluence base_url (e.g. https://org.atlassian.net/wiki), email, and api_token.")
                auth_header = self._basic_auth(email, api_token)
                async with httpx.AsyncClient(timeout=8.0) as client:
                    resp = await client.get(
                        f"{base_url}/rest/api/space?limit=1",
                        headers={"Authorization": auth_header, "Accept": "application/json"},
                    )
                    if resp.status_code >= 400:
                        raise ValueError(f"Confluence returned HTTP {resp.status_code}: {resp.text[:160]}")
                self._configs["confluence"] = {
                    "base_url": base_url,
                    "email": email,
                    "api_token": api_token,
                    "space_key": space_key,
                }
                self._status_meta["confluence"] = {
                    "connected": True,
                    "summary": f"Connected to {base_url}" + (f" (Space {space_key})" if space_key else ""),
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "slack":
                webhook_url = str(cleaned.get("webhook_url") or "").strip()
                channel = str(cleaned.get("channel") or "#ops-orders-alerts").strip()
                if not webhook_url.startswith("https://") and not webhook_url.startswith("http://"):
                    raise ValueError("Provide a valid Slack / Teams / Discord incoming webhook URL.")
                self._configs["slack"] = {
                    "webhook_url": webhook_url,
                    "channel": channel,
                }
                self._status_meta["slack"] = {
                    "connected": True,
                    "summary": f"Webhook configured for {channel}",
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "otel":
                mode = str(cleaned.get("mode") or "push")
                query_url = str(cleaned.get("query_url") or "").rstrip("/")
                bearer_token = str(cleaned.get("bearer_token") or "")
                custom_token = str(cleaned.get("ingest_token") or "").strip()
                if custom_token:
                    self.otel_ingest_token = custom_token

                if mode == "pull" or query_url:
                    if not query_url.startswith("http"):
                        raise ValueError("Provide a valid http(s) OpenTelemetry / Loki query URL for Pull mode.")
                    headers = {"Accept": "application/json"}
                    if bearer_token:
                        headers["Authorization"] = f"Bearer {bearer_token}"
                    async with httpx.AsyncClient(timeout=6.0) as client:
                        resp = await client.get(query_url, headers=headers)
                        if resp.status_code >= 500:
                            raise ValueError(f"OTel query endpoint returned HTTP {resp.status_code}")

                self._configs["otel"] = {
                    "mode": "pull+push" if query_url else "push",
                    "query_url": query_url,
                    "bearer_token": bearer_token,
                    "ingest_token": self.otel_ingest_token,
                }
                self._status_meta["otel"] = {
                    "connected": True,
                    "summary": (
                        f"OTLP Push receiver active ({len(self.otel_logs)} logs buffered)"
                        + (f" + Pull URL configured" if query_url else "")
                    ),
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

            elif provider == "slack":
                webhook_url = str(cleaned.get("webhook_url") or "").strip()
                channel = str(cleaned.get("channel") or "#ops-orders-alerts").strip()
                if not webhook_url.startswith("https://") and not webhook_url.startswith("http://"):
                    raise ValueError("Provide a valid Slack / Teams / Discord incoming webhook URL.")
                self._configs["slack"] = {
                    "webhook_url": webhook_url,
                    "channel": channel,
                }
                self._status_meta["slack"] = {
                    "connected": True,
                    "summary": f"Webhook configured for {channel}",
                    "last_checked": _now_iso(),
                    "last_error": None,
                }

        except Exception as exc:
            self._status_meta[provider] = {
                "connected": False,
                "summary": "",
                "last_checked": _now_iso(),
                "last_error": str(exc),
            }
            raise

        return next(v for v in self.get_public_views() if v.provider == provider)

    def ingest_otel_payload(self, payload: dict[str, Any] | list[Any]) -> int:
        """Accept either standard OTLP ExportLogsServiceRequest JSON or simple log dicts."""
        records: list[dict[str, Any]] = []

        if isinstance(payload, list):
            for item in payload:
                if isinstance(item, dict):
                    records.append(self._normalize_simple_log(item))
        elif isinstance(payload, dict) and "resourceLogs" in payload:
            for rl in payload.get("resourceLogs", []):
                svc = self._extract_otlp_service(rl.get("resource", {}))
                for sl in rl.get("scopeLogs", []):
                    for lr in sl.get("logRecords", []):
                        body = lr.get("body", {})
                        msg = body.get("stringValue") if isinstance(body, dict) else str(body)
                        sev = str(lr.get("severityText") or "INFO").upper()
                        records.append(
                            {
                                "timestamp": _now_iso(),
                                "service": svc or "unknown-service",
                                "level": sev,
                                "message": str(msg or ""),
                                "trace_id": str(lr.get("traceId") or uuid.uuid4().hex[:8]),
                                "source": "otlp",
                            }
                        )
        elif isinstance(payload, dict):
            if "logs" in payload and isinstance(payload["logs"], list):
                for item in payload["logs"]:
                    if isinstance(item, dict):
                        records.append(self._normalize_simple_log(item))
            else:
                records.append(self._normalize_simple_log(payload))

        for rec in records:
            self.otel_logs.append(rec)

        if records:
            self._status_meta["otel"]["connected"] = True
            self._status_meta["otel"]["last_checked"] = _now_iso()
            self._status_meta["otel"]["summary"] = (
                f"OTLP Push receiver active ({len(self.otel_logs)} logs buffered)"
            )
        return len(records)

    def query_otel_logs(self, service: str) -> list[dict[str, Any]]:
        low = service.strip().lower()
        all_logs = list(self.otel_logs)
        if not low:
            return all_logs[-25:]
        matched = [
            l for l in all_logs
            if low in str(l.get("service", "")).lower()
            or low in str(l.get("message", "")).lower()
        ]
        return (matched or all_logs)[-25:]

    async def fetch_otel_pull(self, service: str) -> dict[str, Any] | None:
        cfg = self._configs.get("otel")
        if not cfg or not cfg.get("query_url"):
            return None
        headers = {"Accept": "application/json"}
        if cfg.get("bearer_token"):
            headers["Authorization"] = f"Bearer {cfg['bearer_token']}"
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(
                cfg["query_url"], params={"service": service}, headers=headers
            )
            resp.raise_for_status()
            return resp.json() if "json" in resp.headers.get("content-type", "") else {"raw": resp.text[:2000]}

    async def fetch_github_deployments(self, service: str) -> dict[str, Any] | None:
        if not self.is_connected("github"):
            return None
        cfg = self._configs["github"]
        repo = cfg["owner_repo"]
        branch = cfg.get("branch", "main")
        headers = {"Accept": "application/vnd.github+json"}
        if cfg.get("token"):
            headers["Authorization"] = f"Bearer {cfg['token']}"

        async with httpx.AsyncClient(timeout=8.0) as client:
            commits_resp = await client.get(
                f"https://api.github.com/repos/{repo}/commits",
                params={"sha": branch, "per_page": 5},
                headers=headers,
            )
            commits_data = commits_resp.json() if commits_resp.status_code == 200 else []
            runs_resp = await client.get(
                f"https://api.github.com/repos/{repo}/actions/runs",
                params={"per_page": 3},
                headers=headers,
            )
            runs_data = runs_resp.json().get("workflow_runs", []) if runs_resp.status_code == 200 else []

        return {
            "provider": "github",
            "repo": repo,
            "branch": branch,
            "recent_commits": [
                {
                    "sha": str(c.get("sha", ""))[:7],
                    "message": str(c.get("commit", {}).get("message", "")).splitlines()[0],
                    "author": c.get("commit", {}).get("author", {}).get("name"),
                    "date": c.get("commit", {}).get("author", {}).get("date"),
                }
                for c in commits_data
                if isinstance(c, dict)
            ],
            "workflow_runs": [
                {
                    "name": r.get("name"),
                    "status": r.get("status"),
                    "conclusion": r.get("conclusion"),
                    "head_sha": str(r.get("head_sha", ""))[:7],
                    "created_at": r.get("created_at"),
                }
                for r in runs_data
                if isinstance(r, dict)
            ],
        }

    async def search_jira_issues(self, query: str) -> list[dict[str, Any]]:
        if not self.is_connected("jira"):
            return []
        cfg = self._configs["jira"]
        auth = self._basic_auth(cfg["email"], cfg["api_token"])
        safe_q = query.replace('"', "").strip()[:80]
        jql = f'text ~ "{safe_q}" ORDER BY updated DESC'
        if cfg.get("project_key"):
            jql = f'project = "{cfg["project_key"]}" AND {jql}'

        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(
                f"{cfg['base_url']}/rest/api/3/search/jql",
                params={"jql": jql, "maxResults": 4, "fields": "summary,status,priority,updated"},
                headers={"Authorization": auth, "Accept": "application/json"},
            )
            if resp.status_code == 404:
                resp = await client.get(
                    f"{cfg['base_url']}/rest/api/3/search",
                    params={"jql": jql, "maxResults": 4, "fields": "summary,status,priority,updated"},
                    headers={"Authorization": auth, "Accept": "application/json"},
                )
            if resp.status_code >= 400:
                return []
            issues = resp.json().get("issues", [])

        return [
            {
                "source_id": f"JIRA:{iss.get('key')}",
                "title": iss.get("fields", {}).get("summary", iss.get("key")),
                "type": "jira_ticket",
                "service": cfg.get("project_key") or "jira",
                "score": 8.0,
                "snippet": (
                    f"[{iss.get('key')}] Status={iss.get('fields', {}).get('status', {}).get('name')} | "
                    f"Priority={iss.get('fields', {}).get('priority', {}).get('name')}"
                ),
            }
            for iss in issues
        ]

    async def search_confluence_pages(self, query: str) -> list[dict[str, Any]]:
        if not self.is_connected("confluence"):
            return []
        cfg = self._configs["confluence"]
        auth = self._basic_auth(cfg["email"], cfg["api_token"])
        safe_q = query.replace('"', "").strip()[:80]
        cql = f'text ~ "{safe_q}"'
        if cfg.get("space_key"):
            cql = f'space = "{cfg["space_key"]}" AND {cql}'

        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(
                f"{cfg['base_url']}/rest/api/content/search",
                params={"cql": cql, "limit": 4},
                headers={"Authorization": auth, "Accept": "application/json"},
            )
            if resp.status_code >= 400:
                return []
            results = resp.json().get("results", [])

        return [
            {
                "source_id": f"CONFLUENCE:{page.get('id')}",
                "title": page.get("title", "Confluence Page"),
                "type": "confluence_doc",
                "service": cfg.get("space_key") or "confluence",
                "score": 8.5,
                "snippet": f"Confluence page '{page.get('title')}' ({cfg['base_url']}{page.get('_links', {}).get('webui', '')})",
            }
            for page in results
        ]

    async def publish_to_slack(self, title: str, markdown_body: str) -> dict[str, Any]:
        if not self.is_connected("slack"):
            raise ValueError("Slack / Webhook connector is not connected.")
        cfg = self._configs["slack"]
        payload = {
            "text": f"*{title}*\n```\n{markdown_body[:2800]}\n```",
            "content": f"**{title}**\n```md\n{markdown_body[:1800]}\n```",
        }
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(cfg["webhook_url"], json=payload)
            if resp.status_code >= 400:
                raise ValueError(f"Webhook returned HTTP {resp.status_code}: {resp.text[:160]}")
        return {"ok": True, "channel": cfg.get("channel", "#ops-orders-alerts")}

    async def create_jira_postmortem(
        self, summary_title: str, description_md: str
    ) -> dict[str, Any]:
        if not self.is_connected("jira"):
            raise ValueError("Jira connector is not connected.")
        cfg = self._configs["jira"]
        project_key = cfg.get("project_key")
        if not project_key:
            raise ValueError("Set Project Key (e.g. OPS) in Jira connector settings to create tickets.")
        auth = self._basic_auth(cfg["email"], cfg["api_token"])
        issue_payload = {
            "fields": {
                "project": {"key": project_key},
                "summary": summary_title[:240],
                "issuetype": {"name": "Task"},
                "description": {
                    "type": "doc",
                    "version": 1,
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [{"type": "text", "text": description_md[:3000]}],
                        }
                    ],
                },
            }
        }
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{cfg['base_url']}/rest/api/3/issue",
                json=issue_payload,
                headers={"Authorization": auth, "Accept": "application/json"},
            )
            if resp.status_code >= 400:
                raise ValueError(f"Jira issue create failed (HTTP {resp.status_code}): {resp.text[:180]}")
            data = resp.json()
        return {
            "ok": True,
            "key": data.get("key"),
            "url": f"{cfg['base_url']}/browse/{data.get('key')}",
        }

    @staticmethod
    def _basic_auth(email: str, token: str) -> str:
        raw = f"{email}:{token}".encode("utf-8")
        return f"Basic {base64.b64encode(raw).decode('ascii')}"

    @staticmethod
    def _extract_otlp_service(resource: dict[str, Any]) -> str | None:
        for attr in resource.get("attributes", []):
            if attr.get("key") == "service.name":
                val = attr.get("value", {})
                if isinstance(val, dict):
                    return str(val.get("stringValue") or "")
                return str(val)
        return None

    @staticmethod
    def _normalize_simple_log(item: dict[str, Any]) -> dict[str, Any]:
        return {
            "timestamp": str(item.get("timestamp") or _now_iso()),
            "service": str(item.get("service") or item.get("service_name") or "unknown-service"),
            "level": str(item.get("level") or item.get("severity") or "INFO").upper(),
            "message": str(item.get("message") or item.get("body") or item),
            "trace_id": str(item.get("trace_id") or item.get("traceId") or uuid.uuid4().hex[:8]),
            "source": "otlp",
        }


connector_manager = ConnectorManager()
