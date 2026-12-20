import { TF_MS } from '../timeframes';
import type { Bar, DataIntegrityAudit, MarketSessionInfo, MarketType, Timeframe } from '../../types/mevo';

function getTimeZoneHourAndDst(timestampMs: number, timeZone: string): { hour: number; isDst: boolean } {
  try {
    const d = new Date(timestampMs);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hour12: false,
      timeZoneName: 'shortOffset',
    }).formatToParts(d);
    const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
    const tzStr = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    const hour = Number(hourStr) % 24;

    // Compare against Jan 1 winter offset for same zone to detect DST robustly
    const janParts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date(Date.UTC(d.getUTCFullYear(), 0, 15, 12, 0, 0)));
    const janOffset = janParts.find((p) => p.type === 'timeZoneName')?.value ?? tzStr;
    return { hour, isDst: tzStr !== janOffset };
  } catch {
    const d = new Date(timestampMs);
    return { hour: d.getUTCHours(), isDst: false };
  }
}

/**
 * DST-aware Market Session classifier (Tokyo, London, New York, LDN/NY Overlap).
 * Uses IANA timezone rules (`Asia/Tokyo`, `Europe/London`, `America/New_York`) rather than static UTC offsets.
 */
export function identifyMarketSession(timestampMs: number): MarketSessionInfo {
  const ny = getTimeZoneHourAndDst(timestampMs, 'America/New_York');
  const ldn = getTimeZoneHourAndDst(timestampMs, 'Europe/London');
  const tky = getTimeZoneHourAndDst(timestampMs, 'Asia/Tokyo');

  const activeSessions: MarketSessionInfo['activeSessions'] = [];
  if (tky.hour >= 9 && tky.hour < 18) activeSessions.push('ASIA_TOKYO');
  if (ldn.hour >= 8 && ldn.hour < 17) activeSessions.push('LONDON');
  if (ny.hour >= 8 && ny.hour < 17) activeSessions.push('NEW_YORK');
  if (ldn.hour >= 8 && ldn.hour < 17 && ny.hour >= 8 && ny.hour < 17) {
    activeSessions.push('LDN_NY_OVERLAP');
  }
  if (!activeSessions.length) activeSessions.push('OFF_HOURS');

  const primarySession: MarketSessionInfo['primarySession'] = activeSessions.includes('LDN_NY_OVERLAP')
    ? 'LDN_NY_OVERLAP'
    : activeSessions[0];

  return {
    timestampMs,
    utcIso: new Date(timestampMs).toISOString(),
    activeSessions,
    primarySession,
    newYorkLocalHour: ny.hour,
    londonLocalHour: ldn.hour,
    tokyoLocalHour: tky.hour,
    isNewYorkDst: ny.isDst,
    isLondonDst: ldn.isDst,
  };
}

/**
 * Audits OHLCV series integrity: missing intervals, duplicate timestamps, freshness lag,
 * and Databento/MQL5-aligned volume classification.
 */
export function auditMarketDataIntegrity(
  bars: Bar[],
  tf: Timeframe,
  marketType: MarketType,
  nowMs: number = Date.now()
): DataIntegrityAudit {
  const expectedStepMs = TF_MS[tf] || 3_600_000;
  const volumeClass: DataIntegrityAudit['volumeClass'] = !bars.length
    ? 'UNAVAILABLE'
    : marketType === 'coinm'
      ? 'ACTUAL_EXCHANGE_CONTRACT'
      : marketType === 'spot' || marketType === 'usdm'
        ? 'ACTUAL_EXCHANGE_BASE'
        : marketType === 'csv'
          ? 'IMPORTED_FILE'
          : 'SYNTHETIC_DEMO';

  if (!bars.length) {
    return {
      barCount: 0,
      volumeClass,
      expectedStepMs,
      gapIntervals: [],
      totalMissingBars: 0,
      duplicateTimestamps: 0,
      freshnessLagMs: null,
      latestSession: null,
    };
  }

  const gapIntervals: DataIntegrityAudit['gapIntervals'] = [];
  let totalMissingBars = 0;
  let duplicateTimestamps = 0;

  for (let i = 1; i < bars.length; i++) {
    const diff = bars[i].t - bars[i - 1].t;
    if (diff === 0) {
      duplicateTimestamps++;
    } else if (tf !== '1mo' && diff > expectedStepMs * 1.5) {
      const missingCount = Math.max(1, Math.round(diff / expectedStepMs) - 1);
      totalMissingBars += missingCount;
      gapIntervals.push({
        afterIndex: i - 1,
        fromTs: bars[i - 1].t,
        toTs: bars[i].t,
        missingCount,
      });
    }
  }

  // Also count missing intermediate base bars flagged on resampled candles
  for (const b of bars) {
    if (b.hasMissingBaseBars && b.missingBaseBarCount) {
      totalMissingBars += b.missingBaseBarCount;
    }
  }

  const last = bars[bars.length - 1];
  const refClose = last.closeTime ?? last.t + expectedStepMs - 1;
  const freshnessLagMs = Math.max(0, nowMs - refClose);

  return {
    barCount: bars.length,
    volumeClass,
    expectedStepMs,
    gapIntervals: gapIntervals.slice(-12),
    totalMissingBars,
    duplicateTimestamps,
    freshnessLagMs,
    latestSession: identifyMarketSession(last.t),
  };
}
