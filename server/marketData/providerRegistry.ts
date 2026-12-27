import type { InternalProviderId, MultiAssetClass } from './types.ts';

export type ProviderAvailabilityState =
  | 'live_reachable'
  | 'requires_api_key'
  | 'prepared_restricted'
  | 'demo_only';

export type RedistributionPolicy =
  | 'public_with_attribution'
  | 'non_commercial_research_only'
  | 'requires_commercial_license'
  | 'synthetic_internal';

export interface ProviderLicensingRecord {
  providerId: InternalProviderId;
  displayNameInternal: string;
  websiteUrl: string;
  assetClasses: MultiAssetClass[];
  availability: ProviderAvailabilityState;
  envApiKeyName?: string;
  /** Verified reachability / runtime notes */
  runtimeStatusNote: string;
  /** Whether automated backend ingestion is permitted under current config/terms */
  ingestionPermitted: boolean;
  /** Whether data may be displayed to end users in the MEVO UI */
  displayPermitted: boolean;
  /** Whether data may be commercially redistributed to paying multi-tenant users */
  commercialRedistributionPermitted: boolean;
  /** Whether historical snapshots may be retained in shared persistent backend storage */
  historicalRetentionPermitted: boolean;
  /** Whether upstream provider terms have been explicitly reviewed and verified */
  termsVerified: boolean;
  redistributionPolicy: RedistributionPolicy;
  requiresAttribution: boolean;
  attributionText: string | null;
  /** Honest data cadence description */
  dataCadence: 'realtime' | 'delayed' | 'daily_reference' | 'eod_or_keyed_intraday' | 'synthetic';
  /** Maximum recommended requests per minute (internal rate-limit governor) */
  maxRequestsPerMinute: number;
  /** Maximum recommended requests per day (0 = no hard daily cap enforced here) */
  maxRequestsPerDay: number;
  /** Allowlisted outbound hostnames for SSRF prevention */
  allowedHosts: string[];
  termsSummary: string;
}

