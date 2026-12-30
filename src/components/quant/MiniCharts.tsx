/**
 * MEVO Charts — Quant Research Lab Lightweight SVG Visualizations
 *
 * Crisp dark-navy SVG plots for equity/balance/drawdown curves, return/DD
 * histograms, Monte Carlo fan paths, 2D optimization surfaces, normalized
 * strategy comparison overlays, and monthly/yearly return matrices.
 */

import React from 'react';
import type {
  EquityPoint,
  HistogramBin,
  MonthlyReturnCell,
  OptimizationSurface2D,
} from '../../engine/quant/lab';
import { FONT_MONO } from '../../engine/typography';

function fmtCompact(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(v / 1_000).toFixed(1)}k`;
  return v.toFixed(0);
}

function fmtShortDate(ts: number): string {
  const d = new Date(ts);
  const y = String(d.getUTCFullYear()).slice(2);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const EquityDrawdownChart: React.FC<{
  curve: EquityPoint[];
  startingCapital: number;
  height?: number;
}> = ({ curve, startingCapital, height = 250 }) => {
  if (!curve || curve.length < 2) {
    return (
      <div className="flex items-center justify-center rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-xs text-slate-500 h-[180px]">
        No equity curve points to display.
      </div>
    );
  }

  const W = 760;
  const eqH = Math.round(height * 0.64);
  const ddTop = eqH + 14;
  const ddH = height - ddTop - 22;
  const padL = 56;
  const padR = 14;
  const padT = 14;
  const plotW = W - padL - padR;

  let minEq = startingCapital;
  let maxEq = startingCapital;
  let maxDd = 1;
  for (const pt of curve) {
    if (pt.equity < minEq) minEq = pt.equity;
    if (pt.equity > maxEq) maxEq = pt.equity;
    if (pt.balance < minEq) minEq = pt.balance;
    if (pt.balance > maxEq) maxEq = pt.balance;
    if (pt.drawdownPct > maxDd) maxDd = pt.drawdownPct;
  }
  const eqSpan = Math.max(1e-6, maxEq - minEq);
  const eqPad = eqSpan * 0.08;
  const yMin = minEq - eqPad;
  const yMax = maxEq + eqPad;

  const xOf = (idx: number) => padL + (idx / Math.max(1, curve.length - 1)) * plotW;
  const yEq = (v: number) => padT + ((yMax - v) / Math.max(1e-6, yMax - yMin)) * (eqH - padT);
  const yDd = (d: number) => ddTop + (d / Math.max(1e-6, maxDd * 1.1)) * ddH;

  const eqPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yEq(p.equity).toFixed(1)}`).join(' ');
  const balPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yEq(p.balance).toFixed(1)}`).join(' ');
  const ddArea =
    `${xOf(0).toFixed(1)},${ddTop} ` +
    curve.map((p, i) => `${xOf(i).toFixed(1)},${yDd(p.drawdownPct).toFixed(1)}`).join(' ') +
    ` ${xOf(curve.length - 1).toFixed(1)},${ddTop}`;

  const eqFinal = curve[curve.length - 1].equity;
  const eqColor = eqFinal >= startingCapital ? '#10B981' : '#EF4444';
  const baseLineY = yEq(startingCapital);

  const tickIndices = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2">
      <div className="mb-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: eqColor }} />
            Equity ({fmtCompact(eqFinal)})
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-[#60A5FA]" />
            Balance
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm bg-[#EF4444]/60" />
            Drawdown (max -{maxDd.toFixed(2)}%)
          </span>
        </div>
        <span>
          {fmtShortDate(curve[0].ts)} → {fmtShortDate(curve[curve.length - 1].ts)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full h-auto overflow-visible">
        <title>Equity and drawdown curve</title>
        {[0, 0.5, 1].map((t) => {
          const val = yMin + (yMax - yMin) * (1 - t);
          const y = padT + t * (eqH - padT);
          return (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#1E293B" strokeDasharray="3 3" strokeWidth="1" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fill="#64748B" fontSize="10.5" fontFamily={FONT_MONO}>
                {fmtCompact(val)}
              </text>
            </g>
          );
        })}
        <line
          x1={padL}
          x2={W - padR}
          y1={baseLineY}
          y2={baseLineY}
          stroke="#475569"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <polyline fill="none" stroke="#60A5FA" strokeWidth="1.2" strokeOpacity="0.65" points={balPts} />
        <polyline fill="none" stroke={eqColor} strokeWidth="2" points={eqPts} />

        {/* Drawdown subplot */}
        <line x1={padL} x2={W - padR} y1={ddTop} y2={ddTop} stroke="#334155" strokeWidth="1" />
        <polygon fill="#EF4444" fillOpacity="0.28" stroke="#EF4444" strokeWidth="1" points={ddArea} />
        <text x={padL - 6} y={ddTop + 8} textAnchor="end" fill="#64748B" fontSize="9" fontFamily="monospace">
          0%
        </text>
        <text x={padL - 6} y={ddTop + ddH} textAnchor="end" fill="#EF4444" fontSize="9" fontFamily="monospace">
          -{maxDd.toFixed(1)}%
        </text>

        {tickIndices.map((frac) => {
          const i = Math.min(curve.length - 1, Math.round(frac * (curve.length - 1)));
          return (
            <text
              key={frac}
              x={xOf(i)}
              y={height - 4}
              textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
              fill="#64748B"
              fontSize="9"
              fontFamily="monospace"
            >
              {fmtShortDate(curve[i].ts)}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

export const BarHistogramChart: React.FC<{
  bins: HistogramBin[];
  title: string;
  colorPositive?: string;
  colorNegative?: string;
  height?: number;
}> = ({ bins, title, colorPositive = '#10B981', colorNegative = '#EF4444', height = 135 }) => {
  if (!bins || bins.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 text-xs text-slate-500 h-[120px]">
        No distribution samples.
      </div>
    );
  }
  const W = 380;
  const padL = 28;
  const padR = 10;
  const padB = 26;
  const padT = 10;
  const plotW = W - padL - padR;
  const plotH = height - padT - padB;
  const maxC = Math.max(1, ...bins.map((b) => b.count));
  const bw = plotW / bins.length;

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2">
      <div className="mb-1 text-[11px] font-mono uppercase tracking-wider text-slate-400">{title}</div>
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full h-auto">
        <title>{title}</title>
        <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
        <text x={padL - 4} y={padT + 8} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          {maxC}
        </text>
        <text x={padL - 4} y={padT + plotH} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          0
        </text>
        {bins.map((b, i) => {
          const h = (b.count / maxC) * plotH;
          const x = padL + i * bw + 1;
          const y = padT + plotH - h;
          const mid = (b.min + b.max) / 2;
          const col = mid >= 0 ? colorPositive : colorNegative;
          return (
            <g key={`${b.min}_${b.max}_${b.label}`}>
              <rect x={x} y={y} width={Math.max(2, bw - 2)} height={h} fill={col} fillOpacity="0.8">
                <title>
                  {b.label}: {b.count}
                </title>
              </rect>
              {(i === 0 || i === Math.floor(bins.length / 2) || i === bins.length - 1) && (
                <text
                  x={x + bw / 2}
                  y={height - 8}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily={FONT_MONO}
                >
                  {b.min.toFixed(1)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const MonteCarloFanChart: React.FC<{
  samplePaths: number[][];
  startingCapital: number;
  height?: number;
}> = ({ samplePaths, startingCapital, height = 210 }) => {
  if (!samplePaths || samplePaths.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-xs text-slate-500 h-[160px]">
        No Monte Carlo paths available.
      </div>
    );
  }
  const W = 720;
  const padL = 54;
  const padR = 12;
  const padT = 12;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = height - padT - padB;

  let minV = startingCapital;
  let maxV = startingCapital;
  let maxLen = 2;
  for (const path of samplePaths) {
    if (path.length > maxLen) maxLen = path.length;
    for (const v of path) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  const span = Math.max(1e-6, maxV - minV);
  const yMin = minV - span * 0.06;
  const yMax = maxV + span * 0.06;
  const xOf = (i: number, len: number) => padL + (i / Math.max(1, len - 1)) * plotW;
  const yOf = (v: number) => padT + ((yMax - v) / Math.max(1e-6, yMax - yMin)) * plotH;

  // Build approximate median path across samplePaths at normalized index
  const steps = Math.min(maxLen, 60);
  const medianPts: string[] = [];
  for (let s = 0; s < steps; s++) {
    const frac = s / Math.max(1, steps - 1);
    const vals: number[] = [];
    for (const path of samplePaths) {
      if (!path.length) continue;
      const idx = Math.min(path.length - 1, Math.round(frac * (path.length - 1)));
      vals.push(path[idx]);
    }
    vals.sort((a, b) => a - b);
    const med = vals[Math.floor(vals.length / 2)] ?? startingCapital;
    medianPts.push(`${(padL + frac * plotW).toFixed(1)},${yOf(med).toFixed(1)}`);
  }

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2">
      <div className="mb-1 flex items-center justify-between text-[11px] font-mono text-slate-400">
        <span>Simulated Equity Fan ({samplePaths.length} sampled paths)</span>
        <span className="text-[#2EC4B6]">Highlighted = Sample Median</span>
      </div>
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full h-auto">
        <title>Monte Carlo simulated equity fan chart</title>
        {[0, 0.5, 1].map((t) => {
          const val = yMin + (yMax - yMin) * (1 - t);
          const y = padT + t * plotH;
          return (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#1E293B" strokeDasharray="3 3" strokeWidth="1" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
                {fmtCompact(val)}
              </text>
            </g>
          );
        })}
        <line
          x1={padL}
          x2={W - padR}
          y1={yOf(startingCapital)}
          y2={yOf(startingCapital)}
          stroke="#475569"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        {samplePaths.map((path) => {
          const pts = path.map((v, i) => `${xOf(i, path.length).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
          return <polyline key={pts} fill="none" stroke="#3B82F6" strokeOpacity="0.22" strokeWidth="1" points={pts} />;
        })}
        <polyline fill="none" stroke="#2EC4B6" strokeWidth="2.2" points={medianPts.join(' ')} />
      </svg>
    </div>
  );
};

