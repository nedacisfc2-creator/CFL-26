import React, { useState } from 'react';
import type { TeamPerformancePoint } from '../types';

interface RadarChartProps {
  metrics: { label: string; value: number }[];
  accentColor?: string;
}

export const TeamRadarChart: React.FC<RadarChartProps> = ({
  metrics,
  accentColor = '#059669',
}) => {
  const size = 260;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 84;
  const levels = [25, 50, 75, 100];
  const count = metrics.length;

  const getPoint = (idx: number, val: number) => {
    const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
    const r = (Math.max(0, Math.min(100, val)) / 100) * radius;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const polygonPoints = metrics
    .map((m, i) => {
      const pt = getPoint(i, m.value);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[260px] mx-auto overflow-visible">
      {/* Grid Rings */}
      {levels.map((lvl) => {
        const pts = metrics
          .map((_, i) => {
            const pt = getPoint(i, lvl);
            return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <polygon
            key={lvl}
            points={pts}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth="1"
          />
        );
      })}

      {/* Spokes */}
      {metrics.map((m, i) => {
        const edge = getPoint(i, 100);
        const labelPt = getPoint(i, 122);
        return (
          <g key={m.label}>
            <line x1={cx} y1={cy} x2={edge.x} y2={edge.y} stroke="#e2e8f0" strokeWidth="1" />
            <text
              x={labelPt.x}
              y={labelPt.y}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize="10"
              fontWeight="600"
              fill="#475569"
            >
              {m.label}
            </text>
          </g>
        );
      })}

      {/* Data Polygon */}
      <polygon
        points={polygonPoints}
        fill={accentColor}
        fillOpacity="0.2"
        stroke={accentColor}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />

      {/* Vertices */}
      {metrics.map((m, i) => {
        const pt = getPoint(i, m.value);
        return (
          <g key={m.label}>
            <circle cx={pt.x} cy={pt.y} r="4" fill={accentColor} stroke="#ffffff" strokeWidth="1.5" />
          </g>
        );
      })}
    </svg>
  );
};

interface TrendChartProps {
  history: TeamPerformancePoint[];
}

export const TeamTrendChart: React.FC<TrendChartProps> = ({ history }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const data = history.length > 0 ? history : [
    { matchLabel: 'MD1', attackEff: 75, defenseSolid: 75, passAcc: 78, transition: 76, discipline: 88 },
  ];

  const w = 440;
  const h = 200;
  const padX = 36;
  const padY = 24;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  const xPos = (i: number) => (data.length === 1 ? padX + innerW / 2 : padX + (i / (data.length - 1)) * innerW);
  const yPos = (val: number) => padY + ((100 - Math.max(40, Math.min(100, val))) / 60) * innerH;

  const makePath = (getter: (d: TeamPerformancePoint) => number) =>
    data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i).toFixed(1)} ${yPos(getter(d)).toFixed(1)}`).join(' ');

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto">
        {[50, 70, 90].map((v) => (
          <g key={v}>
            <line x1={padX} y1={yPos(v)} x2={w - padX} y2={yPos(v)} stroke="#f1f5f9" strokeWidth="1" />
            <text x={padX - 8} y={yPos(v) + 3} textAnchor="end" fontSize="10" fill="#94a3b8" className="font-mono">
              {v}
            </text>
          </g>
        ))}

        <path d={makePath((d) => d.attackEff)} fill="none" stroke="#059669" strokeWidth="2.5" strokeLinecap="round" />
        <path d={makePath((d) => d.defenseSolid)} fill="none" stroke="#4f46e5" strokeWidth="2.5" strokeLinecap="round" />
        <path d={makePath((d) => d.passAcc)} fill="none" stroke="#d97706" strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" />

        {data.map((d, i) => (
          <g
            key={d.matchLabel}
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
            className="cursor-pointer"
          >
            <circle cx={xPos(i)} cy={yPos(d.attackEff)} r="4" fill="#059669" />
            <circle cx={xPos(i)} cy={yPos(d.defenseSolid)} r="4" fill="#4f46e5" />
            <circle cx={xPos(i)} cy={yPos(d.passAcc)} r="3.5" fill="#d97706" />
            <text x={xPos(i)} y={h - 4} textAnchor="middle" fontSize="10" fill="#64748b" fontWeight="500">
              {d.matchLabel}
            </text>
          </g>
        ))}
      </svg>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" /> Serangan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-indigo-600" /> Pertahanan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-600" /> Akurasi Umpan
          </span>
        </div>
        {hoverIdx !== null && data[hoverIdx] && (
          <span className="font-mono text-slate-800 font-semibold tabular-nums">
            {data[hoverIdx].matchLabel}: Atk {data[hoverIdx].attackEff} · Def {data[hoverIdx].defenseSolid} · Pass {data[hoverIdx].passAcc}%
          </span>
        )}
      </div>
    </div>
  );
};