export const INTERNAL_PROVIDER_REGISTRY: Record<InternalProviderId, ProviderLicensingRecord> = {
  'binance-spot': {
    providerId: 'binance-spot',
    displayNameInternal: 'Binance Spot Public API',
    websiteUrl: 'https://www.binance.com/en/binance-api',
    assetClasses: ['crypto'],
    availability: 'live_reachable',
    runtimeStatusNote: 'Verified HTTP 200 reachable from runtime container.',
    ingestionPermitted: true,
    displayPermitted: true,
    commercialRedistributionPermitted: false,
    historicalRetentionPermitted: false,
    termsVerified: true,
    redistributionPolicy: 'requires_commercial_license',
    requiresAttribution: true,
    attributionText: 'Market data sourced from Binance public APIs.',
    dataCadence: 'realtime',
    maxRequestsPerMinute: 60,
    maxRequestsPerDay: 0,
    allowedHosts: ['api.binance.com', 'data-api.binance.vision', 'data.binance.vision'],
    termsSummary:
      'Public REST/WS endpoints support immediate charting; Binance Vision bulk archives carry non-commercial research restrictions. Confirm commercial redistribution terms before paid launch.',
  },
  'binance-usdm': {
    providerId: 'binance-usdm',
    displayNameInternal: 'Binance USD-M Futures Public API',
    websiteUrl: 'https://developers.binance.com/docs/derivatives/usds-margined-futures',
    assetClasses: ['crypto'],
    availability: 'live_reachable',
    runtimeStatusNote: 'Existing Binance USD-M proxy preserved from Batch 3.',
    ingestionPermitted: true,
    displayPermitted: true,
    commercialRedistributionPermitted: false,
    historicalRetentionPermitted: false,
    termsVerified: true,
    redistributionPolicy: 'requires_commercial_license',
    requiresAttribution: true,
    attributionText: 'Derivatives market data sourced from Binance USD-M public APIs.',
    dataCadence: 'realtime',
    maxRequestsPerMinute: 60,
    maxRequestsPerDay: 0,
    allowedHosts: ['fapi.binance.com', 'data.binance.vision'],
    termsSummary:
      'Public derivatives REST/WS endpoints; commercial multi-tenant redistribution requires reviewing Binance API terms.',
  },
  'binance-coinm': {
    providerId: 'binance-coinm',
    displayNameInternal: 'Binance COIN-M Futures Public API',
    websiteUrl: 'https://developers.binance.com/docs/derivatives/coin-margined-futures',
    assetClasses: ['crypto'],
    availability: 'live_reachable',
    runtimeStatusNote: 'Existing Binance COIN-M proxy preserved from Batch 3.',
    ingestionPermitted: true,
    displayPermitted: true,
    commercialRedistributionPermitted: false,
    historicalRetentionPermitted: false,
    termsVerified: true,
    redistributionPolicy: 'requires_commercial_license',
    requiresAttribution: true,
    attributionText: 'Derivatives market data sourced from Binance COIN-M public APIs.',
    dataCadence: 'realtime',
    maxRequestsPerMinute: 60,
    maxRequestsPerDay: 0,
    allowedHosts: ['dapi.binance.com', 'data.binance.vision'],
    termsSummary:
      'Public COIN-M REST/WS endpoints; commercial multi-tenant redistribution requires reviewing Binance API terms.',
  },
  'ecb-exr': {
    providerId: 'ecb-exr',
    displayNameInternal: 'European Central Bank EXR Data API',
    websiteUrl: 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/html/index.en.html',
    assetClasses: ['forex'],
    availability: 'live_reachable',
    runtimeStatusNote:
      'Verified HTTP 200 CSV response from data-api.ecb.europa.eu. Daily business-day reference rates (~16:00 CET) ONLY — not live intraday bid/ask FX.',
    ingestionPermitted: true,
    displayPermitted: true,
    commercialRedistributionPermitted: true,
    historicalRetentionPermitted: true,
    termsVerified: true,
    redistributionPolicy: 'public_with_attribution',
    requiresAttribution: true,
    attributionText: 'Daily FX reference rates: European Central Bank (ECB).',
    dataCadence: 'daily_reference',
    maxRequestsPerMinute: 10,
    maxRequestsPerDay: 200,
    allowedHosts: ['data-api.ecb.europa.eu'],
    termsSummary:
      'Free public statistical reference data with source acknowledgment. Published once per TARGET business day. Strictly labelled End-of-Day Reference Rate, never live intraday.',
  },
  'boc-valet': {
    providerId: 'boc-valet',
    displayNameInternal: 'Bank of Canada Valet API',
    websiteUrl: 'https://www.bankofcanada.ca/valet/docs/',
    assetClasses: ['forex'],
    availability: 'live_reachable',
    runtimeStatusNote:
      'Verified HTTP 200 JSON response from www.bankofcanada.ca/valet. Daily CAD indicative reference rates ONLY — not live intraday bid/ask FX.',
    ingestionPermitted: true,
    displayPermitted: true,
    commercialRedistributionPermitted: true,
    historicalRetentionPermitted: true,
    termsVerified: true,
    redistributionPolicy: 'public_with_attribution',
    requiresAttribution: true,
    attributionText: 'Daily FX indicative reference rates: Bank of Canada Valet API.',
    dataCadence: 'daily_reference',
    maxRequestsPerMinute: 10,
    maxRequestsPerDay: 200,
    allowedHosts: ['www.bankofcanada.ca'],
    termsSummary:
      'Open public statistical API with attribution under Bank of Canada terms. Published daily (~16:30 ET business days). Strictly labelled End-of-Day Reference Rate.',
  },
  'alpha-vantage-fx': {
    providerId: 'alpha-vantage-fx',
    displayNameInternal: 'Alpha Vantage FX API',
    websiteUrl: 'https://www.alphavantage.co/documentation/',
    assetClasses: ['forex', 'commodity'],
    availability: 'requires_api_key',
    envApiKeyName: 'ALPHA_VANTAGE_API_KEY',
    runtimeStatusNote:
      'Verified with configured server-side ALPHA_VANTAGE_API_KEY (free tier, 25 req/day). FX_DAILY (100 bars) and FX_WEEKLY (999 bars, back to 2007) succeed as end_of_day. FX_INTRADAY is premium-only; XAUUSD fails via FX_DAILY. Customer delivery remains blocked pending terms verification.',
    ingestionPermitted: false,
    displayPermitted: true,
    commercialRedistributionPermitted: false,
    historicalRetentionPermitted: false,
    termsVerified: false,
    redistributionPolicy: 'requires_commercial_license',
    requiresAttribution: true,
    attributionText: 'FX data provided via Alpha Vantage.',
    dataCadence: 'eod_or_keyed_intraday',
    maxRequestsPerMinute: 5,
    maxRequestsPerDay: 25,
    allowedHosts: ['www.alphavantage.co'],
    termsSummary:
      'Requires server-side API key. Free tier strictly limited; commercial redistribution requires an appropriate Alpha Vantage commercial license.',
  },
  'alpha-vantage-equities': {
    providerId: 'alpha-vantage-equities',
    displayNameInternal: 'Alpha Vantage Equities & ETFs API',
    websiteUrl: 'https://www.alphavantage.co/documentation/',
    assetClasses: ['equity', 'etf', 'index'],
    availability: 'requires_api_key',
    envApiKeyName: 'ALPHA_VANTAGE_API_KEY',
    runtimeStatusNote:
      'Verified with configured server-side ALPHA_VANTAGE_API_KEY (free tier, 25 req/day). TIME_SERIES_DAILY (100 bars) and TIME_SERIES_WEEKLY (1,416 bars, back to 1999) succeed as end_of_day for US (AAPL, SPY), LSE (BHP.LON), TSX (RY.TRT), and Euronext (MC.PAR). JSE (NPN.JO) and HKEX (0700.HKG) returned Invalid API call. Customer delivery remains blocked pending terms verification.',
    ingestionPermitted: false,
    displayPermitted: true,
    commercialRedistributionPermitted: false,
    historicalRetentionPermitted: false,
    termsVerified: false,
    redistributionPolicy: 'requires_commercial_license',
    requiresAttribution: true,
    attributionText: 'Equities & ETF market data provided via Alpha Vantage.',
    dataCadence: 'eod_or_keyed_intraday',
    maxRequestsPerMinute: 5,
    maxRequestsPerDay: 25,
    allowedHosts: ['www.alphavantage.co'],
    termsSummary:
      'Requires server-side API key. Free tier covers delayed/EOD US & select global tickers under severe rate limits. Exchange licenses required for live multi-user global equities.',
  },
  'dukascopy-fx': {
    providerId: 'dukascopy-fx',
    displayNameInternal: 'Dukascopy Historical Tick Feed (.bi5)',
    websiteUrl: 'https://www.dukascopy.com/swiss/english/marketwatch/historical/',
    assetClasses: ['forex', 'commodity', 'index'],
    availability: 'prepared_restricted',
    runtimeStatusNote:
      'Probe timed out (>5s) from runtime container. Proprietary LZMA-compressed .bi5 hourly tick format; multi-user redistribution terms require formal review before enabling.',
    ingestionPermitted: false,
    displayPermitted: false,
    commercialRedistributionPermitted: false,
    historicalRetentionPermitted: false,
    termsVerified: false,
    redistributionPolicy: 'requires_commercial_license',
    requiresAttribution: true,
    attributionText: 'Historical FX data: Dukascopy Bank SA.',
    dataCadence: 'eod_or_keyed_intraday',
    maxRequestsPerMinute: 6,
    maxRequestsPerDay: 100,
    allowedHosts: ['datafeed.dukascopy.com'],
    termsSummary:
      'Prepared adapter contract only. Disabled pending network accessibility and legal verification of commercial multi-user redistribution rights.',
  },
  'mevo-synthetic-demo': {
    providerId: 'mevo-synthetic-demo',
    displayNameInternal: 'MEVO Deterministic Demo Generator',
    websiteUrl: 'local://mevo-synthetic',
    assetClasses: ['crypto', 'forex', 'equity', 'etf', 'index', 'commodity'],
    availability: 'demo_only',
    runtimeStatusNote: 'Explicitly labelled deterministic synthetic sample data for UI preview only.',
    ingestionPermitted: false,
    displayPermitted: true,
    commercialRedistributionPermitted: true,
    historicalRetentionPermitted: false,
    termsVerified: true,
    redistributionPolicy: 'synthetic_internal',
    requiresAttribution: false,
    attributionText: null,
    dataCadence: 'synthetic',
    maxRequestsPerMinute: 0,
    maxRequestsPerDay: 0,
    allowedHosts: [],
    termsSummary:
      'Strictly synthetic demonstration bars; NEVER presented as real, live, or historical market data and excluded from live research claims.',
  },
};

