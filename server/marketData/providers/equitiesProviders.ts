import { assertAllowedOutboundUrl, isProviderKeyConfigured } from '../providerRegistry.ts';
import { isoDateToUtcMs } from '../sessions.ts';
import type {
  BackendTimeframe,
  CanonicalInstrument,
  CorporateActionRecord,
  NormalizedBar,
} from '../types.ts';

export interface EquitiesFetchResult {
  bars: NormalizedBar[];
  corporateActions: CorporateActionRecord[];
  freshnessLabel: 'live' | 'delayed' | 'end_of_day' | 'demo' | 'unavailable';
  unavailableReason?: string;
}

/**
 * Applies historical corporate-action adjustments (splits and cash dividends) to unadjusted
 * equity/ETF bars, returning a new array without mutating input bars.
 * Follows standard backward multiplicative adjustment factor convention.
 */
export function applyCorporateActionsAdjustment(
  bars: NormalizedBar[],
  actions: CorporateActionRecord[],
  options: { adjustSplits?: boolean; adjustDividends?: boolean } = { adjustSplits: true, adjustDividends: true }
): NormalizedBar[] {
  if (!bars.length || !actions.length) {
    return bars.map((b) => ({ ...b, rawClose: b.rawClose ?? b.c }));
  }

  const sortedBars = [...bars].sort((a, b) => a.t - b.t);
  const sortedActions = [...actions].sort((a, b) => a.exDateMs - b.exDateMs);
  const out = sortedBars.map((b) => ({
    ...b,
    rawClose: b.rawClose ?? b.c,
  }));

  for (const action of sortedActions) {
    if ((action.type === 'split' || action.type === 'reverse_split') && options.adjustSplits !== false) {
      const ratio = action.splitRatio;
      if (!ratio || !Number.isFinite(ratio) || ratio <= 0) continue;
      for (const bar of out) {
        if (bar.t < action.exDateMs) {
          bar.o /= ratio;
          bar.h /= ratio;
          bar.l /= ratio;
          bar.c /= ratio;
          if (bar.volumeUnit === 'shares' && bar.v > 0) {
            bar.v *= ratio;
          }
        }
      }
    } else if (action.type === 'dividend' && options.adjustDividends !== false) {
      const divAmount = action.amount;
      if (!divAmount || !Number.isFinite(divAmount) || divAmount <= 0) continue;
      // Find last close strictly prior to ex-date
      let prevClose: number | null = null;
      for (let i = out.length - 1; i >= 0; i--) {
        if (out[i].t < action.exDateMs) {
          prevClose = out[i].c;
          break;
        }
      }
      if (!prevClose || prevClose <= divAmount) continue;
      const factor = (prevClose - divAmount) / prevClose;
      for (const bar of out) {
        if (bar.t < action.exDateMs) {
          bar.o *= factor;
          bar.h *= factor;
          bar.l *= factor;
          bar.c *= factor;
        }
      }
    }
  }

  for (const bar of out) {
    bar.adjustedClose = bar.c;
  }

  return out;
}

/**
 * Fetches daily (or weekly/monthly) adjusted/unadjusted OHLCV + embedded corporate actions
 * from Alpha Vantage ONLY when process.env.ALPHA_VANTAGE_API_KEY is configured server-side.
 * Never claims free unrestricted real-time global equities coverage.
 */
function sanitizeEquityProviderMessage(raw: string, apiKey: string): string {
  let out = raw;
  if (apiKey) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  out = out.replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]');
  return out.slice(0, 180);
}

