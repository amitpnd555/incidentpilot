"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  Globe,
  Hand,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Send,
  Sparkles,
  User,
  VolumeX,
} from "lucide-react";
import type { LiveConnectionStatus, TranscriptEntry } from "@/lib/types";

interface VoiceTranscriptPanelProps {
  transcripts: TranscriptEntry[];
  connectionStatus: LiveConnectionStatus;
  sessionNotice: string | null;
  languageMode: string;
  micActive: boolean;
  pttActive: boolean;
  screenShareActive: boolean;
  screenStream: MediaStream | null;
  screenFrameCount: number;
  micLevel: number;
  agentLevel: number;
  isAgentSpeaking: boolean;
  onChangeLanguage: (language: string) => void;
  onToggleLiveMic: () => void;
  onToggleScreenShare: () => void;
  onPttStart: () => void;
  onPttEnd: () => void;
  onInterruptAudio: () => void;
  onSendText: (text: string) => void;
}

const LANGUAGE_MODES = [
  "Auto (English + Hinglish)",
  "Hindi (हिन्दी)",
  "Bhojpuri (भोजपुरी)",
  "Kannada (ಕನ್ನಡ)",
  "Marathi (मराठी)",
  "Tamil (தமிழ்)",
  "Telugu (తెలుగు)",
  "Bengali (বাংলা)",
];

const QUICK_PROMPTS = [
  "Production orders-api is returning HTTP 500 errors after the latest deployment. Please investigate.",
  "Yaar prod mein orders-api pe 500 errors aa rahe hain deploy ke baad, check karo kya hua aur rollback chahiye kya?",
  "Look at my shared screen — identify the alert, tell me where to check logs, and investigate.",
];

