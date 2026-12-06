"use client";

import React from "react";
import { Network } from "lucide-react";
import type {
  BlastNodeStatus,
  BlastRadiusNode,
  BlastRadiusTopology,
  TargetServiceHealth,
} from "@/lib/types";

interface BlastRadiusGraphProps {
  targetHealth: TargetServiceHealth;
  blastRadius: BlastRadiusTopology | null;
  onSelectDoc: (docId: string) => void;
}

const NODE_COLORS: Record<
  BlastNodeStatus,
  { fill: string; stroke: string; text: string; sub: string; edge: string }
> = {
  HEALTHY: {
    fill: "#052e2b",
    stroke: "#10b981",
    text: "#a7f3d0",
    sub: "#34d399",
    edge: "#0ea5e9",
  },
  ISOLATED: {
    fill: "#052e2b",
    stroke: "#10b981",
    text: "#a7f3d0",
    sub: "#34d399",
    edge: "#10b981",
  },
  IMPACTED: {
    fill: "#451a03",
    stroke: "#f59e0b",
    text: "#fde68a",
    sub: "#fbbf24",
    edge: "#f59e0b",
  },
  CRITICAL: {
    fill: "#4c0519",
    stroke: "#f43f5e",
    text: "#fecdd3",
    sub: "#fb7185",
    edge: "#f43f5e",
  },
  UNKNOWN: {
    fill: "#0f172a",
    stroke: "#475569",
    text: "#cbd5e1",
    sub: "#94a3b8",
    edge: "#475569",
  },
};

function computeRowYs(count: number, height: number, boxH: number): number[] {
  if (count <= 0) return [];
  const gap = (height - count * boxH) / (count + 1);
  return Array.from({ length: count }, (_, i) => gap * (i + 1) + boxH * i);
}