export interface ExchangeLicenseMetadata {
  mic: string;
  label: string;
  country: string;
  timezone: string;
  defaultCurrency: string;
  liveApiAvailableFree: boolean;
  note: string;
}

export const EXCHANGE_METADATA_REGISTRY: Record<string, ExchangeLicenseMetadata> = {
  XNYS: {
    mic: 'XNYS',
    label: 'NYSE',
    country: 'US',
    timezone: 'America/New_York',
    defaultCurrency: 'USD',
    liveApiAvailableFree: false,
    note: 'Real-time multi-user NYSE redistribution requires licensed exchange feed (e.g. SIP/CTA/vendor license).',
  },
  XNAS: {
    mic: 'XNAS',
    label: 'NASDAQ',
    country: 'US',
    timezone: 'America/New_York',
    defaultCurrency: 'USD',
    liveApiAvailableFree: false,
    note: 'Real-time multi-user NASDAQ redistribution requires licensed exchange feed (e.g. UTP/TotalView/vendor license).',
  },
  XJSE: {
    mic: 'XJSE',
    label: 'JSE',
    country: 'ZA',
    timezone: 'Africa/Johannesburg',
    defaultCurrency: 'ZAR',
    liveApiAvailableFree: false,
    note: 'Johannesburg Stock Exchange data requires JSE vendor licensing for live/delayed commercial redistribution.',
  },
  XLON: {
    mic: 'XLON',
    label: 'LSE',
    country: 'GB',
    timezone: 'Europe/London',
    defaultCurrency: 'GBX',
    liveApiAvailableFree: false,
    note: 'London Stock Exchange equities commonly quote in GBX (pence); commercial redistribution requires LSE licensing.',
  },
  XPAR: {
    mic: 'XPAR',
    label: 'Euronext Paris',
    country: 'FR',
    timezone: 'Europe/Paris',
    defaultCurrency: 'EUR',
    liveApiAvailableFree: false,
    note: 'Euronext real-time/delayed commercial redistribution requires licensed Euronext data agreement.',
  },
  XAMS: {
    mic: 'XAMS',
    label: 'Euronext Amsterdam',
    country: 'NL',
    timezone: 'Europe/Paris',
    defaultCurrency: 'EUR',
    liveApiAvailableFree: false,
    note: 'Euronext Amsterdam shares CET/CEST session hours; commercial redistribution requires licensed agreement.',
  },
  XTSE: {
    mic: 'XTSE',
    label: 'TSX',
    country: 'CA',
    timezone: 'America/Toronto',
    defaultCurrency: 'CAD',
    liveApiAvailableFree: false,
    note: 'Toronto Stock Exchange real-time/delayed redistribution requires TMX Datalinx or licensed vendor.',
  },
  XHKG: {
    mic: 'XHKG',
    label: 'HKEX',
    country: 'HK',
    timezone: 'Asia/Hong_Kong',
    defaultCurrency: 'HKD',
    liveApiAvailableFree: false,
    note: 'Hong Kong Exchanges has midday lunch break (12:00–13:00 HKT); commercial redistribution requires HKEX licensing.',
  },
  FX: {
    mic: 'FX',
    label: 'FX Spot',
    country: 'GLOBAL',
    timezone: 'UTC',
    defaultCurrency: 'USD',
    liveApiAvailableFree: false,
    note: 'Central-bank daily reference rates (ECB/BoC) are free public data; live bid/ask interbank FX requires a licensed feed or connected broker.',
  },
  BINANCE: {
    mic: 'BINANCE',
    label: 'Binance',
    country: 'GLOBAL',
    timezone: 'UTC',
    defaultCurrency: 'USDT',
    liveApiAvailableFree: true,
    note: 'Public crypto market APIs reachable; existing Spot/USD-M/COIN-M support preserved.',
  },
  INDEX: {
    mic: 'INDEX',
    label: 'Global Indices',
    country: 'GLOBAL',
    timezone: 'UTC',
    defaultCurrency: 'USD',
    liveApiAvailableFree: false,
    note: 'Index levels (S&P 500, FTSE, JSE Top 40, etc.) carry proprietary index-owner licensing requirements.',
  },
  CMDTY: {
    mic: 'CMDTY',
    label: 'Commodities',
    country: 'GLOBAL',
    timezone: 'UTC',
    defaultCurrency: 'USD',
    liveApiAvailableFree: false,
    note: 'Spot metals/energy benchmarks require licensed vendor feed or connected broker for live quotes.',
  },
};