export function VoiceTranscriptPanel({
  transcripts,
  connectionStatus,
  sessionNotice,
  languageMode,
  micActive,
  pttActive,
  screenShareActive,
  screenStream,
  screenFrameCount,
  micLevel,
  agentLevel,
  isAgentSpeaking,
  onChangeLanguage,
  onToggleLiveMic,
  onToggleScreenShare,
  onPttStart,
  onPttEnd,
  onInterruptAudio,
  onSendText,
}: VoiceTranscriptPanelProps) {
  const [textInput, setTextInput] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcripts]);

  useEffect(() => {
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = screenStream;
    }
  }, [screenStream]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed) return;
    onSendText(trimmed);
    setTextInput("");
  };

  const activeEnergy = Math.max(micLevel, agentLevel);
  const bars = Array.from({ length: 24 }, (_, idx) => {
    const wave = Math.sin(idx * 0.65 + activeEnergy * 8) * 0.5 + 0.5;
    const heightPct =
      activeEnergy > 0.02
        ? Math.max(16, Math.min(100, Math.round((0.2 + activeEnergy * 0.85 * wave) * 100)))
        : 14 + (idx % 4) * 4;
    return heightPct;
  });

  return (
    <section className="flex h-full min-h-[540px] flex-col rounded-2xl border border-slate-800/90 bg-[#0B1220]/90 shadow-xl">
      {/* Panel Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          <h2 className="text-sm font-semibold text-slate-100">
            Voice, Screen &amp; Transcript
          </h2>
        </div>

        <label className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
          <Globe className="h-3 w-3 text-cyan-400" />
          <span className="sr-only">Voice Language Mode</span>
          <select
            value={languageMode}
            onChange={(e) => onChangeLanguage(e.target.value)}
            className="cursor-pointer bg-transparent text-[10px] font-medium text-cyan-200 focus:outline-none"
          >
            {LANGUAGE_MODES.map((lang) => (
              <option key={lang} value={lang} className="bg-slate-900 text-slate-200">
                {lang}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Audio Visualizer + Voice & Screen Controls */}
      <div className="border-b border-slate-800/70 bg-[#080E1B] px-4 py-3.5">
        <div className="mb-2.5 flex items-center justify-between text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5">
            {micActive || pttActive ? (
              <span className="inline-block h-2 w-2 animate-ping rounded-full bg-emerald-400" />
            ) : isAgentSpeaking ? (
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
            ) : (
              <span className="inline-block h-2 w-2 rounded-full bg-slate-600" />
            )}
            {micActive
              ? "Live Mic Streaming (16kHz PCM)"
              : pttActive
              ? "Push-to-Talk Active"
              : isAgentSpeaking
              ? "IncidentPilot Speaking (24kHz PCM)"
              : "Voice Standby — Barge-in Ready"}
          </span>
          {isAgentSpeaking && (
            <button
              type="button"
              onClick={onInterruptAudio}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              <VolumeX className="h-3 w-3" />
              Barge-In / Mute
            </button>
          )}
        </div>

        {/* Waveform Bars */}
        <div
          aria-hidden="true"
          className="mb-3 flex h-10 items-center justify-between gap-1 rounded-xl border border-slate-800/90 bg-slate-950/70 px-3"
        >
          {bars.map((h, i) => (
            <span
              key={i}
              style={{ height: `${h}%` }}
              className={`w-1.5 rounded-full transition-all duration-100 ${
                micActive || pttActive
                  ? "bg-gradient-to-t from-emerald-500 to-cyan-300"
                  : isAgentSpeaking
                  ? "bg-gradient-to-t from-cyan-600 to-sky-300"
                  : "bg-slate-700/70"
              }`}
            />
          ))}
        </div>

        {/* Voice & Screen-Share Action Buttons */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onToggleLiveMic}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
              micActive
                ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-200 shadow-[0_0_20px_rgba(16,185,129,0.2)]"
                : "border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
            }`}
          >
            {micActive ? <Mic className="h-3.5 w-3.5 text-emerald-400" /> : <MicOff className="h-3.5 w-3.5" />}
            <span>{micActive ? "Mic ON" : "Live Mic"}</span>
          </button>

          <button
            type="button"
            onPointerDown={onPttStart}
            onPointerUp={onPttEnd}
            onPointerLeave={() => {
              if (pttActive) onPttEnd();
            }}
            className={`inline-flex cursor-pointer select-none items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
              pttActive
                ? "border-amber-400 bg-amber-500/25 text-amber-100"
                : "border-slate-700 bg-slate-800/80 text-slate-200 hover:border-slate-600 hover:bg-slate-800"
            }`}
          >
            <Hand className="h-3.5 w-3.5 text-cyan-400" />
            <span>{pttActive ? "Release" : "Hold PTT"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleScreenShare}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
              screenShareActive
                ? "border-violet-400/70 bg-violet-500/25 text-violet-100 shadow-[0_0_18px_rgba(139,92,246,0.22)]"
                : "border-slate-700 bg-slate-800/80 text-slate-200 hover:border-violet-500/40 hover:text-violet-200"
            }`}
          >
            {screenShareActive ? (
              <MonitorOff className="h-3.5 w-3.5 text-violet-300" />
            ) : (
              <Monitor className="h-3.5 w-3.5 text-violet-400" />
            )}
            <span>{screenShareActive ? "Stop Share" : "Share Screen"}</span>
          </button>
        </div>

        {/* Live Screen Share Preview */}
        {screenShareActive && (
          <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-violet-500/40 bg-violet-950/25 p-2">
            <video
              ref={previewVideoRef}
              autoPlay
              muted
              playsInline
              className="h-14 w-24 shrink-0 rounded-lg border border-slate-700 bg-black object-cover"
            />
            <div className="min-w-0 flex-1 text-[11px]">
              <div className="flex items-center justify-between gap-2 font-semibold text-violet-200">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-violet-400" />
                  Live Screen Streaming to Gemini
                </span>
                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] text-violet-200">
                  {screenFrameCount} frames sent
                </span>
              </div>
              <p className="mt-0.5 text-[10px] text-slate-300">
                Show Grafana alerts or terminal logs — IncidentPilot reads them automatically.
              </p>
            </div>
          </div>
        )}

        {sessionNotice && connectionStatus !== "CONNECTED" && (
          <div className="mt-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
            {sessionNotice}
          </div>
        )}
      </div>

      {/* Live Transcript Stream */}
      <div
        ref={scrollRef}
        className="sre-scroll flex-1 space-y-3 overflow-y-auto px-4 py-3.5"
      >
        {transcripts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-400">
            <p className="mb-2 font-medium text-slate-200">
              Ready for voice, screen-share, or text triage
            </p>
            <p className="mb-3 leading-relaxed">
              Click <strong className="text-rose-300">Simulate Outage</strong> or{" "}
              <strong className="text-violet-300">Share Screen</strong> (e.g. a Grafana alert
              or terminal), then speak in English, Hinglish, Hindi, Bhojpuri, or Kannada.
            </p>
            <div className="space-y-1.5">
              {QUICK_PROMPTS.map((prompt, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSendText(prompt)}
                  className="flex w-full cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2 text-left text-[11px] text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          transcripts.map((entry) => {
            const isEngineer = entry.speaker === "engineer";
            const isSystem = entry.speaker === "system";
            return (
              <div
                key={entry.id}
                className={`rounded-xl border px-3 py-2.5 text-xs ${
                  isEngineer
                    ? "ml-4 border-blue-500/30 bg-blue-950/35 text-slate-100"
                    : isSystem
                    ? "border-amber-500/30 bg-amber-950/25 text-amber-200"
                    : "mr-4 border-cyan-500/25 bg-slate-900/90 text-slate-100"
                }`}
              >
                <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider">
                  <span
                    className={`flex items-center gap-1.5 ${
                      isEngineer
                        ? "text-blue-300"
                        : isSystem
                        ? "text-amber-300"
                        : "text-cyan-300"
                    }`}
                  >
                    {isEngineer ? (
                      <User className="h-3 w-3" />
                    ) : (
                      <Bot className="h-3 w-3" />
                    )}
                    {isEngineer
                      ? "Engineer (Voice / Text)"
                      : isSystem
                      ? "System Notice"
                      : "IncidentPilot"}
                  </span>
                  <span className="font-mono font-normal text-slate-500">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">
                  {entry.text}
                  {!entry.is_final && (
                    <span className="ml-1 inline-block h-3 w-1.5 animate-pulse bg-cyan-400 align-middle" />
                  )}
                </p>
              </div>
            );
          })
        )}
      </div>

      {/* Text Fallback Input */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-800/80 bg-[#080E1B] p-3"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Type English / Hinglish / regional query..."
            className="w-full rounded-xl border border-slate-700/90 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!textInput.trim()}
            aria-label="Send message"
            className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/20 p-2 text-cyan-200 transition hover:bg-cyan-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </section>
  );
}
