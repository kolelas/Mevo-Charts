// src/engine/journal/calculations.ts
// MEVO CHARTS — Batch 9: Exact Partial-Fill Math, Honest Analytics & Reproducible Research Reports

import type {
  AnalyticsBucket,
  DailyCalendarCell,
  EquityPoint,
  JournalAnalyticsReport,
  JournalTradeRecord,
  ResearchComparisonGroup,
  ResearchComparisonReport,
  TradeClassification,
  TradeFillLeg,
  TradeLifecycleStatus,
  TradeOutcome,
  TradeRevisionEntry,
} from './types';

export const CLASSIFICATION_LABELS: Record<TradeClassification, string> = {
  actual_imported: 'Actual Imported',
  manual_historical: 'Manual Historical',
  hypothetical_replay: 'Hypothetical Replay',
  research_observation: 'Research Observation',
};

/**
 * Computes exact planned Risk:Reward ratio from entry, stop-loss, and take-profit.
 */
export function computePlannedRR(
  direction: 'long' | 'short',
  entryPrice: number,
  stopLoss?: number,
  takeProfit?: number
): number | undefined {
  if (
    !Number.isFinite(entryPrice) ||
    stopLoss == null ||
    takeProfit == null ||
    !Number.isFinite(stopLoss) ||
    !Number.isFinite(takeProfit)
  ) {
    return undefined;
  }
  const risk = direction === 'long' ? entryPrice - stopLoss : stopLoss - entryPrice;
  const reward = direction === 'long' ? takeProfit - entryPrice : entryPrice - takeProfit;
  if (risk <= 0 || reward <= 0) return undefined;
  return reward / risk;
}

/**
 * Recomputes remaining size, weighted average entry/exit, gross PnL, realized PnL,
 * outcome, status, holding time, and R-multiple accurately from fills or scalar fields.
 */
export function recalculateTradeMetrics(
  trade: JournalTradeRecord,
  markPrice?: number | null
): JournalTradeRecord {
  const dirMult = trade.direction === 'long' ? 1 : -1;
  let totalEntryQty = 0;
  let totalEntryNotional = 0;
  let totalExitQty = 0;
  let totalExitNotional = 0;
  let totalFees = 0;
  let totalFunding = 0;
  let firstEntryTs = trade.entryTimestampMs;
  let lastExitTs = trade.exitTimestampMs;

  if (Array.isArray(trade.fills) && trade.fills.length > 0) {
    for (const f of trade.fills) {
      const qty = Math.max(0, Number(f.quantity) || 0);
      const px = Math.max(0, Number(f.price) || 0);
      totalFees += Number(f.fee) || 0;
      totalFunding += Number(f.funding) || 0;
      if (f.side === 'entry') {
        totalEntryQty += qty;
        totalEntryNotional += qty * px;
        if (!firstEntryTs || f.timestampMs < firstEntryTs) firstEntryTs = f.timestampMs;
      } else {
        totalExitQty += qty;
        totalExitNotional += qty * px;
        if (!lastExitTs || f.timestampMs > lastExitTs) lastExitTs = f.timestampMs;
      }
    }
  } else {
    totalEntryQty = Math.max(0, Number(trade.positionSize) || 0);
    totalEntryNotional = totalEntryQty * (Number(trade.entryPrice) || 0);
    totalFees = Number(trade.fees) || 0;
    totalFunding = Number(trade.fundingCost) || 0;
    if (trade.status === 'closed' && trade.exitPrice != null && Number.isFinite(trade.exitPrice)) {
      totalExitQty = totalEntryQty;
      totalExitNotional = totalExitQty * trade.exitPrice;
    } else if (trade.status === 'partially_closed' && trade.exitPrice != null && Number.isFinite(trade.exitPrice)) {
      const rem = Math.max(0, Math.min(totalEntryQty, Number(trade.remainingSize) || 0));
      totalExitQty = Math.max(0, totalEntryQty - rem);
      totalExitNotional = totalExitQty * trade.exitPrice;
    }
  }

  const avgEntry = totalEntryQty > 0 ? totalEntryNotional / totalEntryQty : Number(trade.entryPrice) || 0;
  const avgExit = totalExitQty > 0 ? totalExitNotional / totalExitQty : trade.exitPrice;
  const remainingSize = Math.max(0, totalEntryQty - totalExitQty);
  const closedExitQty = totalEntryQty > 0 ? Math.min(totalEntryQty, totalExitQty) : totalExitQty;

  const grossPnl =
    closedExitQty > 0 && avgExit != null
      ? (avgExit - avgEntry) * dirMult * closedExitQty
      : 0;
  const realizedPnl = closedExitQty > 0 ? grossPnl - totalFees - totalFunding : 0;

  let unrealizedPnl: number | undefined;
  if (remainingSize > 0 && markPrice != null && Number.isFinite(markPrice) && markPrice > 0) {
    unrealizedPnl = (markPrice - avgEntry) * dirMult * remainingSize;
  }

  let status: TradeLifecycleStatus = trade.status;
  if (trade.classification === 'research_observation') {
    status = trade.status === 'cancelled' ? 'cancelled' : 'closed';
  } else if (trade.status !== 'cancelled' && trade.status !== 'planned') {
    if (totalEntryQty > 0 && remainingSize <= 1e-9 && totalExitQty > 0) {
      status = 'closed';
    } else if (totalExitQty > 0 && remainingSize > 1e-9) {
      status = 'partially_closed';
    } else {
      status = 'open';
    }
  }

  const plannedRR = computePlannedRR(trade.direction, avgEntry, trade.stopLoss, trade.takeProfit);
  let realizedRMultiple: number | undefined;
  if (
    totalExitQty > 0 &&
    trade.stopLoss != null &&
    Number.isFinite(trade.stopLoss) &&
    totalEntryQty > 0
  ) {
    const unitRisk = Math.abs(avgEntry - trade.stopLoss);
    const totalRisk = unitRisk * (status === 'closed' ? totalEntryQty : totalExitQty);
    if (totalRisk > 1e-9) {
      realizedRMultiple = realizedPnl / totalRisk;
    }
  }

  const holdingTimeMs =
    lastExitTs && firstEntryTs && lastExitTs >= firstEntryTs
      ? lastExitTs - firstEntryTs
      : undefined;

  let outcome: TradeOutcome = 'open';
  if (status === 'cancelled') {
    outcome = 'cancelled';
  } else if (status === 'closed' || (status === 'partially_closed' && totalExitQty > 0)) {
    const eps = Math.max(0.01, Math.abs(avgEntry * totalExitQty) * 0.0001);
    if (realizedPnl > eps) outcome = 'win';
    else if (realizedPnl < -eps) outcome = 'loss';
    else outcome = 'break_even';
  }

  return {
    ...trade,
    entryTimestampMs: firstEntryTs,
    entryPrice: avgEntry,
    exitTimestampMs: lastExitTs,
    exitPrice: avgExit,
    positionSize: totalEntryQty,
    remainingSize,
    fees: totalFees,
    fundingCost: totalFunding,
    grossPnl,
    realizedPnl,
    unrealizedPnl,
    plannedRR,
    realizedRMultiple,
    holdingTimeMs,
    status,
    outcome,
  };
}