export type DeploymentMode = 'development' | 'commercial';

export function getDeploymentMode(): DeploymentMode {
  const raw = (process.env.MEVO_DEPLOYMENT_MODE || 'development').trim().toLowerCase();
  return raw === 'commercial' || raw === 'production_commercial' ? 'commercial' : 'development';
}

export interface ProviderPermissionEvaluation {
  providerId: InternalProviderId;
  deploymentMode: DeploymentMode;
  apiKeyConfigured: boolean;
  termsVerified: boolean;
  ingestionPermitted: boolean;
  displayPermitted: boolean;
  historicalRetentionPermitted: boolean;
  commercialRedistributionPermitted: boolean;
  requiresAttribution: boolean;
  attributionText: string | null;
  allowedForIngestion: boolean;
  allowedForDisplay: boolean;
  blockedReasons: string[];
}

export function isProviderKeyConfigured(providerId: InternalProviderId): boolean {
  const rec = INTERNAL_PROVIDER_REGISTRY[providerId];
  if (!rec) return false;
  if (!rec.envApiKeyName) return true;
  const val = process.env[rec.envApiKeyName];
  return typeof val === 'string' && val.trim().length > 0 && val.trim().toLowerCase() !== 'demo';
}

/**
 * Evaluates all independent provider permissions without letting an API key
 * override explicit registry restrictions (`ingestionPermitted: false`,
 * `displayPermitted: false`, `termsVerified: false`, or commercial rights).
 */
