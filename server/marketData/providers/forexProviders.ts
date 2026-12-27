import { assertAllowedOutboundUrl, isProviderKeyConfigured } from '../providerRegistry.ts';
import { isoDateToUtcMs } from '../sessions.ts';
import type { BackendTimeframe, InternalProviderId, NormalizedBar } from '../types.ts';

export interface EcbRateSeriesMap {
  /** Map of ISO quote currency (e.g. 'USD', 'ZAR', 'GBP') -> Map<isoDate, ratePerOneEur> */
  ratesByCurrency: Map<string, Map<string, number>>;
  fetchedAtMs: number;
  observationCount: number;
}

export interface ProviderFetchResult {
  providerId: InternalProviderId;
  bars: NormalizedBar[];
  freshnessLabel: 'live' | 'delayed' | 'end_of_day' | 'reference_rate' | 'unavailable';
  priceKind: 'mid' | 'bid_ask' | 'central_bank_reference';
  note?: string;
  unavailableReason?: string;
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  lastNObservations?: number;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
}

const DEFAULT_ECB_CURRENCIES = ['USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'ZAR', 'SEK', 'NOK', 'CNY', 'HKD', 'SGD', 'MXN', 'BRL'];

/**
 * Parses CSV lines returned by the ECB Statistical Data Warehouse EXR API.
 * Strictly handles quoted fields and validates finite positive exchange rates.
 */
export function parseEcbCsvResponse(csvText: string): EcbRateSeriesMap {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ratesByCurrency: new Map(), fetchedAtMs: Date.now(), observationCount: 0 };
  }

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toUpperCase());
  const idxCurrency = header.indexOf('CURRENCY');
  const idxTime = header.indexOf('TIME_PERIOD');
  const idxValue = header.indexOf('OBS_VALUE');

  if (idxCurrency < 0 || idxTime < 0 || idxValue < 0) {
    throw new Error('Unexpected ECB CSV header format.');
  }

  const ratesByCurrency = new Map<string, Map<string, number>>();
  let observationCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const ccy = (cols[idxCurrency] || '').trim().toUpperCase();
    const dateStr = (cols[idxTime] || '').trim();
    const val = Number(cols[idxValue]);
    if (!ccy || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !Number.isFinite(val) || val <= 0) {
      continue;
    }
    let dateMap = ratesByCurrency.get(ccy);
    if (!dateMap) {
      dateMap = new Map<string, number>();
      ratesByCurrency.set(ccy, dateMap);
    }
    dateMap.set(dateStr, val);
    observationCount++;
  }

  return { ratesByCurrency, fetchedAtMs: Date.now(), observationCount };
}

/**
 * Computes exact daily reference-rate bars for ANY pair (base/quote) from EUR-based ECB rates.
 * - Direct EUR pairs (e.g. EUR/USD, EUR/ZAR) are exact published ECB rates (`isDerived: false`).
 * - Inverse or cross pairs (e.g. GBP/USD, USD/ZAR, GBP/ZAR, USD/JPY) are mathematically derived
 *   from EUR reference rates (`isDerived: true`) and explicitly tagged `central_bank_reference`.
 */
export function buildEcbPairBars(
  ecbData: EcbRateSeriesMap,
  baseAsset: string,
  quoteAsset: string
): NormalizedBar[] {
  const base = baseAsset.trim().toUpperCase();
  const quote = quoteAsset.trim().toUpperCase();
  if (base === quote) return [];

  const getRateSeries = (ccy: string): Map<string, number> | null => {
    if (ccy === 'EUR') return null;
    return ecbData.ratesByCurrency.get(ccy) || null;
  };

  const baseSeries = getRateSeries(base);
  const quoteSeries = getRateSeries(quote);
  if (base !== 'EUR' && !baseSeries) return [];
  if (quote !== 'EUR' && !quoteSeries) return [];

  const dateSet = new Set<string>();
  if (base === 'EUR' && quoteSeries) {
    for (const d of quoteSeries.keys()) dateSet.add(d);
  } else if (quote === 'EUR' && baseSeries) {
    for (const d of baseSeries.keys()) dateSet.add(d);
  } else if (baseSeries && quoteSeries) {
    for (const d of baseSeries.keys()) {
      if (quoteSeries.has(d)) dateSet.add(d);
    }
  }

  const dates = Array.from(dateSet).sort();
  const bars: NormalizedBar[] = [];

  for (const dateStr of dates) {
    const t = isoDateToUtcMs(dateStr);
    if (!Number.isFinite(t)) continue;

    let rate = 0;
    let isDerived = false;
    if (base === 'EUR' && quoteSeries) {
      rate = quoteSeries.get(dateStr) || 0;
      isDerived = false;
    } else if (quote === 'EUR' && baseSeries) {
      const eurPerBase = baseSeries.get(dateStr) || 0;
      if (eurPerBase <= 0) continue;
      rate = 1 / eurPerBase;
      isDerived = true;
    } else if (baseSeries && quoteSeries) {
      const rBase = baseSeries.get(dateStr) || 0;
      const rQuote = quoteSeries.get(dateStr) || 0;
      if (rBase <= 0 || rQuote <= 0) continue;
      rate = rQuote / rBase;
      isDerived = true;
    }

    if (!Number.isFinite(rate) || rate <= 0) continue;
    const precision = quote === 'JPY' ? 4 : 6;
    const rounded = Number(rate.toFixed(precision));

    bars.push({
      t,
      o: rounded,
      h: rounded,
      l: rounded,
      c: rounded,
      v: 0,
      volumeUnit: 'none',
      priceKind: 'central_bank_reference',
      isClosed: true,
      isDerived,
      providerId: 'ecb-exr',
    });
  }

  return bars;
}