/**
 * Records an immutable revision snapshot before applying an edit so original history is preserved.
 */
export function appendTradeRevision(
  previous: JournalTradeRecord,
  summary: string
): TradeRevisionEntry[] {
  const entry: TradeRevisionEntry = {
    timestamp: new Date().toISOString(),
    summary,
    previous: {
      status: previous.status,
      entryPrice: previous.entryPrice,
      exitPrice: previous.exitPrice,
      positionSize: previous.positionSize,
      remainingSize: previous.remainingSize,
      realizedPnl: previous.realizedPnl,
      stopLoss: previous.stopLoss,
      takeProfit: previous.takeProfit,
    },
  };
  return [entry, ...(previous.revisionHistory || [])].slice(0, 40);
}

/**
 * Builds a TradeFillLeg safely.
 */
export function createFillLeg(params: Omit<TradeFillLeg, 'id'>): TradeFillLeg {
  return {
    ...params,
    id: `fill_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
  };
}

function buildBucketMap(trades: JournalTradeRecord[], keyFn: (t: JournalTradeRecord) => string): AnalyticsBucket[] {
  const map = new Map<string, JournalTradeRecord[]>();
  for (const t of trades) {
    const key = keyFn(t) || 'Unspecified';
    const arr = map.get(key) || [];
    arr.push(t);
    map.set(key, arr);
  }
  const buckets: AnalyticsBucket[] = [];
  map.forEach((items, key) => {
    const wins = items.filter((t) => t.outcome === 'win').length;
    const losses = items.filter((t) => t.outcome === 'loss').length;
    const breakEven = items.filter((t) => t.outcome === 'break_even').length;
    const grossProfit = items.reduce((s, t) => s + (t.realizedPnl > 0 ? t.realizedPnl : 0), 0);
    const grossLoss = items.reduce((s, t) => s + (t.realizedPnl < 0 ? Math.abs(t.realizedPnl) : 0), 0);
    const netPnl = items.reduce((s, t) => s + t.realizedPnl, 0);
    const rItems = items.filter((t) => t.realizedRMultiple != null && Number.isFinite(t.realizedRMultiple));
    const avgR = rItems.length ? rItems.reduce((s, t) => s + (t.realizedRMultiple || 0), 0) / rItems.length : null;
    buckets.push({
      key,
      trades: items.length,
      wins,
      losses,
      breakEven,
      winRatePct: items.length > 0 ? (wins / items.length) * 100 : null,
      netPnl,
      grossProfit,
      grossLoss,
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
      avgR,
    });
  });
  buckets.sort((a, b) => b.netPnl - a.netPnl);
  return buckets;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Computes institutional journal analytics exclusively from genuine records.
 * Guards against misleading metrics when sample size is small and flags mixed classifications.
 */
export function computeJournalAnalytics(trades: JournalTradeRecord[]): JournalAnalyticsReport {
  const classificationsSet = new Set<TradeClassification>();
  trades.forEach((t) => { classificationsSet.add(t.classification); });
  const classificationsIncluded = Array.from(classificationsSet);
  const isMixedActualAndHypothetical =
    classificationsSet.has('actual_imported') && classificationsSet.has('hypothetical_replay');

  const observations = trades.filter((t) => t.classification === 'research_observation');
  const executable = trades.filter((t) => t.classification !== 'research_observation');

  const closed = executable
    .filter((t) => t.status === 'closed' || (t.status === 'partially_closed' && t.realizedPnl !== 0))
    .slice()
    .sort((a, b) => (a.exitTimestampMs || a.entryTimestampMs) - (b.exitTimestampMs || b.entryTimestampMs));
  const open = executable.filter((t) => t.status === 'open' || t.status === 'partially_closed');
  const planned = executable.filter((t) => t.status === 'planned');
  const cancelled = executable.filter((t) => t.status === 'cancelled');

  const winning = closed.filter((t) => t.outcome === 'win');
  const losing = closed.filter((t) => t.outcome === 'loss');
  const breakEven = closed.filter((t) => t.outcome === 'break_even');

  const grossProfit = winning.reduce((s, t) => s + t.realizedPnl, 0);
  const grossLoss = losing.reduce((s, t) => s + Math.abs(t.realizedPnl), 0);
  const netRealizedPnl = closed.reduce((s, t) => s + t.realizedPnl, 0);
  const totalUnrealizedPnl = open.reduce((s, t) => s + (t.unrealizedPnl || 0), 0);
  const totalFees = executable.reduce((s, t) => s + (t.fees || 0), 0);
  const totalFunding = executable.reduce((s, t) => s + (t.fundingCost || 0), 0);

  const avgWin = winning.length ? grossProfit / winning.length : null;
  const avgLoss = losing.length ? grossLoss / losing.length : null;
  const winRatePct = closed.length ? (winning.length / closed.length) * 100 : null;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : null;

  const winProb = closed.length ? winning.length / closed.length : 0;
  const lossProb = closed.length ? losing.length / closed.length : 0;
  const expectancy =
    closed.length >= 2 && winRatePct != null
      ? winProb * (avgWin || 0) - lossProb * (avgLoss || 0)
      : null;

  const plannedRRs = executable
    .map((t) => t.plannedRR)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgPlannedRR = plannedRRs.length
    ? plannedRRs.reduce((s, v) => s + v, 0) / plannedRRs.length
    : null;

  const realizedRs = closed
    .map((t) => t.realizedRMultiple)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgRealizedR = realizedRs.length
    ? realizedRs.reduce((s, v) => s + v, 0) / realizedRs.length
    : null;

  const holdingTimes = closed
    .map((t) => t.holdingTimeMs)
    .filter((v): v is number => v != null && Number.isFinite(v) && v >= 0);
  const avgHoldingTimeMs = holdingTimes.length
    ? holdingTimes.reduce((s, v) => s + v, 0) / holdingTimes.length
    : null;

  // Equity curve, drawdown, and streaks
  const equityCurve: EquityPoint[] = [];
  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let curW = 0;
  let maxW = 0;
  let curL = 0;
  let maxL = 0;

  closed.forEach((t, idx) => {
    cumulative += t.realizedPnl;
    if (cumulative > peak) peak = cumulative;
    const dd = peak - cumulative;
    if (dd > maxDrawdown) maxDrawdown = dd;
    const ddPct = peak > 0 ? (dd / peak) * 100 : null;

    equityCurve.push({
      index: idx + 1,
      timestampMs: t.exitTimestampMs || t.entryTimestampMs,
      tradeId: t.id,
      symbol: t.symbol,
      pnl: t.realizedPnl,
      cumulativePnl: cumulative,
      drawdown: -dd,
      drawdownPct: ddPct,
    });

    if (t.outcome === 'win') {
      curW++;
      curL = 0;
      if (curW > maxW) maxW = curW;
    } else if (t.outcome === 'loss') {
      curL++;
      curW = 0;
      if (curL > maxL) maxL = curL;
    } else {
      curW = 0;
      curL = 0;
    }
  });

  // Daily calendar heatmap
  const dailyMap = new Map<string, DailyCalendarCell>();
  for (const t of closed) {
    const key = new Date(t.exitTimestampMs || t.entryTimestampMs).toISOString().slice(0, 10);
    const cell = dailyMap.get(key) || { dateKey: key, trades: 0, wins: 0, losses: 0, netPnl: 0 };
    cell.trades++;
    if (t.outcome === 'win') cell.wins++;
    else if (t.outcome === 'loss') cell.losses++;
    cell.netPnl += t.realizedPnl;
    dailyMap.set(key, cell);
  }
  const dailyCalendar = Array.from(dailyMap.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  // PnL Distribution histogram (8 buckets)
  const pnlDistribution: Array<{ label: string; count: number; isPositive: boolean }> = [];
  if (closed.length >= 2) {
    const vals = closed.map((t) => t.realizedPnl);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const bins = 8;
    const width = span / bins;
    for (let i = 0; i < bins; i++) {
      const lo = minV + i * width;
      const hi = lo + width;
      const cnt = vals.filter((v) => (i === bins - 1 ? v >= lo && v <= hi : v >= lo && v < hi)).length;
      pnlDistribution.push({
        label: `${lo >= 0 ? '' : '-'}$${Math.abs(lo).toFixed(0)}`,
        count: cnt,
        isPositive: lo + width / 2 >= 0,
      });
    }
  }

  let insufficientDataWarning: string | null = null;
  if (closed.length === 0) {
    insufficientDataWarning = 'No closed trades in current filter — record or import closed trades to compute realized metrics.';
  } else if (closed.length < 5) {
    insufficientDataWarning = `Only ${closed.length} closed trade(s) in scope. Statistical metrics (win rate, profit factor, expectancy, drawdown) require larger samples for reliability.`;
  }

  return {
    sampleSize: trades.length,
    closedCount: closed.length,
    openCount: open.length,
    plannedCount: planned.length,
    cancelledCount: cancelled.length,
    observationCount: observations.length,
    classificationsIncluded,
    isMixedActualAndHypothetical,
    insufficientDataWarning,

    winningTrades: winning.length,
    losingTrades: losing.length,
    breakEvenTrades: breakEven.length,
    winRatePct,
    grossProfit,
    grossLoss,
    netRealizedPnl,
    totalUnrealizedPnl,
    totalFees,
    totalFunding,

    avgWin,
    avgLoss,
    avgPlannedRR,
    avgRealizedR,
    profitFactor,
    expectancy,
    maxDrawdown: closed.length >= 2 ? maxDrawdown : null,
    avgHoldingTimeMs,
    maxConsecutiveWins: maxW,
    maxConsecutiveLosses: maxL,

    equityCurve,
    monthlyPerformance: buildBucketMap(closed, (t) =>
      new Date(t.exitTimestampMs || t.entryTimestampMs).toISOString().slice(0, 7)
    ).sort((a, b) => a.key.localeCompare(b.key)),
    dailyCalendar,
    pnlDistribution,

    bySymbol: buildBucketMap(closed, (t) => t.symbol),
    byTimeframe: buildBucketMap(closed, (t) => t.timeframe),
    byStrategy: buildBucketMap(closed, (t) => t.strategyName || 'Untagged'),
    byRegime: buildBucketMap(closed, (t) => t.marketRegime || 'Unspecified'),
    byWeekday: buildBucketMap(closed, (t) => WEEKDAYS[new Date(t.entryTimestampMs).getUTCDay()]),
    byHourUtc: buildBucketMap(closed, (t) => `${String(new Date(t.entryTimestampMs).getUTCHours()).padStart(2, '0')}:00`),
    bySetup: buildBucketMap(closed, (t) => t.setupCategory || 'Unspecified'),
  };
}

/**
 * Generates a reproducible research comparison report across strategies, timeframes,
 * regimes, periods, replay sessions, or actual vs hypothetical trades.
 */
export function buildResearchComparisonReport(
  dimension: ResearchComparisonReport['dimension'],
  trades: JournalTradeRecord[],
  replaySessionNameMap?: Map<string, string>
): ResearchComparisonReport {
  const map = new Map<string, JournalTradeRecord[]>();

  for (const t of trades) {
    let key = 'Unspecified';
    if (dimension === 'replay_sessions') {
      key = t.replaySessionId
        ? replaySessionNameMap?.get(t.replaySessionId) || t.replaySessionId
        : 'Unlinked (Not Replay)';
    } else if (dimension === 'strategies') {
      key = t.strategyName || 'Untagged Strategy';
    } else if (dimension === 'timeframes') {
      key = t.timeframe || 'Unknown TF';
    } else if (dimension === 'regimes') {
      key = t.marketRegime || 'Unspecified Regime';
    } else if (dimension === 'periods') {
      key = new Date(t.entryTimestampMs).toISOString().slice(0, 7);
    } else if (dimension === 'actual_vs_hypothetical') {
      key = CLASSIFICATION_LABELS[t.classification];
    }
    const arr = map.get(key) || [];
    arr.push(t);
    map.set(key, arr);
  }

  const groups: ResearchComparisonGroup[] = [];
  map.forEach((items, label) => {
    const analytics = computeJournalAnalytics(items);
    const hasHyp = items.some((i) => i.classification === 'hypothetical_replay');
    const hasAct = items.some((i) => i.classification === 'actual_imported');
    groups.push({
      label,
      subtitle: `${analytics.closedCount} closed · ${analytics.openCount} open · ${items.length} total`,
      classificationNote:
        hasHyp && hasAct
          ? 'MIXED (Actual + Hypothetical)'
          : hasHyp
            ? 'Hypothetical Replay Only'
            : hasAct
              ? 'Actual Imported Only'
              : 'Manual / Observation',
      analytics,
      tradeIds: items.map((i) => i.id),
    });
  });

  groups.sort((a, b) => b.analytics.netRealizedPnl - a.analytics.netRealizedPnl);

  const containsHypothetical = trades.some((t) => t.classification === 'hypothetical_replay');
  const limitations: string[] = [
    'Metrics are computed strictly from locally stored MEVO Journal records with no fabricated entries.',
    'Past or hypothetical replay outcomes do not guarantee live execution performance due to slippage, latency, and liquidity impact.',
  ];
  if (containsHypothetical) {
    limitations.push('Report contains HYPOTHETICAL REPLAY trades — do not interpret as live executed performance.');
  }
  if (groups.some((g) => g.analytics.closedCount < 10)) {
    limitations.push('One or more comparison groups contain fewer than 10 closed trades (high statistical variance).');
  }

  return {
    id: `rcr_${Date.now().toString(36)}`,
    generatedAtIso: new Date().toISOString(),
    title: `MEVO Research Comparison — ${dimension.replace(/_/g, ' ').toUpperCase()}`,
    dimension,
    groups,
    limitations,
    containsHypothetical,
  };
}

export function formatResearchReportMarkdown(report: ResearchComparisonReport): string {
  const lines: string[] = [
    `# ${report.title}`,
    `Generated: ${report.generatedAtIso}`,
    `Contains Hypothetical Replay Data: ${report.containsHypothetical ? 'YES (NOT LIVE EXECUTION)' : 'No'}`,
    '',
    '## Comparison Summary',
    '| Group | Scope | Closed | Win Rate | Net PnL | Profit Factor | Avg R | Max DD |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const g of report.groups) {
    const a = g.analytics;
    lines.push(
      `| ${g.label} | ${g.classificationNote} | ${a.closedCount} | ${a.winRatePct != null ? `${a.winRatePct.toFixed(1)}%` : 'N/A'} | $${a.netRealizedPnl.toFixed(2)} | ${a.profitFactor != null ? a.profitFactor.toFixed(2) : 'N/A'} | ${a.avgRealizedR != null ? `${a.avgRealizedR.toFixed(2)}R` : 'N/A'} | ${a.maxDrawdown != null ? `$${a.maxDrawdown.toFixed(2)}` : 'N/A'} |`
    );
  }

  lines.push('', '## Limitations & Data-Quality Warnings');
  for (const lim of report.limitations) {
    lines.push(`- ${lim}`);
  }
  return lines.join('\n');
}

export function formatDurationCompact(ms?: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const totalMin = Math.floor(ms / 60000);
  if (totalMin < 60) return `${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (hrs < 48) return `${hrs}h ${remMin}m`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return `${days}d ${remHrs}h`;
}
