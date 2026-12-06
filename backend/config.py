"""Configuration management for IncidentPilot backend."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv
from pydantic import BaseModel

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env")


class Settings(BaseModel):
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
    use_vertexai: bool = os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    gcp_project: str = os.getenv("GOOGLE_CLOUD_PROJECT", "").strip()
    gcp_location: str = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1").strip()
    firestore_enabled: bool = os.getenv("FIRESTORE_ENABLED", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    firestore_collection: str = os.getenv(
        "FIRESTORE_COLLECTION", "incidentpilot_incidents"
    ).strip()
    gemini_live_model: str = os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live").strip()
    gemini_voice_name: str = os.getenv("GEMINI_VOICE_NAME", "Kore").strip()
    orders_api_url: str = os.getenv("ORDERS_API_URL", "http://localhost:8001").rstrip("/")
    knowledge_base_dir: Path = Path(
        os.getenv("KNOWLEDGE_BASE_DIR", str(BACKEND_DIR.parent / "knowledge_base"))
    ).resolve()
    allowed_origins: list[str] = [
        origin.strip()
        for origin in os.getenv(
            "ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
        ).split(",")
        if origin.strip()
    ]

    @property
    def has_gemini_credentials(self) -> bool:
        if self.use_vertexai:
            return bool(self.gcp_project)
        return bool(self.gemini_api_key and self.gemini_api_key != "your_gemini_api_key_here")


settings = Settings()