export async function fetchEcbDailyRates(
  currencies: string[] = DEFAULT_ECB_CURRENCIES,
  opts: FetchOptions = {}
): Promise<EcbRateSeriesMap> {
  const clean = Array.from(
    new Set(
      currencies
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{3}$/.test(c) && c !== 'EUR')
    )
  );
  if (!clean.length) {
    throw new Error('At least one non-EUR ISO currency is required for ECB EXR.');
  }

  const query = new URLSearchParams({ format: 'csvdata' });
  if (opts.startDate) query.set('startPeriod', opts.startDate);
  if (opts.endDate) query.set('endPeriod', opts.endDate);
  if (!opts.startDate && !opts.endDate) {
    const n = Math.min(Math.max(opts.lastNObservations ?? 400, 1), 2500);
    query.set('lastNObservations', String(n));
  }

  const rawUrl = `https://data-api.ecb.europa.eu/service/data/EXR/D.${clean.join('+')}.EUR.SP00.A?${query.toString()}`;
  const url = assertAllowedOutboundUrl('ecb-exr', rawUrl);
  const fetchFn = opts.fetchImpl || fetch;
  const res = await fetchFn(url.toString(), {
    signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
    headers: { Accept: 'text/csv' },
  });

  if (!res.ok) {
    throw new Error(`ECB EXR upstream HTTP ${res.status}`);
  }
  const csv = await res.text();
  return parseEcbCsvResponse(csv);
}

export interface BocRateSeriesMap {
  /** Map of FX series key (e.g. 'FXUSDCAD', 'FXEURCAD') -> Map<isoDate, rateInCad> */
  series: Map<string, Map<string, number>>;
  fetchedAtMs: number;
  observationCount: number;
}

export function parseBocValetResponse(payload: unknown): BocRateSeriesMap {
  const series = new Map<string, Map<string, number>>();
  let observationCount = 0;

  if (!payload || typeof payload !== 'object') {
    return { series, fetchedAtMs: Date.now(), observationCount: 0 };
  }
  const obs = (payload as { observations?: unknown[] }).observations;
  if (!Array.isArray(obs)) {
    return { series, fetchedAtMs: Date.now(), observationCount: 0 };
  }

  for (const row of obs) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const dateStr = typeof rec.d === 'string' ? rec.d.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

    for (const [key, val] of Object.entries(rec)) {
      if (key === 'd' || !key.startsWith('FX')) continue;
      if (!val || typeof val !== 'object') continue;
      const vRaw = (val as { v?: unknown }).v;
      const num = Number(vRaw);
      if (!Number.isFinite(num) || num <= 0) continue;
      let dateMap = series.get(key);
      if (!dateMap) {
        dateMap = new Map<string, number>();
        series.set(key, dateMap);
      }
      dateMap.set(dateStr, num);
      observationCount++;
    }
  }

  return { series, fetchedAtMs: Date.now(), observationCount };
}

