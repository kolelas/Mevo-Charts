// src/components/fundamentals/FundamentalModal.tsx
// MEVO CHARTS — Multi-Asset Fundamental Intelligence Modal & Valuation Terminal

import React, { useState, useEffect } from 'react';
import {
  fundamentalDataProvider,
  FundamentalRecord,
  evaluateSupplyOverhang,
  evaluateEquityValuation,
  saveFundamentalNote,
  loadFundamentalNotes,
  describeFundingDisplayState,
  isSnapshotDatePast
} from '../../engine/fundamentals';
import {
  X,
  Database,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Globe,
  Coins,
  RefreshCw
} from 'lucide-react';

interface FundamentalModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeSymbol: string;
  onSelectSymbol?: (symbol: string) => void;
  headerDockActions?: React.ReactNode;
}

export const FundamentalModal: React.FC<FundamentalModalProps> = ({
  isOpen,
  onClose,
  activeSymbol,
  onSelectSymbol,
  headerDockActions,
}) => {
  const [currentSymbol, setCurrentSymbol] = useState<string>(activeSymbol || 'BTCUSDT');
  const [record, setRecord] = useState<FundamentalRecord | undefined>(() => {
    const data = fundamentalDataProvider.getRecord(activeSymbol || 'BTCUSDT');
    return data ? { ...data, crypto: data.crypto ? { ...data.crypto } : undefined } : undefined;
  });
  const [fundingStatus, setFundingStatus] = useState(() => fundamentalDataProvider.getLiveFundingStatus());
  const [isRefreshingFunding, setIsRefreshingFunding] = useState<boolean>(false);
  const [userNote, setUserNote] = useState<string>('');
  const [noteSaved, setNoteSaved] = useState<boolean>(false);

  useEffect(() => {
    setCurrentSymbol(activeSymbol || 'BTCUSDT');
  }, [activeSymbol]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const syncRecord = () => {
      if (cancelled) return;
      const data = fundamentalDataProvider.getRecord(currentSymbol);
      setRecord(data ? { ...data, crypto: data.crypto ? { ...data.crypto } : undefined } : undefined);
      setFundingStatus(fundamentalDataProvider.getLiveFundingStatus());
    };
    syncRecord();
    const notes = loadFundamentalNotes();
    setUserNote(notes[currentSymbol.toUpperCase()] || '');
    setNoteSaved(false);
    void fundamentalDataProvider.fetchLiveFundingRates().then(syncRecord);
    return () => {
      cancelled = true;
    };
  }, [currentSymbol, isOpen]);

  const handleRefreshFunding = async () => {
    setIsRefreshingFunding(true);
    try {
      await fundamentalDataProvider.fetchLiveFundingRates();
      const data = fundamentalDataProvider.getRecord(currentSymbol);
      setRecord(data ? { ...data, crypto: data.crypto ? { ...data.crypto } : undefined } : undefined);
      setFundingStatus(fundamentalDataProvider.getLiveFundingStatus());
    } finally {
      setIsRefreshingFunding(false);
    }
  };

  if (!isOpen) return null;

  const fxPair = fundamentalDataProvider.getFxPairContext(currentSymbol);
  const fundingDisplay = record?.crypto ? describeFundingDisplayState(record, fundingStatus) : null;

  const handleSaveNote = () => {
    saveFundamentalNote(currentSymbol, userNote);
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 2000);
  };

  const QUICK_SYMBOLS = [
    { label: 'BTC', sym: 'BTCUSDT' },
    { label: 'ETH', sym: 'ETHUSDT' },
    { label: 'SOL', sym: 'SOLUSDT' },
    { label: 'USD (Fed)', sym: 'USD' },
    { label: 'EUR (ECB)', sym: 'EUR' },
    { label: 'ZAR (SARB)', sym: 'ZAR' },
    { label: 'S&P 500', sym: 'SPX500' },
    { label: 'Crude Oil', sym: 'USOIL' },
    { label: 'Gold', sym: 'XAUUSD' }
  ];

  const provenanceLabel = !record
    ? ''
    : record.provenance === 'live_verified'
      ? 'Live Feed'
      : record.provenance === 'verified_macro'
        ? 'Verified Macro DB'
        : record.provenance === 'baseline_snapshot'
          ? `Baseline Snapshot${record.observationDate ? ` (${record.observationDate})` : ''}`
          : record.provenance === 'synthetic'
            ? 'Synthetic Demo'
            : 'Sample';

  return (
    <div className="mevo-module-overlay fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#04060C]/58 backdrop-blur-md animate-in fade-in duration-150">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: isolates dialog content clicks from backdrop dismissal */}
      <div
        role="presentation"
        className="bg-[#0B0D18]/82 backdrop-blur-2xl border-0 rounded-xl max-w-3xl w-full shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_28px_84px_rgba(0,0,0,0.82)] flex flex-col max-h-[90vh] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="p-4 border-b border-white/[0.1] flex items-center justify-between bg-white/[0.035]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/15 text-indigo-300">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[18px] font-semibold text-white tracking-tight">
                  Fundamental Intelligence &amp; Macro Terminal
                </h2>
                <span className="px-2 py-0.5 text-[11px] font-mono uppercase rounded bg-white/[0.07] text-white/75">
                  {record ? record.assetClass.toUpperCase() : 'MULTI-ASSET'}
                </span>
                {record && (
                  <span
                    className={`px-2 py-0.5 text-[11px] font-mono rounded ${
                      record.provenance === 'synthetic'
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-white/[0.07] text-white/75'
                    }`}
                  >
                    {provenanceLabel}
                  </span>
                )}
                {record?.crypto && fundingDisplay && (
                  <span
                    className={`px-2 py-0.5 text-[11px] font-mono rounded ${
                      fundingDisplay.state === 'live_verified'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : fundingDisplay.state === 'cached_fresh'
                        ? 'bg-sky-500/15 text-sky-300'
                        : fundingDisplay.state === 'stale_live'
                        ? 'bg-amber-500/15 text-amber-300'
                        : fundingDisplay.state === 'unavailable' || fundingDisplay.showWarning
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-white/[0.06] text-white/60'
                    }`}
                  >
                    {fundingDisplay.badgeText}
                  </span>
                )}
              </div>
              <p className="text-[12.5px] text-white/55 mt-0.5">
                Institutional balance sheet, supply dynamics, monetary rates, and valuation metrics
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerDockActions}
            <button type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Quick Symbol Selector Bar */}
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-white/[0.08] bg-[#080A14]/55 overflow-x-auto custom-scrollbar">
          <span className="text-[11.5px] font-semibold text-white/45 mr-1 shrink-0">Instrument:</span>
          {QUICK_SYMBOLS.map(item => (
            <button type="button"
              key={item.sym}
              onClick={() => {
                setCurrentSymbol(item.sym);
                onSelectSymbol?.(item.sym);
              }}
              className={`px-2.5 py-1 text-[12px] font-mono font-medium rounded shrink-0 transition-all ${
                currentSymbol.toUpperCase() === item.sym.toUpperCase()
                  ? 'bg-indigo-600/80 text-white shadow-sm'
                  : 'bg-white/[0.05] hover:bg-white/[0.1] text-white/70 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-5 text-[13.5px] custom-scrollbar flex-1">
          {fxPair && (
            <div className="p-3 rounded-lg bg-white/[0.035] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[12.5px] text-white/75 flex items-center justify-between gap-3 flex-wrap">
              <span>{fxPair.note}</span>
              {fxPair.rateDifferentialBps != null && (
                <span className="font-mono tabular-nums text-amber-300">
                  Policy Spread ({fxPair.baseCurrency}-{fxPair.quoteCurrency}): {fxPair.rateDifferentialBps >= 0 ? '+' : ''}
                  {fxPair.rateDifferentialBps} bps
                </span>
              )}
            </div>
          )}

          {!record ? (
            <div className="flex flex-col items-center justify-center py-12 text-white/40 space-y-2">
              <Database className="w-10 h-10 opacity-30" />
              <div className="text-[14px] font-medium">No fundamental profile found for {currentSymbol}</div>
              <div className="text-[12px] text-white/40">
                Select one of the benchmark instruments above (BTC, ETH, SOL, USD, EUR, ZAR, SPX500, USOIL, XAUUSD).
              </div>
            </div>
          ) : (
            <>
              {/* Crypto Fundamentals View */}
              {record.crypto && (
                <div className="space-y-4">
                  {/* Top Stats Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Market Cap (Snapshot)</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        ${(record.crypto.marketCapUsd / 1e9).toFixed(1)}B
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">{record.observationDate || 'Snapshot'}</div>
                    </div>

                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Fully Diluted (FDV)</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-cyan-400 mt-1">
                        ${(record.crypto.fullyDilutedValuationUsd / 1e9).toFixed(1)}B
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Total potential cap</div>
                    </div>

                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">FDV / MCap Multiple</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        {record.crypto.fdvToMarketCapRatio.toFixed(2)}x
                      </div>
                      <div className="text-[11px] text-emerald-400 mt-0.5">
                        {evaluateSupplyOverhang(record.crypto).riskScore.toUpperCase()} RISK
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">
                        {fundingDisplay?.cardTitle || 'Baseline Funding (Annualized)'}
                      </div>
                      <div
                        className={`text-[18px] font-bold font-mono tabular-nums mt-1 ${
                          fundingDisplay?.state === 'live_verified'
                            ? 'text-emerald-400'
                            : fundingDisplay?.state === 'cached_fresh'
                              ? 'text-sky-300'
                              : fundingDisplay?.state === 'stale_live'
                                ? 'text-amber-300'
                                : fundingDisplay?.state === 'unavailable'
                                  ? 'text-rose-300'
                                  : 'text-white/85'
                        }`}
                      >
                        {record.crypto.fundingRateAnnualizedPct !== undefined
                          ? `${record.crypto.fundingRateAnnualizedPct.toFixed(2)}%`
                          : '—'}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">
                        {fundingDisplay?.subText}
                      </div>
                    </div>
                  </div>

                  {fundingDisplay?.showWarning && (
                    <div className="p-2.5 rounded-lg bg-amber-500/12 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)] text-xs flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-start gap-2 text-amber-200/95">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <span>
                          <strong>{fundingDisplay.warningPrefix}</strong>
                          {fundingDisplay.warningMessage}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRefreshFunding()}
                        disabled={isRefreshingFunding}
                        className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-[11px] font-medium flex items-center gap-1 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${isRefreshingFunding ? 'animate-spin' : ''}`} />
                        {isRefreshingFunding ? 'Refreshing...' : 'Retry Sync'}
                      </button>
                    </div>
                  )}

                  <div className="text-[12px] text-white/55 flex flex-wrap items-center justify-between gap-2 px-1">
                    <span>
                      Static protocol &amp; supply metrics reflect snapshot date{' '}
                      <strong className="text-white/80">{record.observationDate || '2024-12-20'}</strong>; only perpetual funding updates from the upstream feed.
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      {fundingDisplay?.syncNotice && (
                        <span
                          className={`font-mono tabular-nums ${
                            fundingDisplay.state === 'live_verified'
                              ? 'text-emerald-300/90'
                              : fundingDisplay.state === 'cached_fresh'
                                ? 'text-sky-300/90'
                                : fundingDisplay.state === 'stale_live'
                                  ? 'text-amber-300/90'
                                  : 'text-rose-300/90'
                          }`}
                        >
                          {fundingDisplay.syncNotice}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleRefreshFunding()}
                        disabled={isRefreshingFunding}
                        className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-white/75 hover:text-white text-[11px] flex items-center gap-1 disabled:opacity-50"
                        title="Refresh perpetual funding rates"
                      >
                        <RefreshCw className={`w-3 h-3 ${isRefreshingFunding ? 'animate-spin' : ''}`} />
                        Refresh Funding
                      </button>
                    </div>
                  </div>

                  {/* Supply & Protocol Mechanics */}
                  <div className="p-4 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] space-y-3">
                    <h3 className="text-[12px] font-semibold text-white/75 uppercase tracking-wider flex items-center gap-2">
                      <Coins className="w-4 h-4 text-amber-400" />
                      Supply Economics &amp; Network Issuance
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-[12.5px]">
                      <div>
                        <div className="text-white/45 text-[11.5px]">Circulating Supply:</div>
                        <div className="font-mono tabular-nums text-white font-medium mt-0.5">
                          {record.crypto.circulatingSupply.toLocaleString()}
                        </div>
                      </div>
                      <div>
                        <div className="text-white/45 text-[11.5px]">Max Total Supply:</div>
                        <div className="font-mono tabular-nums text-white font-medium mt-0.5">
                          {record.crypto.maxSupply ? record.crypto.maxSupply.toLocaleString() : 'Uncapped / Dynamic'}
                        </div>
                      </div>
                      <div>
                        <div className="text-white/45 text-[11.5px]">Consensus Engine:</div>
                        <div className="text-white font-medium mt-0.5">{record.crypto.consensusMechanism}</div>
                      </div>
                      {record.crypto.issuanceInflationRatePct !== undefined && (
                        <div>
                          <div className="text-white/45 text-[11.5px]">Annual Issuance / Inflation:</div>
                          <div className="font-mono tabular-nums text-white font-medium mt-0.5">
                            {record.crypto.issuanceInflationRatePct.toFixed(2)}%
                          </div>
                        </div>
                      )}
                      {record.crypto.stakingYieldPct !== undefined && (
                        <div>
                          <div className="text-white/45 text-[11.5px]">Staking APR Yield:</div>
                          <div className="font-mono tabular-nums text-emerald-400 font-medium mt-0.5">
                            {record.crypto.stakingYieldPct.toFixed(2)}%
                          </div>
                        </div>
                      )}
                      {record.crypto.nextMajorEvent && (
                        <div className="col-span-2">
                          <div className="text-white/45 text-[11.5px]">Upcoming Protocol Catalyst:</div>
                          <div className="text-blue-400 font-medium mt-0.5">{record.crypto.nextMajorEvent}</div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Supply Overhang Assessment */}
                  <div className="p-3.5 rounded-lg bg-blue-950/25 shadow-[inset_0_1px_0_rgba(96,165,250,0.16)] text-[12.5px] leading-relaxed">
                    <div className="font-semibold text-white mb-1">Institutional Float &amp; Dilution Assessment:</div>
                    <p className="text-white/75">{evaluateSupplyOverhang(record.crypto).explanation}</p>
                  </div>
                </div>
              )}

              {/* Forex / Macro View */}
              {record.forexMacro && (
                <div className="space-y-4">
                  {record.provenance === 'baseline_snapshot' && (
                    <div className="p-2.5 rounded-lg bg-amber-500/12 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)] text-xs flex items-start gap-2 text-amber-200/95">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong>Historical macro snapshot ({record.observationDate || 'unverified date'}):</strong>{' '}
                        No live macro provider credentials are configured. Policy rates, CPI, yields, and GDP below retain their original snapshot values and dates rather than current live readings.
                      </span>
                    </div>
                  )}

                  {/* Top Macro Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Central Bank Policy Rate</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        {record.forexMacro.policyRatePct.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">{record.forexMacro.centralBankName}</div>
                    </div>

                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Real Policy Rate</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-emerald-400 mt-1">
                        {record.forexMacro.realInterestRatePct > 0 ? '+' : ''}
                        {record.forexMacro.realInterestRatePct.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Policy minus CPI YoY</div>
                    </div>

                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">10Y Sovereign Yield</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-cyan-400 mt-1">
                        {record.forexMacro.sovereignYield10yPct.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Benchmark sovereign</div>
                    </div>

                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Yield Spread (10Y - 2Y)</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        {record.forexMacro.yieldSpread10y2yBps > 0 ? '+' : ''}
                        {record.forexMacro.yieldSpread10y2yBps} bps
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">
                        {record.forexMacro.yieldSpread10y2yBps >= 0 ? 'Normal / Steepening' : 'Inverted Curve'}
                      </div>
                    </div>
                  </div>

                  {/* Macro Fundamentals Table */}
                  <div className="p-4 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] space-y-3">
                    <h3 className="text-[12px] font-semibold text-white/75 uppercase tracking-wider flex items-center gap-2">
                      <Globe className="w-4 h-4 text-blue-400" />
                      Economic Activity &amp; Sovereign Solvency Indicators
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-[12.5px]">
                      <div>
                        <div className="text-white/45 text-[11.5px]">Headline CPI YoY:</div>
                        <div className="font-mono tabular-nums text-white font-medium mt-0.5">{record.forexMacro.cpiYoYPct.toFixed(2)}%</div>
                      </div>
                      <div>
                        <div className="text-white/45 text-[11.5px]">GDP Growth YoY:</div>
                        <div className="font-mono tabular-nums text-white font-medium mt-0.5">{record.forexMacro.gdpGrowthYoYPct.toFixed(2)}%</div>
                      </div>
                      <div>
                        <div className="text-white/45 text-[11.5px]">Unemployment Rate:</div>
                        <div className="font-mono tabular-nums text-white font-medium mt-0.5">{record.forexMacro.unemploymentRatePct.toFixed(2)}%</div>
                      </div>
                      {record.forexMacro.debtToGdpPct !== undefined && (
                        <div>
                          <div className="text-white/45 text-[11.5px]">Sovereign Debt-to-GDP:</div>
                          <div className="font-mono tabular-nums text-white font-medium mt-0.5">{record.forexMacro.debtToGdpPct.toFixed(1)}%</div>
                        </div>
                      )}
                      <div>
                        <div className="text-white/45 text-[11.5px]">Sovereign Credit Rating:</div>
                        <div className="text-white font-medium mt-0.5">{record.forexMacro.creditRating}</div>
                      </div>
                      {record.forexMacro.nextRateDecisionDate && (() => {
                        const isPast = isSnapshotDatePast(record.forexMacro.nextRateDecisionDate);
                        return (
                          <div>
                            <div className="text-white/45 text-[11.5px]">
                              {isPast ? 'Scheduled MPC (Past Snapshot):' : 'Next Central Bank MPC:'}
                            </div>
                            <div className={`font-medium mt-0.5 ${isPast ? 'text-amber-300/85' : 'text-blue-400'}`}>
                              {record.forexMacro.nextRateDecisionDate}
                              {isPast ? ' (past)' : ''}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}

              {/* Equities View */}
              {record.equity && (
                <div className="space-y-4">
                  {record.provenance === 'baseline_snapshot' && (
                    <div className="p-2.5 rounded-lg bg-amber-500/12 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)] text-[12px] flex items-start gap-2 text-amber-200/95">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong>Historical equity snapshot ({record.observationDate || 'unverified date'}):</strong>{' '}
                        Live equity fundamentals are not configured; valuation multiples reflect the archived baseline snapshot.
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">P/E Ratio (TTM)</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        {record.equity.peRatioTtm ? record.equity.peRatioTtm.toFixed(1) : '—'}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Trailing 12-Month</div>
                    </div>
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Forward P/E</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-cyan-400 mt-1">
                        {record.equity.forwardPe ? record.equity.forwardPe.toFixed(1) : '—'}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Consensus Next 12M</div>
                    </div>
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">PEG Ratio</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-emerald-400 mt-1">
                        {record.equity.pegRatio ? record.equity.pegRatio.toFixed(2) : '—'}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Price / Earnings-to-Growth</div>
                    </div>
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Dividend Yield</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        {record.equity.dividendYieldPct ? `${record.equity.dividendYieldPct.toFixed(2)}%` : '—'}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Annual Distribution</div>
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-blue-950/25 shadow-[inset_0_1px_0_rgba(96,165,250,0.16)] text-[12.5px] leading-relaxed">
                    <div className="font-semibold text-white mb-1">Valuation Multiple Analysis:</div>
                    <p className="text-white/75">{evaluateEquityValuation(record.equity).summary}</p>
                  </div>
                </div>
              )}

              {/* Commodities View */}
              {record.commodity && (
                <div className="space-y-4">
                  {record.provenance === 'baseline_snapshot' && (
                    <div className="p-2.5 rounded-lg bg-amber-500/12 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)] text-[12px] flex items-start gap-2 text-amber-200/95">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong>Historical commodity snapshot ({record.observationDate || 'unverified date'}):</strong>{' '}
                        Live futures/inventory feeds are not configured; figures reflect the archived baseline snapshot.
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Prompt Futures Price</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-white mt-1">
                        ${record.commodity.promptFuturesPrice.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">{record.commodity.promptContractCode}</div>
                    </div>
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Basis (Spot - Futures)</div>
                      <div className="text-[18px] font-bold font-mono tabular-nums text-cyan-400 mt-1">
                        {record.commodity.basis > 0 ? '+' : ''}${record.commodity.basis.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Physical Spread</div>
                    </div>
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Term Structure</div>
                      <div className="text-[16px] font-bold uppercase font-mono text-emerald-400 mt-1">
                        {record.commodity.termStructure}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Curve slope</div>
                    </div>
                    <div className="p-3 rounded-lg bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div className="text-[11px] text-white/45 uppercase font-semibold tracking-wider">Storage / Reserves</div>
                      <div className="text-[13px] font-bold font-mono tabular-nums text-white mt-1 truncate">
                        {record.commodity.storageInventoryLevel || '—'}
                      </div>
                      <div className="text-[11px] text-white/45 mt-0.5">Inventory report</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Desk Thesis / Analyst Notes */}
              <div className="space-y-2 pt-2 border-t border-white/5">
                <div className="flex items-center justify-between">
                  <label htmlFor="fundamental-analyst-notes" className="text-[12px] font-semibold text-white/60 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    Analyst Fundamental Thesis &amp; Notes ({currentSymbol})
                  </label>
                  {noteSaved && (
                    <span className="text-[11.5px] text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Saved to Local Storage
                    </span>
                  )}
                </div>
                <textarea
                  id="fundamental-analyst-notes"
                  rows={2}
                  value={userNote}
                  onChange={e => setUserNote(e.target.value)}
                  placeholder="Record fundamental thesis, valuation target, or structural catalyst notes..."
                  className="w-full bg-[#080B14]/75 border-0 rounded-lg p-3 text-[12.5px] leading-relaxed text-white placeholder-white/30 focus:outline-none shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:shadow-[inset_0_-1px_0_rgba(59,130,246,0.65)] resize-none"
                />
                <div className="flex justify-end">
                  <button type="button"
                    onClick={handleSaveNote}
                    className="px-3.5 py-1.5 bg-white/10 hover:bg-white/15 text-white/90 text-[12px] font-medium rounded transition-colors"
                  >
                    Save Notes
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-3 border-t border-white/10 bg-white/[0.02] flex items-center justify-between text-xs text-white/40">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Data Source: <span className="text-white/60">{record?.dataSource || 'MEVO Quantitative Core'}</span>
            </span>
            {record?.observationDate && (
              <span>
                Baseline Date: <span className="text-white/60 font-mono">{record.observationDate}</span>
              </span>
            )}
            {record?.crypto && fundingDisplay && (
              <span>
                {fundingDisplay.footerLabel}:{' '}
                <span
                  className={`font-mono ${
                    fundingDisplay.state === 'live_verified'
                      ? 'text-emerald-300/80'
                      : fundingDisplay.state === 'cached_fresh'
                        ? 'text-sky-300/85'
                        : fundingDisplay.state === 'stale_live'
                          ? 'text-amber-300/85'
                          : fundingDisplay.state === 'unavailable'
                            ? 'text-rose-300/85'
                            : 'text-white/50'
                  }`}
                >
                  {fundingDisplay.footerValue}
                </span>
              </span>
            )}
          </div>
          <button type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors font-medium"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
