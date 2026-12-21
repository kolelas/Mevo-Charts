// src/engine/calendar/chartMapping.ts
// MEVO CHARTS — On-Chart Economic Event Pin Mapping & Stacking

import { CalendarCluster, CalendarEvent, EventImpact } from './types';
import { isEventRelevantToSymbol } from './relevance';

const IMPACT_ORDER: Record<EventImpact, number> = {
  high: 3,
  medium: 2,
  low: 1,
  none: 0
};

/**
 * Maps calendar events to chart candles and forms clean clusters to prevent on-chart visual collision.
 *
 * @param events All loaded calendar events
 * @param symbol The active chart symbol (e.g. 'BTCUSDT', 'EURUSD', 'USDZAR')
 * @param candleTimes Array of candle open timestamps (supports both seconds and milliseconds)
 * @param candleIntervalSec Estimated duration of each candle in seconds (e.g. 60 for 1m, 3600 for 1h, 86400 for 1d)
 */
export function mapEventsToCandleClusters(
  events: CalendarEvent[],
  symbol: string,
  candleTimes: number[],
  candleIntervalSec: number = 3600
): CalendarCluster[] {
  if (!events || events.length === 0 || !candleTimes || candleTimes.length === 0) {
    return [];
  }

  // 1. Filter events relevant to symbol
  const relevantEvents = events.filter(e => isEventRelevantToSymbol(e, symbol));
  if (relevantEvents.length === 0) return [];

  // Determine if candleTimes are in seconds or milliseconds
  const isSeconds = candleTimes[0] < 10000000000;
  const candleIntervalMs = candleIntervalSec * 1000;

  const minChartTimeMs = (isSeconds ? candleTimes[0] * 1000 : candleTimes[0]) - candleIntervalMs;
  const maxChartTimeMs = (isSeconds ? candleTimes[candleTimes.length - 1] * 1000 : candleTimes[candleTimes.length - 1]) + candleIntervalMs * 2;

  // Filter events within reasonable range of chart view
  const visibleRangeEvents = relevantEvents.filter(
    e => e.timestampMs >= minChartTimeMs && e.timestampMs <= maxChartTimeMs
  );

  // Group events by closest candle
  const candleClustersMap = new Map<number, CalendarEvent[]>();

  for (const event of visibleRangeEvents) {
    // Find closest candle index
    const eventTimeSec = event.timestampMs / 1000;
    let closestCandleTimeSec = isSeconds ? candleTimes[0] : candleTimes[0] / 1000;
    let minDiffSec = Math.abs((isSeconds ? candleTimes[0] : candleTimes[0] / 1000) - eventTimeSec);

    // Fast search or linear scan since visibleRangeEvents is typically 5-50 items
    for (let i = 0; i < candleTimes.length; i++) {
      const cTimeSec = isSeconds ? candleTimes[i] : candleTimes[i] / 1000;
      const diff = Math.abs(cTimeSec - eventTimeSec);
      if (diff < minDiffSec) {
        minDiffSec = diff;
        closestCandleTimeSec = cTimeSec;
      }
    }

    // Only associate if within reasonable proximity (e.g. within 2 candle intervals)
    if (minDiffSec <= candleIntervalSec * 2) {
      const existing = candleClustersMap.get(closestCandleTimeSec) || [];
      existing.push(event);
      candleClustersMap.set(closestCandleTimeSec, existing);
    }
  }

  // Build sorted clusters
  const clusters: CalendarCluster[] = [];

  candleClustersMap.forEach((clusterEvents, candleTimeSec) => {
    // Determine highest impact
    let highestImpact: EventImpact = 'low';
    for (const ev of clusterEvents) {
      if (IMPACT_ORDER[ev.impact] > IMPACT_ORDER[highestImpact]) {
        highestImpact = ev.impact;
      }
    }

    clusters.push({
      id: `cluster_${candleTimeSec}_${clusterEvents.length}`,
      timestampMs: candleTimeSec * 1000,
      candleTimeSec,
      events: clusterEvents,
      highestImpact,
      count: clusterEvents.length
    });
  });

  // Sort chronologically
  clusters.sort((a, b) => a.timestampMs - b.timestampMs);

  return clusters;
}
