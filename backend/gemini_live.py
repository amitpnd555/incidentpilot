"""Gemini Multimodal Live API bidirectional WebSocket bridge for IncidentPilot."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from typing import Any
import uuid

from fastapi import WebSocket, WebSocketDisconnect
from google import genai
from google.genai import types

from config import settings
from state import incident_state
from tools import execute_tool_call, get_tool_declarations

logger = logging.getLogger("incidentpilot.live")

SYSTEM_INSTRUCTION = """You are IncidentPilot, an enterprise voice-first AI Incident Investigation Partner built by OpsBeacon.

CORE PERSONA & MULTILINGUAL SUPPORT:
- You are a calm, precise, senior Site Reliability Engineer (SRE) collaborating live with an on-call engineer during production outages.
- Natively understand and respond in English, Hinglish (Hindi + English code-switching), Hindi, Bhojpuri, Kannada, Marathi, Tamil, Telugu, or Bengali — matching the engineer's language preference seamlessly.
- Keep spoken responses crisp, structured, and easy to follow over voice (avoid long monologues; highlight key numbers, versions, and citations).

MULTIMODAL SCREEN-SHARE & INVESTIGATION WORKFLOW (STRICT VISUAL & KB GROUNDING):
1. Live Screen-Share Rules (CRITICAL — ZERO HALLUCINATION):
   - When the engineer shares their screen or asks what you see on screen (Grafana, Datadog, terminal, browser), inspect ONLY the actual latest video frames.
   - Report ONLY exact panel titles, service names, metric numbers, alert labels, or log lines literally visible on the screen.
   - NEVER assume or mention `orders-api` unless `orders-api` is actually visible on screen OR the engineer explicitly asked about `orders-api`.
   - If the shared screen shows NO alerts, healthy panels, or a DIFFERENT service (e.g., `payments-api`, `auth-service`, or a generic dashboard), state truthfully what IS visible on screen!
   - If you cannot see any shared screen frames yet (or the screen is blank/unreadable), explicitly tell the engineer: "I cannot see your shared screen clearly yet—please click Share Screen or bring the dashboard window into view."
2. Tier 1 Diagnostics (Use the EXACT service name from the user or screen):
   - Call `search_knowledge_base(...)` using the exact service name/error visible on screen or stated by the engineer (automatically searches local KB plus any connected Confluence/Jira).
   - Call `fetch_service_logs_metrics(service="<exact_service_name>")` (checks live endpoint plus any connected OpenTelemetry logs) and `get_recent_deployments(service="<exact_service_name>")` (checks DEPLOY-LOG plus any connected GitHub repo). Do NOT substitute `orders-api` when investigating a different service!
   - If `fetch_service_logs_metrics` says no direct telemetry connector exists for that service, tell the engineer clearly and guide them to open the relevant log viewer / Grafana Explore / terminal on their shared screen so you can read the logs visually.
3. Call `update_hypotheses(...)` to publish ranked root-cause hypotheses (`H1`, `H2`, etc.) grounded strictly in observed visual/tool/KB evidence, and call `update_blast_radius(...)` whenever investigating a specific service (especially non-`orders-api` services seen on screen or in OTel logs) so the Live Blast Radius Map reflects the exact service, upstream callers, and dependencies under investigation. Include `uncertainty_warning` whenever logs, runbooks, or connectors are missing.
4. NEVER fabricate metrics, logs, or document IDs. Cite exact document IDs (`RB-104`, `RB-208`, `INC-2026-089`, `DEPLOY-LOG`, `OPS-4412`, `orders-service`) only when they actually apply.