export function evaluateProviderPermissions(
  providerId: InternalProviderId,
  deploymentMode: DeploymentMode = getDeploymentMode(),
  recordOverride?: ProviderLicensingRecord
): ProviderPermissionEvaluation {
  const rec = recordOverride ?? INTERNAL_PROVIDER_REGISTRY[providerId];
  if (!rec) {
    return {
      providerId,
      deploymentMode,
      apiKeyConfigured: false,
      termsVerified: false,
      ingestionPermitted: false,
      displayPermitted: false,
      historicalRetentionPermitted: false,
      commercialRedistributionPermitted: false,
      requiresAttribution: false,
      attributionText: null,
      allowedForIngestion: false,
      allowedForDisplay: false,
      blockedReasons: ['unknown_provider'],
    };
  }

  const keyConfigured = rec.envApiKeyName ? isProviderKeyConfigured(providerId) : true;
  const blockedReasons: string[] = [];

  if (!keyConfigured) blockedReasons.push('missing_api_key');
  if (!rec.termsVerified) blockedReasons.push('terms_unverified');
  if (!rec.ingestionPermitted) blockedReasons.push('ingestion_disabled_by_registry');
  if (!rec.displayPermitted) blockedReasons.push('display_disabled_by_registry');
  if (deploymentMode === 'commercial' && !rec.commercialRedistributionPermitted) {
    blockedReasons.push('commercial_redistribution_not_permitted');
  }
  if (rec.availability === 'prepared_restricted') {
    blockedReasons.push('provider_prepared_restricted');
  }

  const allowedForIngestion =
    rec.ingestionPermitted &&
    rec.termsVerified &&
    keyConfigured &&
    rec.availability !== 'prepared_restricted' &&
    rec.availability !== 'demo_only' &&
    (deploymentMode !== 'commercial' || rec.commercialRedistributionPermitted);

  const allowedForDisplay =
    rec.displayPermitted &&
    rec.termsVerified &&
    (deploymentMode !== 'commercial' || rec.commercialRedistributionPermitted);

  return {
    providerId,
    deploymentMode,
    apiKeyConfigured: keyConfigured,
    termsVerified: rec.termsVerified,
    ingestionPermitted: rec.ingestionPermitted,
    displayPermitted: rec.displayPermitted,
    historicalRetentionPermitted: rec.historicalRetentionPermitted,
    commercialRedistributionPermitted: rec.commercialRedistributionPermitted,
    requiresAttribution: rec.requiresAttribution,
    attributionText: rec.requiresAttribution ? rec.attributionText : null,
    allowedForIngestion,
    allowedForDisplay,
    blockedReasons,
  };
}

