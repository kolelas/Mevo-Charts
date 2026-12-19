import React, { useEffect, useState } from 'react';
import type { ChartType, SyncState, Timeframe } from '../types/mevo';

interface SubBarProps {
  activeTf: Timeframe;
  chartType: ChartType;
  logScale: boolean;
  autoScale: boolean;
  showVP: boolean;
  showSessions: boolean;
  sync: SyncState;
  onTfChange: (tf: Timeframe) => void;
  onTypeChange: (type: ChartType) => void;
  onToggleLog: () => void;
  onResetAutoScale: () => void;
  onToggleVP: () => void;
  onToggleSessions: () => void;
  onToggleSync: (key: keyof SyncState) => void;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D', '1W'];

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
  chartType,
  logScale,
  autoScale,
  showVP,
  showSessions,
  sync,
  onTfChange,
  onTypeChange,
  onToggleLog,
  onResetAutoScale,
  onToggleVP,
  onToggleSessions,
  onToggleSync,
}) => {
  return (
    <div className="mevo-subbar">
      <div className="tb-group">
        <span className="muted" style={{ fontSize: 10, marginRight: 2 }}>
          TF
        </span>
        {TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            className={`tf-pill ${activeTf === tf ? 'active' : ''}`}
            onClick={() => onTfChange(tf)}
          >
            {tf}
          </button>
        ))}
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
        <button className={showVP ? 'active' : ''} onClick={onToggleVP} title="Toggle Right-Edge Volume Profile">
          VP
        </button>
        <button className={showSessions ? 'active' : ''} onClick={onToggleSessions} title="Toggle Session Markers">
          Sessions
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