export async function fetchAlphaVantageEquityBars(params: {
  instrument: CanonicalInstrument;
  timeframe: BackendTimeframe;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<EquitiesFetchResult> {
  if (!isProviderKeyConfigured('alpha-vantage-equities')) {
    return {
      bars: [],
      corporateActions: [],
      freshnessLabel: 'unavailable',
      unavailableReason: 'ALPHA_VANTAGE_API_KEY is not configured on the server.',
    };
  }

  const avSymbol =
    params.instrument.providerSymbols['alpha-vantage-equities'] ||
    (params.instrument.exchange === 'XLON'
      ? `${params.instrument.symbol}.LON`
      : params.instrument.exchange === 'XTSE'
        ? `${params.instrument.symbol}.TRT`
        : params.instrument.exchange === 'XPAR'
          ? `${params.instrument.symbol}.PAR`
          : params.instrument.exchange === 'XAMS'
            ? `${params.instrument.symbol}.AMS`
            : params.instrument.exchange === 'XHKG'
              ? `${params.instrument.symbol}.HKG`
              : params.instrument.symbol);

  const apiKey = (process.env.ALPHA_VANTAGE_API_KEY || '').trim();
  let fn = 'TIME_SERIES_DAILY';
  if (params.timeframe === '1w') fn = 'TIME_SERIES_WEEKLY';
  else if (params.timeframe === '1mo') fn = 'TIME_SERIES_MONTHLY';
  else if (params.timeframe !== '1d') {
    return {
      bars: [],
      corporateActions: [],
      freshnessLabel: 'unavailable',
      unavailableReason: `Intraday timeframe ${params.timeframe} for ${params.instrument.symbol} requires a licensed real-time/intraday equities feed.`,
    };
  }

  const query = new URLSearchParams({
    function: fn,
    symbol: avSymbol,
    apikey: apiKey,
  });
  if (fn === 'TIME_SERIES_DAILY') {
    query.set('outputsize', 'compact');
  }

  const url = assertAllowedOutboundUrl(
    'alpha-vantage-equities',
    `https://www.alphavantage.co/query?${query.toString()}`
  );
  const fetchFn = params.fetchImpl || fetch;
  let res: Response;
  try {
    res = await fetchFn(url.toString(), {
      signal: AbortSignal.timeout(params.timeoutMs ?? 12_000),
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    return {
      bars: [],
      corporateActions: [],
      freshnessLabel: 'unavailable',
      unavailableReason: sanitizeEquityProviderMessage(err instanceof Error ? err.message : 'Network error', apiKey),
    };
  }
  if (!res.ok) {
    return {
      bars: [],
      corporateActions: [],
      freshnessLabel: 'unavailable',
      unavailableReason: `HTTP ${res.status}`,
    };
  }

  const payload = (await res.json()) as Record<string, unknown>;
  if (
    typeof payload.Note === 'string' ||
    typeof payload.Information === 'string' ||
    typeof payload['Error Message'] === 'string'
  ) {
    return {
      bars: [],
      corporateActions: [],
      freshnessLabel: 'unavailable',
      unavailableReason: sanitizeEquityProviderMessage(
        String(payload.Note || payload.Information || payload['Error Message']),
        apiKey
      ),
    };
  }

  const seriesKey = Object.keys(payload).find(
    (k) => k.startsWith('Time Series') || k.startsWith('Weekly') || k.startsWith('Monthly')
  );
  const rawSeries = seriesKey ? (payload[seriesKey] as Record<string, Record<string, string>>) : null;
  if (!rawSeries) {
    return {
      bars: [],
      corporateActions: [],
      freshnessLabel: 'unavailable',
      unavailableReason: 'No equities time series returned.',
    };
  }

  const bars: NormalizedBar[] = [];
  const corporateActions: CorporateActionRecord[] = [];
  const now = Date.now();

  for (const [dateStr, row] of Object.entries(rawSeries)) {
    const t = isoDateToUtcMs(dateStr);
    const o = Number(row['1. open']);
    const h = Number(row['2. high']);
    const l = Number(row['3. low']);
    const c = Number(row['4. close']);
    const v = Number(row['6. volume'] ?? row['5. volume'] ?? 0);
    const adjClose = row['5. adjusted close'] ? Number(row['5. adjusted close']) : undefined;
    const divAmt = row['7. dividend amount'] ? Number(row['7. dividend amount']) : 0;
    const splitCoef = row['8. split coefficient'] ? Number(row['8. split coefficient']) : 1;

    if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) {
      continue;
    }

    bars.push({
      t,
      o,
      h: Math.max(h, o, c),
      l: Math.min(l, o, c),
      c,
      v: Number.isFinite(v) && v >= 0 ? v : 0,
      rawClose: c,
      adjustedClose: adjClose && Number.isFinite(adjClose) ? adjClose : undefined,
      dividendAmount: divAmt > 0 ? divAmt : undefined,
      splitCoefficient: splitCoef > 0 && splitCoef !== 1 ? splitCoef : undefined,
      volumeUnit: params.instrument.volumeUnit,
      priceKind: params.instrument.priceKind,
      isClosed: true,
      providerId: 'alpha-vantage-equities',
    });

    if (divAmt > 0) {
      corporateActions.push({
        id: `${params.instrument.canonicalId}:DIV:${dateStr}`,
        canonicalId: params.instrument.canonicalId,
        type: 'dividend',
        exDate: dateStr,
        exDateMs: t,
        amount: divAmt,
        currency: params.instrument.currency,
        providerId: 'alpha-vantage-equities',
        recordedAtMs: now,
      });
    }
    if (splitCoef > 0 && splitCoef !== 1) {
      corporateActions.push({
        id: `${params.instrument.canonicalId}:SPLIT:${dateStr}`,
        canonicalId: params.instrument.canonicalId,
        type: splitCoef < 1 ? 'reverse_split' : 'split',
        exDate: dateStr,
        exDateMs: t,
        splitRatio: splitCoef,
        providerId: 'alpha-vantage-equities',
        recordedAtMs: now,
      });
    }
  }

  bars.sort((a, b) => a.t - b.t);
  corporateActions.sort((a, b) => a.exDateMs - b.exDateMs);
  return {
    bars,
    corporateActions,
    freshnessLabel: 'end_of_day',
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_BASE_PRICES: Record<string, number> = {
  'FX:EURUSD': 1.0845,
  'FX:GBPUSD': 1.267,
  'FX:USDJPY': 152.4,
  'FX:AUDUSD': 0.654,
  'FX:USDCAD': 1.389,
  'FX:USDCHF': 0.882,
  'FX:NZDUSD': 0.594,
  'FX:USDZAR': 18.12,
  'FX:EURZAR': 19.65,
  'FX:GBPZAR': 22.95,
  'XNYS:JPM': 235.0,
  'XNYS:BHP': 52.8,
  'XNAS:AAPL': 228.5,
  'XNAS:MSFT': 424.0,
  'XNAS:NVDA': 138.0,
  'XNAS:TSLA': 258.0,
  'XJSE:NPN': 4150.0,
  'XJSE:SBK': 238.0,
  'XJSE:FSR': 78.5,
  'XLON:BHP': 2120.0,
  'XLON:HSBA': 715.0,
  'XLON:AZN': 11250.0,
  'XPAR:MC': 642.0,
  'XAMS:ASML': 685.0,
  'XTSE:RY': 168.0,
  'XTSE:SHOP': 118.0,
  'XHKG:0700': 412.0,
  'XHKG:9988': 94.0,
  'XNYS:SPY': 582.0,
  'XNAS:QQQ': 498.0,
  'XNYS:GLD': 248.0,
  'XNYS:EZA': 47.5,
  'INDEX:SPX': 5840.0,
  'INDEX:NDX': 20520.0,
  'INDEX:FTSE': 8240.0,
  'INDEX:J200': 78400.0,
  'CMDTY:XAUUSD': 2685.0,
  'CMDTY:XAGUSD': 31.8,
  'CMDTY:WTI': 71.4,
  'CMDTY:BRENT': 75.1,
};

/**
 * Generates explicitly-labelled deterministic DEMO/SAMPLE bars ONLY when a caller
 * explicitly requests `allowDemo=true` and no real/broker data is available.
 * Never written into real provider partitions and always tagged `priceKind: 'synthetic_demo'`.
 */
export function generateDemoSampleBars(
  instrument: CanonicalInstrument,
  timeframe: BackendTimeframe,
  count = 160
): NormalizedBar[] {
  const safeCount = Math.min(Math.max(count, 20), 500);
  const stepMs =
    timeframe === '1d'
      ? 86_400_000
      : timeframe === '1w'
        ? 7 * 86_400_000
        : timeframe === '1mo'
          ? 30 * 86_400_000
          : timeframe === '4h'
            ? 4 * 3_600_000
            : 3_600_000;
  const rng = mulberry32(hashSeed(`${instrument.canonicalId}:${timeframe}`));
  let price = DEMO_BASE_PRICES[instrument.canonicalId] ?? 100.0;
  const volScale = instrument.assetClass === 'forex' ? 0.0045 : instrument.assetClass === 'equity' ? 0.014 : 0.01;
  const end = Math.floor(Date.now() / stepMs) * stepMs;
  const bars: NormalizedBar[] = [];

  for (let i = safeCount - 1; i >= 0; i--) {
    const t = end - i * stepMs;
    const drift = (rng() - 0.495) * volScale;
    const o = price;
    const c = Math.max(o * 0.5, o * (1 + drift));
    const wick = Math.abs(o * volScale * (0.4 + rng() * 0.8));
    const h = Math.max(o, c) + wick * 0.5;
    const l = Math.max(o * 0.4, Math.min(o, c) - wick * 0.5);
    const v =
      instrument.volumeUnit === 'none'
        ? 0
        : Math.round(1000 + rng() * 50_000);
    const round = (x: number) => Number(x.toFixed(instrument.pricePrecision));
    bars.push({
      t,
      o: round(o),
      h: round(h),
      l: round(l),
      c: round(c),
      v,
      volumeUnit: instrument.volumeUnit,
      priceKind: 'synthetic_demo',
      isClosed: true,
      providerId: 'mevo-synthetic-demo',
    });
    price = c;
  }
  return bars;
}

/**
 * Resamples strictly single-provider daily bars into weekly (ISO Monday UTC) or monthly
 * (1st of month UTC) candles without mixing providers or inventing volume/bid/ask data.
 * Marks every resulting bar with `isDerived: true`.
 */
export function resampleDailyBarsToHigherTimeframe(
  dailyBars: NormalizedBar[],
  targetTimeframe: '1w' | '1mo'
): NormalizedBar[] {
  if (!dailyBars.length) return [];
  const sorted = [...dailyBars].sort((a, b) => a.t - b.t);
  const buckets = new Map<number, NormalizedBar[]>();

  for (const bar of sorted) {
    const d = new Date(bar.t);
    let bucketStart: number;
    if (targetTimeframe === '1w') {
      const dow = d.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = dow === 0 ? -6 : 1 - dow;
      bucketStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diffToMonday);
    } else {
      bucketStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    }
    const existing = buckets.get(bucketStart);
    if (existing) existing.push(bar);
    else buckets.set(bucketStart, [bar]);
  }

  const out: NormalizedBar[] = [];
  const keys = Array.from(buckets.keys()).sort((a, b) => a - b);
  for (const ts of keys) {
    const group = buckets.get(ts)!;
    const first = group[0];
    const last = group[group.length - 1];
    let high = -Infinity;
    let low = Infinity;
    let vol = 0;
    for (const g of group) {
      if (g.h > high) high = g.h;
      if (g.l < low) low = g.l;
      vol += g.v;
    }
    out.push({
      t: ts,
      o: first.o,
      h: Math.max(high, first.o, last.c),
      l: Math.min(low, first.o, last.c),
      c: last.c,
      v: first.volumeUnit === 'none' ? 0 : vol,
      rawClose: last.rawClose ?? last.c,
      adjustedClose: last.adjustedClose,
      volumeUnit: first.volumeUnit,
      priceKind: first.priceKind,
      isClosed: true,
      isDerived: true,
      providerId: first.providerId,
    });
  }
  return out;
}
