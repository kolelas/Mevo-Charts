import React, { useEffect, useState } from 'react';
import { CalendarDays, Maximize2, Minimize2, Settings } from 'lucide-react';
import { CHART_TYPE_DOCS, isTransformedChartType } from '../engine/chartTypes';
import {
  ALL_TIMEFRAMES,
  CUSTOM_RESAMPLED_TIMEFRAMES,
  PRIMARY_UI_TIMEFRAMES,
} from '../engine/timeframes';
import type {
  ChartType,
  MagnetMode,
  MarketType,
  PriceScaleMode,
  SyncState,
  Timeframe,
} from '../types/mevo';

interface SubBarProps {
  activeTf: Timeframe;
  activeMarket: MarketType;
  chartType: ChartType;
  logScale: boolean;
  scaleMode?: PriceScaleMode;
  scaleInverted?: boolean;
  autoScale: boolean;
  showVP: boolean;
  showSessions: boolean;
  showStructure: boolean;
  showFootprint: boolean;
  showEconomicEvents?: boolean;
  magnetMode?: MagnetMode;
  isMaximized?: boolean;
  sync: SyncState;
  onTfChange: (tf: Timeframe) => void;
  onTypeChange: (type: ChartType) => void;
  onToggleLog: () => void;
  onScaleModeChange?: (mode: PriceScaleMode) => void;
  onToggleInvert?: () => void;
  onResetAutoScale: () => void;
  onToggleVP: () => void;
  onToggleSessions: () => void;
  onToggleStructure: () => void;
  onToggleFootprint: () => void;
  onToggleEconomicEvents?: () => void;
  onToggleSync: (key: keyof SyncState) => void;
  chartConfigOpen?: boolean;
  onOpenChartConfig?: () => void;
  onToggleMaximize?: () => void;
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
    <span className="mono muted" style={{ fontSize: 11 }}>
      {clock}
    </span>
  );
};

export const SubBar: React.FC<SubBarProps> = ({
  activeTf,
  activeMarket,
  chartType,
  logScale,
  scaleMode,
  scaleInverted = false,
  autoScale,
  showVP,
  showSessions,
  showStructure,
  showFootprint,
  showEconomicEvents = true,
  magnetMode = 'off',
  isMaximized = false,
  sync,
  onTfChange,
  onTypeChange,
  onToggleLog,
  onScaleModeChange,
  onToggleInvert,
  onResetAutoScale,
  onToggleVP,
  onToggleSessions,
  onToggleStructure,
  onToggleFootprint,
  onToggleEconomicEvents,
  onToggleSync,
  chartConfigOpen = false,
  onOpenChartConfig,
  onToggleMaximize,
}) => {
  const isResampledActive = CUSTOM_RESAMPLED_TIMEFRAMES.includes(activeTf);
  const transformed = isTransformedChartType(chartType);
  const effectiveMode: PriceScaleMode = scaleMode || (logScale ? 'log' : 'normal');

  return (
    <div className="mevo-subbar">
      <div className="tb-group">
        <span className="muted" style={{ fontSize: 11, fontWeight: 500, marginRight: 2 }}>
          TF
        </span>
        {PRIMARY_UI_TIMEFRAMES.map((tf) => (
          <button type="button"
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
          style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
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
          title="Chart Type (all 15 rendering modes)"
        >
          {CHART_TYPE_DOCS.map((doc) => (
            <option key={doc.id} value={doc.id}>
              {doc.label}
              {doc.isTransformed ? ' *' : ''}
            </option>
          ))}
        </select>
        {transformed && (
          <span className="na-badge" style={{ fontSize: 11, color: 'var(--warn)', borderColor: 'rgba(226,168,86,0.4)' }} title="Derived/transformed price series — non-native fills">
            DERIVED
          </span>
        )}
        {onScaleModeChange ? (
          <select
            value={effectiveMode}
            onChange={(e) => onScaleModeChange(e.target.value as PriceScaleMode)}
            title="Price Scale Mode"
            style={{ fontSize: 11 }}
          >
            <option value="normal">Lin</option>
            <option value="log">Log</option>
            <option value="percent">%</option>
            <option value="indexed100">Idx100</option>
          </select>
        ) : (
          <button type="button" className={logScale ? 'active' : ''} onClick={onToggleLog} title="Toggle Logarithmic Scale">
            Log
          </button>
        )}
        {onToggleInvert && (
          <button type="button" className={scaleInverted ? 'active' : ''} onClick={onToggleInvert} title="Invert Price Scale">
            Inv
          </button>
        )}
        <button type="button" className={autoScale ? 'active' : ''} onClick={onResetAutoScale} title="Auto Scale">
          Auto
        </button>
        <button type="button" className={showVP ? 'active' : ''} onClick={onToggleVP} title="Toggle Range-Weighted Volume Profile + POC/VAH/VAL">
          VP
        </button>
        <button type="button" className={showSessions ? 'active' : ''} onClick={onToggleSessions} title="Toggle Session Boundaries & Overlays">
          Sessions
        </button>
        <button type="button" className={showStructure ? 'active' : ''} onClick={onToggleStructure} title="Toggle Causal Market Structure (BOS / CHoCH / FVG)">
          SMC
        </button>
        <button type="button" className={showFootprint ? 'active' : ''} onClick={onToggleFootprint} title="Toggle Trade-Derived Footprint Overlay (Real aggTrades)">
          FP
        </button>
        {onToggleEconomicEvents && (
          <button type="button"
            className={showEconomicEvents ? 'active' : ''}
            onClick={onToggleEconomicEvents}
            title="Toggle On-Chart Macroeconomic Release Flags & Pins"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <CalendarDays size={11} /> Events
          </button>
        )}
        {magnetMode !== 'off' && (
          <span className="na-badge" style={{ fontSize: 11, color: '#2EC4B6', borderColor: 'rgba(46,196,182,0.4)' }}>
            MAG:{magnetMode.toUpperCase()}
          </span>
        )}
      </div>

      <div className="tb-group">
        <span className="muted" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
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
          <button type="button"
            key={k}
            className={`sync-pill ${sync[k] ? 'on' : ''}`}
            onClick={() => onToggleSync(k)}
          >
            {lbl}
          </button>
        ))}
        {onOpenChartConfig && (
          <button type="button"
            className={chartConfigOpen ? 'active' : ''}
            onClick={onOpenChartConfig}
            aria-label="Chart Settings Centre"
            title="Chart Settings Centre (Style, Scales, Sessions, Indicators, Drawings, Layout & Performance)"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <Settings size={12} /> Chart
          </button>
        )}
        {onToggleMaximize && (
          <button type="button"
            onClick={onToggleMaximize}
            title={isMaximized ? 'Restore Grid Layout (Alt+Enter)' : 'Maximize Active Chart (Alt+Enter)'}
            style={{ display: 'inline-flex', alignItems: 'center' }}
          >
            {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        )}
        <div className="divider-v" />
        <UtcClock />
      </div>
    </div>
  );
};