export function BlastRadiusGraph({
  targetHealth,
  blastRadius,
  onSelectDoc,
}: BlastRadiusGraphProps) {
  const maxPool = targetHealth.config_flags?.DB_MAX_CONNECTIONS ?? 50;
  const activePool = targetHealth.metrics?.active_db_connections ?? 12;
  const fallbackCrit =
    targetHealth.status === "CRITICAL" ||
    targetHealth.current_version === "v2.14.2" ||
    maxPool <= 1;

  const topology: BlastRadiusTopology = blastRadius ?? {
    service: targetHealth.service || "orders-api",
    version: targetHealth.current_version,
    core_status: fallbackCrit ? "CRITICAL" : "HEALTHY",
    core_sublabel: fallbackCrit ? "CRITICAL 500" : "200 OK",
    source_doc: "orders-service",
    upstream: [
      {
        name: "api-gateway",
        sublabel: fallbackCrit ? "IMPACTED (5xx)" : "HEALTHY",
        status: fallbackCrit ? "IMPACTED" : "HEALTHY",
      },
      {
        name: "checkout-web",
        sublabel: fallbackCrit ? "IMPACTED (5xx)" : "HEALTHY",
        status: fallbackCrit ? "IMPACTED" : "HEALTHY",
      },
      {
        name: "mobile-bff",
        sublabel: fallbackCrit ? "IMPACTED (5xx)" : "HEALTHY",
        status: fallbackCrit ? "IMPACTED" : "HEALTHY",
      },
    ],
    downstream: [
      {
        name: "DB Pool + Postgres",
        sublabel: fallbackCrit
          ? `pool: ${activePool}/${maxPool} • EXHAUSTED`
          : `pool: ${activePool}/${maxPool} • OK`,
        status: fallbackCrit ? "CRITICAL" : "HEALTHY",
      },
      {
        name: "orders-redis-cluster",
        sublabel: "ISOLATED • HEALTHY",
        status: "ISOLATED",
      },
    ],
  };

  const upstream = topology.upstream.slice(0, 4);
  const downstream = topology.downstream.slice(0, 4);
  const maxRows = Math.max(upstream.length, downstream.length, 2);
  const svgHeight = Math.max(170, maxRows * 52 + 20);
  const boxH = 40;
  const upYs = computeRowYs(upstream.length, svgHeight, boxH);
  const downYs = computeRowYs(downstream.length, svgHeight, 46);
  const coreY = svgHeight / 2 - 28;
  const corePalette =
    topology.core_status === "HEALTHY"
      ? { ...NODE_COLORS.HEALTHY, fill: "#082f49", stroke: "#22d3ee", text: "#cffafe", sub: "#67e8f9" }
      : NODE_COLORS[topology.core_status] || NODE_COLORS.UNKNOWN;

  const docTarget = topology.source_doc || "orders-service";

  const renderNode = (
    node: BlastRadiusNode,
    x: number,
    y: number,
    w: number,
    h: number
  ) => {
    const pal = NODE_COLORS[node.status] || NODE_COLORS.UNKNOWN;
    const shortName = node.name.length > 21 ? `${node.name.slice(0, 19)}..` : node.name;
    const shortSub =
      node.sublabel.length > 24 ? `${node.sublabel.slice(0, 22)}..` : node.sublabel;

    return (
      <g
        key={`${x}-${node.name}`}
        onClick={() => onSelectDoc(docTarget)}
        className="cursor-pointer"
      >
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx="8"
          fill={pal.fill}
          stroke={pal.stroke}
          strokeWidth="1.6"
        />
        <text
          x={x + w / 2}
          y={y + h * 0.44}
          textAnchor="middle"
          fill={pal.text}
          fontSize="10"
          fontWeight="600"
          fontFamily="monospace"
        >
          {shortName}
        </text>
        <text
          x={x + w / 2}
          y={y + h * 0.78}
          textAnchor="middle"
          fill={pal.sub}
          fontSize="8.5"
          fontFamily="monospace"
        >
          {shortSub || node.status}
        </text>
      </g>
    );
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          <Network className="h-3.5 w-3.5 text-cyan-400" />
          <span>Live Blast Radius Map</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] lowercase text-cyan-300">
            {topology.service}
          </span>
        </div>
        {topology.source_doc && (
          <button
            type="button"
            onClick={() => onSelectDoc(topology.source_doc!)}
            className="cursor-pointer rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 hover:border-cyan-500/40"
          >
            {topology.source_doc}
          </button>
        )}
      </div>

      <svg
        viewBox={`0 0 560 ${svgHeight}`}
        role="img"
        aria-label={`Service dependency and blast radius impact map for ${topology.service}`}
        className="w-full overflow-visible"
      >
        {upstream.map((node, i) => {
          const pal = NODE_COLORS[node.status] || NODE_COLORS.UNKNOWN;
          const yCenter = upYs[i] + boxH / 2;
          return (
            <line
              key={`edge-up-${node.name}-${i}`}
              x1="138"
              y1={yCenter}
              x2="212"
              y2={svgHeight / 2}
              stroke={pal.edge}
              strokeWidth="2"
              strokeDasharray={node.status === "IMPACTED" || node.status === "CRITICAL" ? "5 4" : undefined}
            />
          );
        })}

        {downstream.map((node, i) => {
          const pal = NODE_COLORS[node.status] || NODE_COLORS.UNKNOWN;
          const yCenter = downYs[i] + 23;
          return (
            <line
              key={`edge-down-${node.name}-${i}`}
              x1="348"
              y1={svgHeight / 2}
              x2="412"
              y2={yCenter}
              stroke={pal.edge}
              strokeWidth={node.status === "CRITICAL" ? "2.4" : "1.8"}
            />
          );
        })}

        {upstream.map((node, i) => renderNode(node, 8, upYs[i], 130, boxH))}

        {/* Core Service Node */}
        <g onClick={() => onSelectDoc(docTarget)} className="cursor-pointer">
          <rect
            x="212"
            y={coreY}
            width="136"
            height="56"
            rx="10"
            fill={corePalette.fill}
            stroke={corePalette.stroke}
            strokeWidth="2"
          />
          <text
            x="280"
            y={coreY + 20}
            textAnchor="middle"
            fill={corePalette.text}
            fontSize="11"
            fontWeight="700"
            fontFamily="monospace"
          >
            {topology.service.length > 16
              ? `${topology.service.slice(0, 14)}..`
              : topology.service}
          </text>
          <text
            x="280"
            y={coreY + 35}
            textAnchor="middle"
            fill={corePalette.text}
            fontSize="9"
            fontFamily="monospace"
          >
            {topology.version || "active"}
          </text>
          <text
            x="280"
            y={coreY + 48}
            textAnchor="middle"
            fill={corePalette.sub}
            fontSize="8.5"
            fontWeight="700"
            fontFamily="monospace"
          >
            {topology.core_sublabel || topology.core_status}
          </text>
        </g>

        {downstream.map((node, i) => renderNode(node, 412, downYs[i], 140, 46))}
      </svg>
    </div>
  );
}
