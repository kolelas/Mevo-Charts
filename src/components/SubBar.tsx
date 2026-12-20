import React, { useEffect, useState } from 'react';
import {
  ALL_TIMEFRAMES,
  CUSTOM_RESAMPLED_TIMEFRAMES,
  PRIMARY_UI_TIMEFRAMES,
} from '../engine/timeframes';
import type { ChartType, MarketType, SyncState, Timeframe } from '../types/mevo';

interface SubBarProps {
  activeTf: Timeframe;
  activeMarket: MarketType;
  chartType: ChartType;
  logScale: boolean;
  autoScale: boolean;
  showVP: boolean;
  showSessions: boolean;
  showStructure: boolean;
  showFootprint: boolean;
  sync: SyncState;
  onTfChange: (tf: Timeframe) => void;
  onTypeChange: (type: ChartType) => void;
  onToggleLog: () => void;
  onResetAutoScale: () => void;
  onToggleVP: () => void;
  onToggleSessions: () => void;
  onToggleStructure: () => void;
  onToggleFootprint: () => void;
  onToggleSync: (key: keyof SyncState) => void;
}

const UtcClock: React.FC = () => {
  const [clock, setClock] = useState(() => 'UTC ' + new Date().toISOString().slice(11, 19));
  useEffect(() => {
    const id = window.setInterval(() => {
      setClock('UTC ' + new Date().toISOString().slice(11, 19));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="mono muted" style={{ fontSize: 10 }}>
      {clock}
    </span>
  );
};

export const SubBar: React.FC<SubBarProps> = ({
  activeTf,
  activeMarket,
  chartType,
  logScale,
  autoScale,
  showVP,
  showSessions,
  showStructure,
  showFootprint,
  sync,
  onTfChange,
  onTypeChange,
  onToggleLog,
  onResetAutoScale,
  onToggleVP,
  onToggleSessions,
  onToggleStructure,
  onToggleFootprint,
  onToggleSync,
}) => {
  const isResampledActive = CUSTOM_RESAMPLED_TIMEFRAMES.includes(activeTf);

  return (
    <div className="mevo-subbar">
      <div className="tb-group">
        <span className="muted" style={{ fontSize: 10, marginRight: 2 }}>
          TF
        </span>
        {PRIMARY_UI_TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            className={`tf-pill ${activeTf === tf ? 'active' : ''}`}
            onClick={() => onTfChange(tf)}
          >
            {tf}
          </button>
        ))}
        <select
          value={activeTf}
          onChange={(e) => onTfChange(e.target.value as Timeframe)}
          title="All Binance Native & Custom Resampled Timeframes"
          style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}
        >
          {ALL_TIMEFRAMES.map((tf) => {
            const spotOnlyDisabled = tf === '1s' && activeMarket !== 'spot';
            const resampled = CUSTOM_RESAMPLED_TIMEFRAMES.includes(tf);
            return (
              <option key={tf} value={tf} disabled={spotOnlyDisabled}>
                {tf}
                {resampled ? ' (RESAMPLED)' : ''}
                {tf === '1s' ? ' (SPOT)' : ''}
              </option>
            );
          })}
        </select>
        {isResampledActive && (
          <span className="na-badge" title="Deterministically aggregated from Binance base candles">
            RESAMPLED
          </span>
        )}
        <div className="divider-v" />
        <select
          value={chartType}
          onChange={(e) => onTypeChange(e.target.value as ChartType)}
          title="Chart Type"
        >
          <option value="candle">Candles</option>
          <option value="hollow">Hollow Candles</option>
          <option value="ohlc">OHLC Bars</option>
          <option value="line">Line</option>
          <option value="area">Area</option>
          <option value="baseline">Baseline</option>
          <option value="heikin">Heikin-Ashi</option>
          <option value="renko">Renko</option>
          <option value="range">Range Bars</option>
        </select>
        <button className={logScale ? 'active' : ''} onClick={onToggleLog} title="Toggle Logarithmic Scale">
          Log
        </button>
        <button className={autoScale ? 'active' : ''} onClick={onResetAutoScale} title="Auto Scale">
          Auto
        </button>
        <button className={showVP ? 'active' : ''} onClick={onToggleVP} title="Toggle Range-Weighted Volume Profile + POC/VAH/VAL">
          VP
        </button>
        <button className={showSessions ? 'active' : ''} onClick={onToggleSessions} title="Toggle UTC Session Boundaries">
          Sessions
        </button>
        <button className={showStructure ? 'active' : ''} onClick={onToggleStructure} title="Toggle Causal Market Structure (BOS / CHoCH / FVG)">
          SMC
        </button>
        <button className={showFootprint ? 'active' : ''} onClick={onToggleFootprint} title="Toggle Trade-Derived Footprint Overlay (Real aggTrades)">
          FP
        </button>
      </div>

      <div className="tb-group">
        <span className="muted" style={{ fontSize: 9.5, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
          Sync:
        </span>
        {(
          [
            ['crosshair', 'Crosshair'],
            ['symbol', 'Symbol'],
            ['timeframe', 'TF'],
            ['range', 'Range'],
            ['drawings', 'Drawings'],
          ] as const
        ).map(([k, lbl]) => (
          <button
            key={k}
            className={`sync-pill ${sync[k] ? 'on' : ''}`}
            onClick={() => onToggleSync(k)}
          >
            {lbl}
          </button>
        ))}
        <div className="divider-v" />
        <UtcClock />
      </div>
    </div>
  );
};