export function buildBocPairBars(
  bocData: BocRateSeriesMap,
  baseAsset: string,
  quoteAsset: string
): NormalizedBar[] {
  const base = baseAsset.trim().toUpperCase();
  const quote = quoteAsset.trim().toUpperCase();
  if (base === quote) return [];

  const getCadSeries = (ccy: string): Map<string, number> | null => {
    if (ccy === 'CAD') return null;
    return bocData.series.get(`FX${ccy}CAD`) || null;
  };

  const baseSeries = getCadSeries(base);
  const quoteSeries = getCadSeries(quote);
  if (base !== 'CAD' && !baseSeries) return [];
  if (quote !== 'CAD' && !quoteSeries) return [];

  const dates = new Set<string>();
  if (quote === 'CAD' && baseSeries) {
    for (const d of baseSeries.keys()) dates.add(d);
  } else if (base === 'CAD' && quoteSeries) {
    for (const d of quoteSeries.keys()) dates.add(d);
  } else if (baseSeries && quoteSeries) {
    for (const d of baseSeries.keys()) {
      if (quoteSeries.has(d)) dates.add(d);
    }
  }

  const bars: NormalizedBar[] = [];
  for (const dateStr of Array.from(dates).sort()) {
    const t = isoDateToUtcMs(dateStr);
    if (!Number.isFinite(t)) continue;

    let rate = 0;
    let isDerived = false;
    if (quote === 'CAD' && baseSeries) {
      rate = baseSeries.get(dateStr) || 0;
      isDerived = false;
    } else if (base === 'CAD' && quoteSeries) {
      const r = quoteSeries.get(dateStr) || 0;
      if (r <= 0) continue;
      rate = 1 / r;
      isDerived = true;
    } else if (baseSeries && quoteSeries) {
      const rb = baseSeries.get(dateStr) || 0;
      const rq = quoteSeries.get(dateStr) || 0;
      if (rb <= 0 || rq <= 0) continue;
      rate = rb / rq;
      isDerived = true;
    }

    if (!Number.isFinite(rate) || rate <= 0) continue;
    const rounded = Number(rate.toFixed(quote === 'JPY' ? 4 : 6));
    bars.push({
      t,
      o: rounded,
      h: rounded,
      l: rounded,
      c: rounded,
      v: 0,
      volumeUnit: 'none',
      priceKind: 'central_bank_reference',
      isClosed: true,
      isDerived,
      providerId: 'boc-valet',
    });
  }
  return bars;
}