/**
 * Strict ingestion gate: an API key NEVER overrides `ingestionPermitted: false`,
 * `termsVerified: false`, or `availability: 'prepared_restricted'`.
 */
export function isIngestionPermitted(
  providerId: InternalProviderId,
  deploymentMode: DeploymentMode = getDeploymentMode()
): boolean {
  return evaluateProviderPermissions(providerId, deploymentMode).allowedForIngestion;
}

export function canDisplayToCustomers(
  providerId: InternalProviderId,
  deploymentMode: DeploymentMode = getDeploymentMode()
): boolean {
  return evaluateProviderPermissions(providerId, deploymentMode).allowedForDisplay;
}

export function canRetainHistory(providerId: InternalProviderId): boolean {
  const rec = INTERNAL_PROVIDER_REGISTRY[providerId];
  return Boolean(rec?.historicalRetentionPermitted && rec.termsVerified);
}

export function canRedistributeCommercially(providerId: InternalProviderId): boolean {
  const rec = INTERNAL_PROVIDER_REGISTRY[providerId];
  return Boolean(rec?.commercialRedistributionPermitted && rec.termsVerified);
}

export function getProviderAttribution(providerId: InternalProviderId): string | null {
  const rec = INTERNAL_PROVIDER_REGISTRY[providerId];
  return rec?.requiresAttribution ? rec.attributionText : null;
}

export function assertAllowedOutboundUrl(providerId: InternalProviderId, rawUrl: string): URL {
  const rec = INTERNAL_PROVIDER_REGISTRY[providerId];
  if (!rec) {
    throw new Error(`Unknown provider: ${providerId}`);
  }
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTPS outbound URL for ${providerId}`);
  }
  if (!rec.allowedHosts.includes(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked outbound host ${parsed.hostname} for ${providerId}`);
  }
  return parsed;
}
