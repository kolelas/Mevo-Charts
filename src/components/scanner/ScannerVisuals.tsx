/**
 * MEVO Charts — Batch 6: Market Scanner & Intelligence Visualizations
 *
 * All visuals render strictly from real computed ScannerResultRow and
 * BreadthSummary data — zero fabricated sample market data.
 */

import React from 'react';
import { REGIME_LABELS } from '../../engine/scanner';
import type { BreadthSummary, MarketRegimeId, ScannerResultRow } from '../../engine/scanner';
import { FONT_MONO } from '../../engine/typography';

const REGIME_COLORS: Record<MarketRegimeId, string> = {
  trending_up: '#10B981',
  trending_down: '#EF4444',
  range_bound: '#60A5FA',
  high_volatility: '#F59E0B',
  low_volatility: '#94A3B8',
  vol_expansion: '#F97316',
  vol_contraction: '#A855F7',
  transition: '#64748B',
};

export const MarketHeatmap: React.FC<{
  rows: ScannerResultRow[];
  onSelect: (row: ScannerResultRow) => void;
}> = ({ rows, onSelect }) => {
  const validRows = rows.filter((r) => !r.isUnresolved && r.metrics.dataStatus !== 'unavailable');
  const usable = validRows.slice(0, 36);
  if (!usable.length) {
    return (
      <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-4 text-center text-xs text-slate-500">
        No resolved scanned instruments available for heatmap.
      </div>
    );
  }
  const colorFor = (pct: number | null) => {
    if (pct == null || !Number.isFinite(pct)) return 'bg-[#0F172A]/85 text-slate-400';
    if (pct >= 6) return 'bg-emerald-700/80 text-white';
    if (pct >= 2) return 'bg-emerald-800/70 text-emerald-100';
    if (pct > 0) return 'bg-emerald-950/75 text-emerald-300';
    if (pct <= -6) return 'bg-rose-700/80 text-white';
    if (pct <= -2) return 'bg-rose-800/70 text-rose-100';
    if (pct < 0) return 'bg-rose-950/75 text-rose-300';
    return 'bg-[#111827]/85 text-slate-300';
  };

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2.5">
      <div className="mb-2 flex items-center justify-between text-[11px] font-mono tabular-nums uppercase tracking-wider text-slate-400">
        <span>Market Heatmap (24h / Bar Change %)</span>
        <span>Showing {usable.length} of {validRows.length} resolved</span>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-1.5">
        {usable.map((r) => {
          const chg = r.metrics.change24hPct ?? r.metrics.priceChangePct;
          return (
            <button
              key={r.key}
              type="button"
              onClick={() => onSelect(r)}
              title={`${r.metrics.symbol} (${r.metrics.marketType}) · Score ${r.score.overallScore} · ${r.regimeAssessment.label}`}
              className={`rounded border-0 px-1.5 py-2 text-center font-mono transition-transform hover:scale-[1.03] ${colorFor(chg)}`}
            >
              <div className="truncate text-[11px] font-semibold">
                {r.metrics.symbol.replace('USDT', '').replace('SYNTH-', '')}
              </div>
              <div className="text-[11px] tabular-nums">
                {chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[11px] opacity-85 tabular-nums">S:{r.score.overallScore}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const MomentumVolatilityScatter: React.FC<{
  rows: ScannerResultRow[];
  onSelect: (row: ScannerResultRow) => void;
}> = ({ rows, onSelect }) => {
  const pts = rows.filter(
    (r) => !r.isUnresolved && r.metrics.dataStatus !== 'unavailable' && r.metrics.roc10Pct != null && r.metrics.atrPct != null
  );
  if (pts.length < 2) {
    return (
      <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-4 text-center text-xs text-slate-500 h-[190px] flex items-center justify-center">
        Need ≥ 2 instruments with loaded bars (ROC & ATR%) for Momentum vs Volatility scatter.
      </div>
    );
  }
  const W = 440;
  const H = 200;
  const padL = 42;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xs = pts.map((p) => p.metrics.atrPct!);
  const ys = pts.map((p) => p.metrics.roc10Pct!);
  const xMin = Math.min(...xs) * 0.9;
  const xMax = Math.max(...xs) * 1.08 + 0.05;
  const yMin = Math.min(-1, ...ys) * 1.1;
  const yMax = Math.max(1, ...ys) * 1.1;

  const xOf = (v: number) => padL + ((v - xMin) / Math.max(1e-6, xMax - xMin)) * plotW;
  const yOf = (v: number) => padT + ((yMax - v) / Math.max(1e-6, yMax - yMin)) * plotH;

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2">
      <div className="mb-1 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
        <span>Momentum (ROC10%) vs Volatility (ATR%)</span>
        <span>n={pts.length}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        <title>Momentum vs Volatility scatter plot</title>
        <line x1={padL} x2={W - padR} y1={yOf(0)} y2={yOf(0)} stroke="#334155" strokeDasharray="3 3" strokeWidth="1" />
        <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
        <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
        <text x={padL - 4} y={padT + 8} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          {yMax.toFixed(1)}%
        </text>
        <text x={padL - 4} y={yOf(0) + 3} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          0%
        </text>
        <text x={padL - 4} y={padT + plotH} textAnchor="end" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          {yMin.toFixed(1)}%
        </text>
        <text x={padL + plotW / 2} y={H - 5} textAnchor="middle" fill="#64748B" fontSize="10" fontFamily={FONT_MONO}>
          ATR % ({xMin.toFixed(2)}% → {xMax.toFixed(2)}%)
        </text>
        {pts.map((r) => {
          const cx = xOf(r.metrics.atrPct!);
          const cy = yOf(r.metrics.roc10Pct!);
          const col = REGIME_COLORS[r.metrics.regime] || '#2EC4B6';
          return (
            /* biome-ignore lint/a11y/useSemanticElements: SVG <g> element is an interactive scatter point inside <svg> */
            <g
              key={r.key}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              onClick={() => onSelect(r)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(r);
                }
              }}
            >
              <circle cx={cx} cy={cy} r={4.5} fill={col} fillOpacity="0.82" stroke="#060911" strokeWidth="1">
                <title>
                  {r.metrics.symbol}: ROC={r.metrics.roc10Pct!.toFixed(2)}%, ATR={r.metrics.atrPct!.toFixed(2)}%, Regime={r.regimeAssessment.label}
                </title>
              </circle>
              {pts.length <= 20 && (
                <text x={cx + 6} y={cy + 3} fill="#CBD5E1" fontSize="9" fontFamily={FONT_MONO}>
                  {r.metrics.symbol.replace('USDT', '').replace('SYNTH-', '')}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const RegimeDistributionBars: React.FC<{ breadth: BreadthSummary }> = ({ breadth }) => {
  const entries = (Object.keys(breadth.regimeCounts) as MarketRegimeId[])
    .map((id) => ({ id, label: REGIME_LABELS[id], count: breadth.regimeCounts[id] }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count);
  const denom = Math.max(0, breadth.availableCount || breadth.scannedCount);
  const total = Math.max(1, denom);

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2.5 space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
        <span>Regime Distribution</span>
        <span>n={denom} resolved</span>
      </div>
      {entries.length === 0 ? (
        <div className="text-xs text-slate-500">No regime data yet.</div>
      ) : (
        <div className="space-y-1.5">
          {entries.map((e) => {
            const pct = (e.count / total) * 100;
            return (
              <div key={e.id} className="space-y-0.5">
                <div className="flex justify-between text-[11px] font-mono">
                  <span className="text-slate-300">{e.label}</span>
                  <span className="text-slate-400">
                    {e.count} ({pct.toFixed(0)}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded bg-[#1E293B]">
                  <div
                    className="h-full"
                    style={{ width: `${pct}%`, backgroundColor: REGIME_COLORS[e.id] }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const RelativeStrengthChart: React.FC<{
  rows: ScannerResultRow[];
  benchmark: string;
}> = ({ rows, benchmark }) => {
  const usable = rows
    .filter(
      (r) =>
        !r.isUnresolved &&
        r.metrics.dataStatus !== 'unavailable' &&
        r.metrics.relativeStrengthPct != null
    )
    .sort((a, b) => (b.metrics.relativeStrengthPct ?? 0) - (a.metrics.relativeStrengthPct ?? 0));
  const display = [...usable.slice(0, 6), ...usable.slice(-6).filter((x) => !usable.slice(0, 6).includes(x))];

  if (!display.length) {
    return (
      <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-4 text-center text-xs text-slate-500">
        No benchmark-aligned relative strength values computed (enable historical bar loading).
      </div>
    );
  }
  const maxAbs = Math.max(1, ...display.map((r) => Math.abs(r.metrics.relativeStrengthPct!)));

  return (
    <div className="rounded border-0 bg-[#060911]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2.5 space-y-1.5">
      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
        Relative Strength Leaders &amp; Laggards vs {benchmark}
      </div>
      {display.map((r) => {
        const rs = r.metrics.relativeStrengthPct!;
        const w = Math.min(100, (Math.abs(rs) / maxAbs) * 100);
        const pos = rs >= 0;
        return (
          <div key={r.key} className="grid grid-cols-[90px_1fr_64px] items-center gap-2 text-[11px] font-mono">
            <span className="truncate text-slate-200">{r.metrics.symbol}</span>
            <div className="relative h-2.5 overflow-hidden rounded bg-[#1E293B]">
              <div
                className={`h-full ${pos ? 'bg-emerald-500' : 'bg-rose-500'}`}
                style={{ width: `${w}%` }}
              />
            </div>
            <span className={`text-right ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
              {pos ? '+' : ''}
              {rs.toFixed(2)}%
            </span>
          </div>
        );
      })}
    </div>
  );
};