export const Heatmap2DChart: React.FC<{
  surface: OptimizationSurface2D;
}> = ({ surface }) => {
  const flatScores: number[] = [];
  for (const row of surface.scores) {
    for (const v of row) {
      if (v != null && Number.isFinite(v)) flatScores.push(v);
    }
  }
  const minS = flatScores.length ? Math.min(...flatScores) : 0;
  const maxS = flatScores.length ? Math.max(...flatScores) : 1;
  const span = Math.max(1e-9, maxS - minS);

  const colorFor = (v: number | null) => {
    if (v == null || !Number.isFinite(v)) return '#0F172A';
    const t = Math.max(0, Math.min(1, (v - minS) / span));
    if (t < 0.5) {
      const k = t * 2;
      const r = Math.round(180 - 60 * k);
      const g = Math.round(45 + 95 * k);
      const b = Math.round(60 + 25 * k);
      return `rgb(${r},${g},${b})`;
    }
    const k = (t - 0.5) * 2;
    const r = Math.round(120 - 104 * k);
    const g = Math.round(140 + 56 * k);
    const b = Math.round(85 + 97 * k);
    return `rgb(${r},${g},${b})`;
  };

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2.5 overflow-x-auto">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-mono text-slate-400">
        <span>
          2D Surface: <strong className="text-slate-200">{surface.xParamId}</strong> (X) vs{' '}
          <strong className="text-slate-200">{surface.yParamId}</strong> (Y)
        </span>
        <span>
          Range: {minS.toFixed(2)} → {maxS.toFixed(2)}
        </span>
      </div>
      <table className="border-separate border-spacing-[1px] text-[11px] font-mono">
        <thead>
          <tr>
            <th className="p-1 text-left text-slate-500">{surface.yParamId}\{surface.xParamId}</th>
            {surface.xValues.map((xv) => (
              <th key={String(xv)} className="px-2 py-1 text-center text-slate-400 font-normal">
                {xv}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {surface.yValues.map((yv, yi) => (
            <tr key={String(yv)}>
              <td className="pr-2 py-1 text-right text-slate-400">{yv}</td>
              {surface.xValues.map((xv, xi) => {
                const sc = surface.scores[yi]?.[xi] ?? null;
                return (
                  <td
                    key={`${String(xv)}_${String(yv)}`}
                    title={`${surface.xParamId}=${xv}, ${surface.yParamId}=${yv}: ${sc != null ? sc.toFixed(3) : 'N/A'}`}
                    className="h-7 min-w-[44px] border-0 rounded-[2px] text-center text-[11px] font-mono tabular-nums text-white/90"
                    style={{ backgroundColor: colorFor(sc) }}
                  >
                    {sc != null ? sc.toFixed(1) : '—'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const COMP_COLORS = ['#2EC4B6', '#3B82F6', '#F59E0B', '#A855F7', '#EF4444', '#10B981'];

export const ComparisonOverlayChart: React.FC<{
  series: Array<{ label: string; startingCapital: number; curve: EquityPoint[] }>;
  height?: number;
}> = ({ series, height = 220 }) => {
  if (!series.length) return null;
  const W = 740;
  const padL = 48;
  const padR = 14;
  const padT = 14;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = height - padT - padB;

  let minPct = 0;
  let maxPct = 0;
  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const s of series) {
    for (const pt of s.curve) {
      const pct = s.startingCapital > 0 ? ((pt.equity - s.startingCapital) / s.startingCapital) * 100 : 0;
      if (pct < minPct) minPct = pct;
      if (pct > maxPct) maxPct = pct;
      if (pt.ts < minTs) minTs = pt.ts;
      if (pt.ts > maxTs) maxTs = pt.ts;
    }
  }
  if (!Number.isFinite(minTs) || !Number.isFinite(maxTs) || maxTs <= minTs) {
    return <div className="p-3 text-xs text-slate-500">Insufficient overlapping timestamps.</div>;
  }
  const span = Math.max(1e-3, maxPct - minPct);
  const yMin = minPct - span * 0.08;
  const yMax = maxPct + span * 0.08;
  const xOf = (ts: number) => padL + ((ts - minTs) / Math.max(1, maxTs - minTs)) * plotW;
  const yOf = (pct: number) => padT + ((yMax - pct) / Math.max(1e-6, yMax - yMin)) * plotH;

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2">
      <div className="mb-1 flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-300">
        {series.map((s, idx) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: COMP_COLORS[idx % COMP_COLORS.length] }}
            />
            {s.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full h-auto">
        <title>Strategy comparison return curves</title>
        {[0, 0.5, 1].map((t) => {
          const val = yMin + (yMax - yMin) * (1 - t);
          const y = padT + t * plotH;
          return (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#1E293B" strokeDasharray="3 3" strokeWidth="1" />
              <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
                {val.toFixed(1)}%
              </text>
            </g>
          );
        })}
        <line x1={padL} x2={W - padR} y1={yOf(0)} y2={yOf(0)} stroke="#475569" strokeDasharray="4 4" strokeWidth="1" />
        {series.map((s, idx) => {
          const pts = s.curve
            .map((pt) => {
              const pct = s.startingCapital > 0 ? ((pt.equity - s.startingCapital) / s.startingCapital) * 100 : 0;
              return `${xOf(pt.ts).toFixed(1)},${yOf(pct).toFixed(1)}`;
            })
            .join(' ');
          return (
            <polyline
              key={s.label}
              fill="none"
              stroke={COMP_COLORS[idx % COMP_COLORS.length]}
              strokeWidth="1.9"
              points={pts}
            />
          );
        })}
        <text x={padL} y={height - 4} fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          {fmtShortDate(minTs)}
        </text>
        <text x={W - padR} y={height - 4} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          {fmtShortDate(maxTs)}
        </text>
      </svg>
    </div>
  );
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const MonthlyMatrix: React.FC<{
  monthly: MonthlyReturnCell[];
  yearly: Array<{ year: number; returnPct: number; netPnl: number; trades: number; isIncompletePeriod?: boolean }>;
}> = ({ monthly, yearly }) => {
  if (!monthly.length) {
    return (
      <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 text-xs text-slate-500">
        No closed monthly observations yet.
      </div>
    );
  }
  const years = Array.from(new Set(monthly.map((m) => m.year))).sort((a, b) => a - b);
  const byKey = new Map<string, MonthlyReturnCell>();
  for (const m of monthly) byKey.set(`${m.year}-${m.month}`, m);
  const yrMap = new Map(yearly.map((y) => [y.year, y]));
  const hasAnyPartial = monthly.some((m) => m.isIncompletePeriod) || yearly.some((y) => y.isIncompletePeriod);

  const cellStyle = (pct: number | undefined): string => {
    if (pct == null) return 'text-slate-600 bg-[#0A0F1D]';
    if (pct > 5) return 'text-emerald-200 bg-emerald-900/60';
    if (pct > 0) return 'text-emerald-300 bg-emerald-950/60';
    if (pct < -5) return 'text-rose-200 bg-rose-900/60';
    if (pct < 0) return 'text-rose-300 bg-rose-950/60';
    return 'text-slate-300 bg-[#0E1525]';
  };

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2 overflow-x-auto">
      <div className="mb-1 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
        <span>Monthly Returns Matrix (%)</span>
        {hasAnyPartial && (
          <span className="text-[11px] normal-case text-amber-300/90">* partial period (mid-month/year boundary)</span>
        )}
      </div>
      <table className="w-full border-separate border-spacing-[1px] text-[11px] font-mono">
        <thead>
          <tr className="text-slate-500">
            <th className="p-1 text-left">Year</th>
            {MONTHS.map((m) => (
              <th key={m} className="p-1 text-center font-normal">
                {m}
              </th>
            ))}
            <th className="p-1 text-right text-slate-300">Total</th>
          </tr>
        </thead>
        <tbody>
          {years.map((yr) => {
            const yrEntry = yrMap.get(yr);
            return (
              <tr key={yr}>
                <td className="p-1 font-semibold text-slate-300">{yr}</td>
                {MONTHS.map((mName, mIdx) => {
                  const c = byKey.get(`${yr}-${mIdx + 1}`);
                  const partial = Boolean(c?.isIncompletePeriod);
                  return (
                    <td
                      key={`${yr}_${mName}`}
                      title={
                        c
                          ? `${MONTHS[mIdx]} ${yr}: ${c.returnPct.toFixed(2)}% (${c.trades} trades)${partial ? ' — Partial month' : ''}`
                          : 'No data'
                      }
                      className={`p-1 text-center border-0 rounded-[2px] ${partial ? 'shadow-[inset_0_-1px_0_rgba(251,191,36,0.6)]' : ''} ${cellStyle(c?.returnPct)}`}
                    >
                      {c ? `${c.returnPct >= 0 ? '+' : ''}${c.returnPct.toFixed(1)}${partial ? '*' : ''}` : '·'}
                    </td>
                  );
                })}
                <td
                  title={yrEntry?.isIncompletePeriod ? `${yr} partial year` : `${yr} full year`}
                  className={`p-1 text-right font-semibold ${cellStyle(yrEntry?.returnPct)}`}
                >
                  {yrEntry
                    ? `${yrEntry.returnPct >= 0 ? '+' : ''}${yrEntry.returnPct.toFixed(1)}%${yrEntry.isIncompletePeriod ? '*' : ''}`
                    : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