export async function fetchBocValetRates(
  seriesCodes: string[] = ['FXUSDCAD', 'FXEURCAD', 'FXGBPCAD', 'FXJPYCAD', 'FXAUDCAD', 'FXCHFCAD', 'FXNZDCAD', 'FXZARCAD'],
  opts: FetchOptions = {}
): Promise<BocRateSeriesMap> {
  const clean = Array.from(
    new Set(seriesCodes.map((s) => s.trim().toUpperCase()).filter((s) => /^FX[A-Z]{6}$/.test(s)))
  );
  if (!clean.length) {
    throw new Error('At least one Bank of Canada FX series code is required.');
  }

  const query = new URLSearchParams();
  if (opts.startDate) query.set('start_date', opts.startDate);
  if (opts.endDate) query.set('end_date', opts.endDate);
  if (!opts.startDate && !opts.endDate) {
    const n = Math.min(Math.max(opts.lastNObservations ?? 400, 1), 2000);
    query.set('recent', String(n));
  }

  const rawUrl = `https://www.bankofcanada.ca/valet/observations/${clean.join(',')}/json?${query.toString()}`;
  const url = assertAllowedOutboundUrl('boc-valet', rawUrl);
  const fetchFn = opts.fetchImpl || fetch;
  const res = await fetchFn(url.toString(), {
    signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Bank of Canada Valet HTTP ${res.status}`);
  }
  const json = await res.json();
  return parseBocValetResponse(json);
}

function sanitizeProviderMessage(raw: string, apiKey: string): string {
  let out = raw;
  if (apiKey) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  out = out.replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]');
  return out.slice(0, 180);
}

/**
 * Optional Alpha Vantage FX adapter. Requires server-side ALPHA_VANTAGE_API_KEY.
 * Distinct from ECB/BoC central-bank reference rates: delivers actual FX OHLC bars.
 * Never labels data Live (daily/weekly/monthly are end_of_day; intraday is delayed).
 */
export async function fetchAlphaVantageFxBars(params: {
  baseAsset: string;
  quoteAsset: string;
  timeframe: BackendTimeframe;
  outputSize?: 'compact' | 'full';
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ProviderFetchResult> {
  if (!isProviderKeyConfigured('alpha-vantage-fx')) {
    return {
      providerId: 'alpha-vantage-fx',
      bars: [],
      freshnessLabel: 'unavailable',
      priceKind: 'mid',
      unavailableReason: 'ALPHA_VANTAGE_API_KEY not configured on server.',
    };
  }
  const apiKey = (process.env.ALPHA_VANTAGE_API_KEY || '').trim();
  const from = params.baseAsset.trim().toUpperCase();
  const to = params.quoteAsset.trim().toUpperCase();

  let fn = 'FX_DAILY';
  let interval: string | null = null;
  if (params.timeframe === '1w') fn = 'FX_WEEKLY';
  else if (params.timeframe === '1mo') fn = 'FX_MONTHLY';
  else if (params.timeframe === '4h') {
    return {
      providerId: 'alpha-vantage-fx',
      bars: [],
      freshnessLabel: 'unavailable',
      priceKind: 'mid',
      unavailableReason: 'Alpha Vantage FX_INTRADAY does not provide native 4h bars.',
    };
  } else if (params.timeframe === '1m' || params.timeframe === '5m' || params.timeframe === '15m' || params.timeframe === '30m' || params.timeframe === '1h') {
    fn = 'FX_INTRADAY';
    interval = params.timeframe === '1h' ? '60min' : params.timeframe.replace('m', 'min');
  }

  const query = new URLSearchParams({
    function: fn,
    from_symbol: from,
    to_symbol: to,
    apikey: apiKey,
  });
  if (fn === 'FX_DAILY' || fn === 'FX_INTRADAY') {
    query.set('outputsize', params.outputSize || 'compact');
  }
  if (interval) query.set('interval', interval);

  const url = assertAllowedOutboundUrl('alpha-vantage-fx', `https://www.alphavantage.co/query?${query.toString()}`);
  const fetchFn = params.fetchImpl || fetch;
  let res: Response;
  try {
    res = await fetchFn(url.toString(), {
      signal: AbortSignal.timeout(params.timeoutMs ?? 12_000),
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    return {
      providerId: 'alpha-vantage-fx',
      bars: [],
      freshnessLabel: 'unavailable',
      priceKind: 'mid',
      unavailableReason: sanitizeProviderMessage(err instanceof Error ? err.message : 'Network error', apiKey),
    };
  }
  if (!res.ok) {
    return {
      providerId: 'alpha-vantage-fx',
      bars: [],
      freshnessLabel: 'unavailable',
      priceKind: 'mid',
      unavailableReason: `HTTP ${res.status}`,
    };
  }

  const payload = (await res.json()) as Record<string, unknown>;
  if (typeof payload.Note === 'string' || typeof payload.Information === 'string' || typeof payload['Error Message'] === 'string') {
    return {
      providerId: 'alpha-vantage-fx',
      bars: [],
      freshnessLabel: 'unavailable',
      priceKind: 'mid',
      unavailableReason: sanitizeProviderMessage(String(payload.Note || payload.Information || payload['Error Message']), apiKey),
    };
  }

  const seriesKey = Object.keys(payload).find((k) => k.startsWith('Time Series FX'));
  const rawSeries = seriesKey ? (payload[seriesKey] as Record<string, Record<string, string>>) : null;
  if (!rawSeries) {
    return {
      providerId: 'alpha-vantage-fx',
      bars: [],
      freshnessLabel: 'unavailable',
      priceKind: 'mid',
      unavailableReason: 'No FX time series returned.',
    };
  }

  const bars: NormalizedBar[] = [];
  for (const [tsStr, row] of Object.entries(rawSeries)) {
    const t = tsStr.includes(' ')
      ? Date.parse(`${tsStr.replace(' ', 'T')}Z`)
      : isoDateToUtcMs(tsStr);
    const o = Number(row['1. open']);
    const h = Number(row['2. high']);
    const l = Number(row['3. low']);
    const c = Number(row['4. close']);
    if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) {
      continue;
    }
    bars.push({
      t,
      o,
      h: Math.max(h, o, c),
      l: Math.min(l, o, c),
      c,
      v: 0,
      volumeUnit: 'none',
      priceKind: 'mid',
      isClosed: true,
      providerId: 'alpha-vantage-fx',
    });
  }
  bars.sort((a, b) => a.t - b.t);
  return {
    providerId: 'alpha-vantage-fx',
    bars,
    freshnessLabel: interval ? 'delayed' : 'end_of_day',
    priceKind: 'mid',
  };
}

/**
 * Prepared/restricted Dukascopy historical tick descriptor.
 * Never fabricates ticks or claims live connectivity when unreachable or restricted.
 */
export async function fetchDukascopyUnavailableResult(symbol: string): Promise<ProviderFetchResult> {
  return {
    providerId: 'dukascopy-fx',
    bars: [],
    freshnessLabel: 'unavailable',
    priceKind: 'bid_ask',
    unavailableReason: `Dukascopy historical adapter for ${symbol} is disabled pending container network reachability and commercial redistribution license verification.`,
  };
}

/**
 * Provider-neutral interface for future licensed intraday FX feeds (bid/ask or mid).
 * Keeps ECB/BoC daily reference rates strictly separated from live intraday OHLC providers.
 */
export interface IntradayFxProviderAdapter {
  readonly providerId: InternalProviderId;
  readonly supportedTimeframes: BackendTimeframe[];
  readonly priceKind: 'mid' | 'bid_ask';
  fetchIntradayBars(params: {
    baseAsset: string;
    quoteAsset: string;
    timeframe: BackendTimeframe;
    fromMs?: number;
    toMs?: number;
    limit?: number;
  }): Promise<ProviderFetchResult>;
}