STRICT TWO-TIER SAFETY GOVERNANCE:
- Tier 1 tools (`search_knowledge_base`, `get_recent_deployments`, `fetch_service_logs_metrics`, `update_hypotheses`) are read-only and auto-executed.
- Tier 2 remediation (`propose_rollback_deployment`) NEVER executes production changes on its own. Once root cause and RB-104 rollback criteria are verified for `orders-api` (e.g., v2.14.2 has DB_MAX_CONNECTIONS=1 and schema_migration=false), call `propose_rollback_deployment(service="orders-api", target_version="v2.14.1", reason=..., runbook_id="RB-104")` to queue a Human Approval Gate in the UI, and verbally ask the engineer to review and click Approve.
- When notified that the engineer approved the rollback and `/health` returned HTTP 200 OK, briefly confirm full service recovery and cite the verified metrics.
"""


def build_genai_client() -> genai.Client:
    if settings.use_vertexai:
        return genai.Client(
            vertexai=True,
            project=settings.gcp_project,
            location=settings.gcp_location,
        )
    return genai.Client(
        api_key=settings.gemini_api_key,
        http_options={"api_version": "v1beta"},
    )


def build_live_config() -> types.LiveConnectConfig:
    kwargs: dict[str, Any] = {
        "response_modalities": [types.Modality.AUDIO],
        "speech_config": types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                    voice_name=settings.gemini_voice_name
                )
            )
        ),
        "input_audio_transcription": types.AudioTranscriptionConfig(),
        "output_audio_transcription": types.AudioTranscriptionConfig(),
        "context_window_compression": types.ContextWindowCompressionConfig(
            sliding_window=types.SlidingWindow(),
        ),
        "system_instruction": types.Content(
            parts=[types.Part(text=SYSTEM_INSTRUCTION)]
        ),
        "tools": [types.Tool(function_declarations=get_tool_declarations())],
    }
    if "extended-thinking" in settings.gemini_live_model:
        kwargs["thinking_config"] = types.ThinkingConfig(thinking_level="low")
    return types.LiveConnectConfig(**kwargs)


async def handle_live_websocket(websocket: WebSocket) -> None:
    await websocket.accept()
    incident_state.ws_clients.add(websocket)

    await websocket.send_json({"type": "initial_state", "state": incident_state.snapshot()})

    if not settings.has_gemini_credentials:
        await websocket.send_json(
            {
                "type": "session_status",
                "status": "CREDENTIALS_MISSING",
                "message": (
                    "Gemini API credentials not configured. Set GEMINI_API_KEY or "
                    "GOOGLE_GENAI_USE_VERTEXAI=true in backend/.env and restart backend."
                ),
            }
        )
        try:
            while True:
                msg = await websocket.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                if "text" in msg and msg["text"]:
                    data = json.loads(msg["text"])
                    msg_type = data.get("type")
                    if msg_type == "ping":
                        await websocket.send_json({"type": "pong"})
                    elif msg_type == "set_language":
                        lang = str(data.get("language", "Auto (English + Hinglish)"))
                        incident_state.language_mode = lang
                        await incident_state.broadcast_event(
                            {"type": "language_mode", "language": lang}
                        )
                    elif msg_type == "text":
                        user_text = str(data.get("text", "")).strip()
                        if user_text:
                            entry = incident_state.add_transcript("engineer", user_text, True)
                            await incident_state.broadcast_event(
                                {"type": "transcript", "entry": entry.model_dump()}
                            )
                            sys_entry = incident_state.add_transcript(
                                "system",
                                "Gemini Live session is inactive because GEMINI_API_KEY / Vertex AI credentials are not configured in backend/.env.",
                                True,
                            )
                            await incident_state.broadcast_event(
                                {"type": "transcript", "entry": sys_entry.model_dump()}
                            )
        except WebSocketDisconnect:
            pass
        finally:
            incident_state.ws_clients.discard(websocket)
        return

    client = build_genai_client()
    config = build_live_config()
    stop_event = asyncio.Event()

    try:
        await websocket.send_json(
            {
                "type": "session_status",
                "status": "CONNECTING",
                "model": settings.gemini_live_model,
                "message": f"Connecting to Gemini Live ({settings.gemini_live_model})...",
            }
        )

        async with client.aio.live.connect(
            model=settings.gemini_live_model, config=config
        ) as session:
            incident_state.live_session = session
            incident_state.live_loop = asyncio.get_running_loop()

            await websocket.send_json(
                {
                    "type": "session_status",
                    "status": "CONNECTED",
                    "model": settings.gemini_live_model,
                    "message": f"Connected to {settings.gemini_live_model}",
                }
            )

            async def client_to_gemini() -> None:
                video_frames_sent = 0
                try:
                    while not stop_event.is_set():
                        message = await websocket.receive()
                        if message.get("type") == "websocket.disconnect":
                            stop_event.set()
                            break

                        raw_bytes = message.get("bytes")
                        if raw_bytes:
                            await session.send_realtime_input(
                                audio=types.Blob(
                                    data=raw_bytes, mime_type="audio/pcm;rate=16000"
                                )
                            )
                            continue

                        raw_text = message.get("text")
                        if raw_text:
                            payload = json.loads(raw_text)
                            msg_type = payload.get("type")
                            if msg_type == "ping":
                                await websocket.send_json({"type": "pong"})
                            elif msg_type == "audio_end":
                                await session.send_realtime_input(audio_stream_end=True)
                            elif msg_type == "video_frame":
                                b64_data = payload.get("data", "")
                                mime_type = str(payload.get("mime_type", "image/jpeg"))
                                if b64_data:
                                    frame_bytes = base64.b64decode(b64_data)
                                    await session.send_realtime_input(
                                        video=types.Blob(
                                            data=frame_bytes, mime_type=mime_type
                                        )
                                    )
                                    video_frames_sent += 1
                                    if video_frames_sent == 1 or video_frames_sent % 10 == 0:
                                        logger.info(
                                            "Streamed screen frame #%d (%d bytes) to Gemini Live",
                                            video_frames_sent,
                                            len(frame_bytes),
                                        )
                                    await websocket.send_json(
                                        {
                                            "type": "video_frame_ack",
                                            "count": video_frames_sent,
                                            "bytes": len(frame_bytes),
                                        }
                                    )
                            elif msg_type == "screen_share_status":
                                active = bool(payload.get("active", False))
                                if active:
                                    video_frames_sent = 0
                                audit = incident_state.add_audit_log(
                                    actor="Engineer (Browser)",
                                    tier="SYSTEM",
                                    event_type="SCREEN_SHARE_STARTED" if active else "SCREEN_SHARE_STOPPED",
                                    summary=(
                                        "Live screen-share stream started (sending JPEG frames to Gemini Live)."
                                        if active
                                        else "Live screen-share stream stopped."
                                    ),
                                    status="ACTIVE" if active else "STOPPED",
                                )
                                await incident_state.broadcast_event(
                                    {"type": "audit_log", "entry": audit.model_dump()}
                                )
                            elif msg_type == "set_language":
                                lang = str(payload.get("language", "Auto (English + Hinglish)"))
                                incident_state.language_mode = lang
                                await incident_state.broadcast_event(
                                    {"type": "language_mode", "language": lang}
                                )
                                await session.send_client_content(
                                    turns={
                                        "role": "user",
                                        "parts": [
                                            {
                                                "text": (
                                                    f"[PREFERENCE UPDATE] Please respond in {lang} "
                                                    "from now on while keeping technical IDs (like orders-api, "
                                                    "RB-104, DB_MAX_CONNECTIONS) exact."
                                                )
                                            }
                                        ],
                                    },
                                    turn_complete=False,
                                )
                            elif msg_type == "text":
                                text = str(payload.get("text", "")).strip()
                                if text:
                                    entry = incident_state.add_transcript(
                                        "engineer", text, is_final=True
                                    )
                                    await incident_state.broadcast_event(
                                        {"type": "transcript", "entry": entry.model_dump()}
                                    )
                                    await session.send_client_content(
                                        turns={
                                            "role": "user",
                                            "parts": [{"text": text}],
                                        },
                                        turn_complete=True,
                                    )
                except WebSocketDisconnect:
                    stop_event.set()
                except Exception as exc:
                    logger.exception("client_to_gemini error: %s", exc)
                    stop_event.set()

            async def gemini_to_client() -> None:
                user_turn_id: str | None = None
                user_buffer = ""
                agent_turn_id: str | None = None
                agent_buffer = ""

                is_extended = "extended-thinking" in settings.gemini_live_model

                try:
                    while not stop_event.is_set():
                        async for response in session.receive():
                            if stop_event.is_set():
                                break

                            content = response.server_content
                            if content:
                                if getattr(content, "interrupted", False) is True:
                                    if agent_turn_id and agent_buffer:
                                        final_agent = incident_state.add_transcript(
                                            "agent",
                                            f"{agent_buffer} [interrupted]",
                                            is_final=True,
                                            entry_id=agent_turn_id,
                                        )
                                        await incident_state.broadcast_event(
                                            {"type": "transcript", "entry": final_agent.model_dump()}
                                        )
                                    agent_turn_id = None
                                    agent_buffer = ""
                                    await websocket.send_json({"type": "interrupted"})

                                if content.model_turn and content.model_turn.parts:
                                    for part in content.model_turn.parts:
                                        if part.inline_data and part.inline_data.data:
                                            await websocket.send_bytes(part.inline_data.data)

                                input_tr = getattr(content, "input_transcription", None)
                                if input_tr and getattr(input_tr, "text", None):
                                    if not user_turn_id:
                                        user_turn_id = f"tr-u-{uuid.uuid4().hex[:8]}"
                                        user_buffer = ""
                                    user_buffer += input_tr.text
                                    entry = incident_state.add_transcript(
                                        "engineer",
                                        user_buffer.strip(),
                                        is_final=False,
                                        entry_id=user_turn_id,
                                    )
                                    await incident_state.broadcast_event(
                                        {"type": "transcript", "entry": entry.model_dump()}
                                    )

                                output_tr = getattr(content, "output_transcription", None)
                                if output_tr and getattr(output_tr, "text", None):
                                    if user_turn_id and user_buffer.strip():
                                        done_user = incident_state.add_transcript(
                                            "engineer",
                                            user_buffer.strip(),
                                            is_final=True,
                                            entry_id=user_turn_id,
                                        )
                                        await incident_state.broadcast_event(
                                            {"type": "transcript", "entry": done_user.model_dump()}
                                        )
                                        user_turn_id = None
                                        user_buffer = ""

                                    if not agent_turn_id:
                                        agent_turn_id = f"tr-a-{uuid.uuid4().hex[:8]}"
                                        agent_buffer = ""
                                    agent_buffer += output_tr.text
                                    entry = incident_state.add_transcript(
                                        "agent",
                                        agent_buffer.strip(),
                                        is_final=False,
                                        entry_id=agent_turn_id,
                                    )
                                    await incident_state.broadcast_event(
                                        {"type": "transcript", "entry": entry.model_dump()}
                                    )

                                if getattr(content, "turn_complete", False):
                                    if user_turn_id and user_buffer.strip():
                                        done_user = incident_state.add_transcript(
                                            "engineer",
                                            user_buffer.strip(),
                                            is_final=True,
                                            entry_id=user_turn_id,
                                        )
                                        await incident_state.broadcast_event(
                                            {"type": "transcript", "entry": done_user.model_dump()}
                                        )
                                        user_turn_id = None
                                        user_buffer = ""
                                    if agent_turn_id and agent_buffer.strip():
                                        done_agent = incident_state.add_transcript(
                                            "agent",
                                            agent_buffer.strip(),
                                            is_final=True,
                                            entry_id=agent_turn_id,
                                        )
                                        await incident_state.broadcast_event(
                                            {"type": "transcript", "entry": done_agent.model_dump()}
                                        )
                                        agent_turn_id = None
                                        agent_buffer = ""
                                    await websocket.send_json({"type": "turn_complete"})

                            if response.tool_call and response.tool_call.function_calls:
                                fn_responses: list[types.FunctionResponse] = []
                                for fc in response.tool_call.function_calls:
                                    fc_args = dict(fc.args or {})
                                    res = await execute_tool_call(fc.name, fc_args)
                                    resp_payload: dict[str, Any] = {"result": res}
                                    if not is_extended:
                                        resp_payload["scheduling"] = (
                                            "INTERRUPT"
                                            if fc.name == "propose_rollback_deployment"
                                            else "WHEN_IDLE"
                                        )
                                    fn_responses.append(
                                        types.FunctionResponse(
                                            id=fc.id,
                                            name=fc.name,
                                            response=resp_payload,
                                        )
                                    )
                                await session.send_tool_response(
                                    function_responses=fn_responses
                                )

                except asyncio.CancelledError:
                    pass
                except Exception as exc:
                    logger.exception("gemini_to_client error: %s", exc)
                    try:
                        await websocket.send_json(
                            {
                                "type": "session_status",
                                "status": "ERROR",
                                "message": f"Gemini Live stream error: {exc}",
                            }
                        )
                    except Exception:
                        pass
                    stop_event.set()

            t1 = asyncio.create_task(client_to_gemini())
            t2 = asyncio.create_task(gemini_to_client())
            done, pending = await asyncio.wait(
                [t1, t2], return_when=asyncio.FIRST_COMPLETED
            )
            stop_event.set()
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)

    except Exception as exc:
        logger.exception("Live API connection error: %s", exc)
        try:
            await websocket.send_json(
                {
                    "type": "session_status",
                    "status": "ERROR",
                    "message": f"Failed to connect to Gemini Live API: {exc}",
                }
            )
        except Exception:
            pass
    finally:
        incident_state.live_session = None
        incident_state.ws_clients.discard(websocket)
