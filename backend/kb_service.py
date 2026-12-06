"""Enterprise Knowledge Base loader and grounded search engine."""

from __future__ import annotations

import json
from pathlib import Path
import re
from typing import Any
import yaml

from config import settings
from models import KnowledgeDocument, KnowledgeSearchHit


class KnowledgeBaseService:
    """Loads Markdown/JSON documents from /knowledge_base and provides cited search."""

    def __init__(self, kb_dir: Path | None = None) -> None:
        self.kb_dir = kb_dir or settings.knowledge_base_dir
        self._docs: dict[str, KnowledgeDocument] = {}
        self.reload()

    def reload(self) -> None:
        self._docs.clear()
        if not self.kb_dir.exists():
            return

        for path in sorted(self.kb_dir.rglob("*")):
            if not path.is_file():
                continue
            if path.suffix.lower() == ".md":
                doc = self._parse_markdown(path)
                self._docs[doc.id] = doc
            elif path.suffix.lower() == ".json":
                doc = self._parse_json(path)
                self._docs[doc.id] = doc

    def _parse_markdown(self, path: Path) -> KnowledgeDocument:
        raw = path.read_text(encoding="utf-8")
        metadata: dict[str, Any] = {}

        if raw.startswith("---"):
            parts = raw.split("---", 2)
            if len(parts) >= 3:
                try:
                    loaded = yaml.safe_load(parts[1]) or {}
                    if isinstance(loaded, dict):
                        metadata = loaded
                except yaml.YAMLError:
                    metadata = {}

        doc_id = str(metadata.get("id") or path.stem)
        return KnowledgeDocument(
            id=doc_id,
            title=str(metadata.get("title") or path.stem),
            type=str(metadata.get("type") or "document"),
            service=str(metadata.get("service") or "orders-api"),
            last_updated=str(metadata.get("last_updated") or "unknown"),
            filename=path.name,
            relative_path=str(path.relative_to(self.kb_dir)).replace("\\", "/"),
            content=raw,
            metadata=metadata,
        )

    def _parse_json(self, path: Path) -> KnowledgeDocument:
        raw = path.read_text(encoding="utf-8")
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            data = {}

        doc_id = str(data.get("id") or path.stem)
        return KnowledgeDocument(
            id=doc_id,
            title=str(data.get("title") or path.stem),
            type=str(data.get("type") or "json"),
            service=str(data.get("service") or "orders-api"),
            last_updated=str(data.get("last_updated") or "unknown"),
            filename=path.name,
            relative_path=str(path.relative_to(self.kb_dir)).replace("\\", "/"),
            content=raw,
            metadata={
                k: v
                for k, v in data.items()
                if k in {"id", "title", "type", "service", "last_updated"}
            },
        )

    def list_documents(self) -> list[dict[str, Any]]:
        return [
            {
                "id": doc.id,
                "title": doc.title,
                "type": doc.type,
                "service": doc.service,
                "last_updated": doc.last_updated,
                "relative_path": doc.relative_path,
            }
            for doc in self._docs.values()
        ]

    def get_document(self, doc_id: str) -> KnowledgeDocument | None:
        if doc_id in self._docs:
            return self._docs[doc_id]
        lower_target = doc_id.lower()
        for doc in self._docs.values():
            if doc.id.lower() == lower_target or doc.filename.lower() == lower_target:
                return doc
        return None

    def get_deploy_log_json(self) -> dict[str, Any]:
        doc = self.get_document("DEPLOY-LOG")
        if not doc:
            return {"deployments": []}
        try:
            return json.loads(doc.content)
        except json.JSONDecodeError:
            return {"deployments": []}

    def search(self, query: str, top_k: int = 4) -> list[KnowledgeSearchHit]:
        tokens = [
            tok
            for tok in re.findall(r"[a-zA-Z0-9_.\-]+", query.lower())
            if len(tok) >= 2
        ]
        if not tokens:
            tokens = ["orders-api", "500"]

        # Expand Hinglish & regional transliterated SRE synonyms for stronger recall
        synonym_map = {
            "fata": ["500", "error", "spike", "outage"],
            "phata": ["500", "error", "spike", "outage"],
            "band": ["500", "critical", "outage", "health"],
            "ruk": ["timeout", "pool", "exhausted", "500"],
            "dikkat": ["error", "timeout", "issue", "500"],
            "samasya": ["error", "outage", "issue", "500"],
            "truti": ["error", "500", "failure"],
            "down": ["500", "critical", "outage", "health"],
            "slow": ["latency", "timeout", "pool", "p99"],
            "pool": ["db_max_connections", "connectionpooltimeouterror", "connections"],
            "db": ["db_max_connections", "connectionpooltimeouterror", "postgres"],
            "deploy": ["v2.14.2", "v2.14.1", "deploy-log", "ci-deploy-bot", "ops-4412"],
            "release": ["v2.14.2", "v2.14.1", "deploy-log", "ops-4412"],
            "rollback": ["rb-104", "v2.14.1", "rollback"],
            "wapas": ["rollback", "rb-104", "v2.14.1"],
            "500": ["http", "500", "rb-104", "inc-2026-089", "connectionpooltimeouterror"],
        }
        expanded: list[str] = list(tokens)
        for tok in tokens:
            expanded.extend(synonym_map.get(tok, []))
        unique_tokens = list(dict.fromkeys(expanded))

        scored_hits: list[tuple[float, KnowledgeDocument, str]] = []
        for doc in self._docs.values():
            haystack_title = f"{doc.id} {doc.title} {doc.type} {doc.service}".lower()
            haystack_body = doc.content.lower()

            score = 0.0
            for tok in unique_tokens:
                if tok == doc.id.lower():
                    score += 10.0
                if tok in haystack_title:
                    score += 3.5
                occurrences = haystack_body.count(tok)
                if occurrences > 0:
                    score += min(occurrences, 5) * 1.2

            if score <= 0:
                continue

            snippet = self._extract_best_snippet(doc.content, unique_tokens)
            scored_hits.append((round(score, 2), doc, snippet))

        scored_hits.sort(key=lambda item: item[0], reverse=True)
        return [
            KnowledgeSearchHit(
                source_id=doc.id,
                title=doc.title,
                type=doc.type,
                service=doc.service,
                score=score,
                snippet=snippet,
            )
            for score, doc, snippet in scored_hits[:top_k]
        ]

    @staticmethod
    def _extract_best_snippet(content: str, tokens: list[str], window: int = 420) -> str:
        lines = [line.strip() for line in content.splitlines() if line.strip()]
        best_idx = 0
        best_hits = -1
        for idx, line in enumerate(lines):
            low = line.lower()
            hits = sum(1 for tok in tokens if tok in low)
            if hits > best_hits:
                best_hits = hits
                best_idx = idx

        start = max(0, best_idx - 1)
        end = min(len(lines), best_idx + 6)
        snippet = "\n".join(lines[start:end])
        if len(snippet) > window:
            snippet = snippet[: window - 3] + "..."
        return snippet


kb_service = KnowledgeBaseService()
