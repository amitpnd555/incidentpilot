"""Cloud Firestore persistence adapter with automatic in-memory fallback."""

from __future__ import annotations

import logging
from typing import Any

from config import settings

logger = logging.getLogger("incidentpilot.persistence")


class PersistenceAdapter:
    """Persists incident state & immutable audit logs to Cloud Firestore when enabled."""

    def __init__(self) -> None:
        self.backend_mode: str = "IN_MEMORY"
        self._client: Any = None
        self._init_firestore()

    def _init_firestore(self) -> None:
        if not settings.firestore_enabled:
            return
        try:
            from google.cloud import firestore  # type: ignore

            self._client = (
                firestore.Client(project=settings.gcp_project)
                if settings.gcp_project
                else firestore.Client()
            )
            self.backend_mode = "CLOUD_FIRESTORE"
            logger.info(
                "Cloud Firestore persistence enabled (collection=%s)",
                settings.firestore_collection,
            )
        except Exception as exc:
            logger.warning(
                "Firestore requested but unavailable (%s); falling back to IN_MEMORY.",
                exc,
            )
            self._client = None
            self.backend_mode = "IN_MEMORY"

    def save_incident_snapshot(self, incident_id: str, snapshot: dict[str, Any]) -> None:
        if not self._client:
            return
        try:
            doc_ref = self._client.collection(settings.firestore_collection).document(
                incident_id
            )
            doc_ref.set(snapshot, merge=True)
        except Exception as exc:
            logger.warning("Failed to persist incident snapshot to Firestore: %s", exc)

    def append_audit_entry(self, incident_id: str, entry: dict[str, Any]) -> None:
        if not self._client:
            return
        try:
            audit_ref = (
                self._client.collection(settings.firestore_collection)
                .document(incident_id)
                .collection("audit_logs")
                .document(entry["id"])
            )
            audit_ref.set(entry)
        except Exception as exc:
            logger.warning("Failed to append audit entry to Firestore: %s", exc)


persistence = PersistenceAdapter()
