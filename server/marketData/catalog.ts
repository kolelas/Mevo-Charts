import type { BackendTimeframe, CanonicalInstrument } from './types.ts';

const FX_DAILY_TFS: BackendTimeframe[] = ['1d', '1w', '1mo'];
const FX_FULL_TFS: BackendTimeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1mo'];
const EQ_TFS: BackendTimeframe[] = ['1d', '1w', '1mo'];
const CRYPTO_TFS: BackendTimeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1mo'];

function makeFxPair(
  base: string,
  quote: string,
  name: string,
  priority: number,
  precision = 5,
  usesBoc = false
): CanonicalInstrument {
  const pairCode = `${base}${quote}`;
  return {
    canonicalId: `FX:${pairCode}`,
    symbol: `${base}/${quote}`,
    pairCode,
    name,
    assetClass: 'forex',
    exchange: 'FX',
    exchangeLabel: 'FX Reference',
    currency: quote,
    baseAsset: base,
    quoteAsset: quote,
    timezone: 'America/New_York',
    pricePrecision: precision,
    tickSize: Number((10 ** -precision).toFixed(precision)),
    volumeUnit: 'none',
    priceKind: 'central_bank_reference',
    supportsAdjustments: false,
    supportedTimeframes: FX_DAILY_TFS,
    primaryProviderId: usesBoc ? 'boc-valet' : 'ecb-exr',
    fallbackProviderIds: usesBoc ? ['ecb-exr', 'alpha-vantage-fx'] : ['boc-valet', 'alpha-vantage-fx'],
    providerSymbols: {
      'ecb-exr': pairCode,
      'boc-valet': `FX${base}${quote}`,
      'alpha-vantage-fx': `${base}/${quote}`,
      'dukascopy-fx': pairCode,
    },
    country: 'GLOBAL',
    ingestionPriority: priority,
    active: true,
    isReferenceRateOnly: true,
    freshnessLabel: 'reference_rate',
    lastDataTimestampMs: null,
    lastUpdatedAtMs: null,
    storedBarCount: 0,
    earliestBarTimestampMs: null,
    latestBarTimestampMs: null,
    tags: ['fx', 'forex', 'currency', base, quote, pairCode, usesBoc ? 'cad' : 'major'],
  };
}

function makeEquity(params: {
  exchange: string;
  exchangeLabel: string;
  symbol: string;
  name: string;
  currency: string;
  timezone: string;
  country: string;
  sector: string;
  assetClass?: 'equity' | 'etf' | 'index' | 'commodity';
  precision?: number;
  priority?: number;
  avSymbol?: string;
  currencySubunitFactor?: number;
  tags?: string[];
}): CanonicalInstrument {
  const assetClass = params.assetClass || 'equity';
  const precision = params.precision ?? 2;
  const canonicalId = `${params.exchange}:${params.symbol.toUpperCase()}`;
  const isIndex = assetClass === 'index';
  const isCmdty = assetClass === 'commodity';
  return {
    canonicalId,
    symbol: params.symbol.toUpperCase(),
    pairCode: params.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ''),
    name: params.name,
    assetClass,
    exchange: params.exchange,
    exchangeLabel: params.exchangeLabel,
    currency: params.currency,
    baseAsset: params.symbol.toUpperCase(),
    quoteAsset: params.currency,
    timezone: params.timezone,
    pricePrecision: precision,
    tickSize: Number((10 ** -precision).toFixed(precision)),
    volumeUnit: isIndex || isCmdty ? 'none' : 'shares',
    priceKind: isIndex ? 'index_level' : isCmdty ? 'mid' : 'trade',
    supportsAdjustments: assetClass === 'equity' || assetClass === 'etf',
    supportedTimeframes: isCmdty ? FX_FULL_TFS : EQ_TFS,
    primaryProviderId: isCmdty ? 'alpha-vantage-fx' : 'alpha-vantage-equities',
    fallbackProviderIds: [],
    providerSymbols: {
      [isCmdty ? 'alpha-vantage-fx' : 'alpha-vantage-equities']: params.avSymbol || params.symbol.toUpperCase(),
    },
    sector: params.sector,
    country: params.country,
    ingestionPriority: params.priority ?? 30,
    active: true,
    currencySubunitFactor: params.currencySubunitFactor,
    freshnessLabel: 'unavailable',
    lastDataTimestampMs: null,
    lastUpdatedAtMs: null,
    storedBarCount: 0,
    earliestBarTimestampMs: null,
    latestBarTimestampMs: null,
    tags: [
      assetClass,
      params.exchangeLabel,
      params.country,
      params.sector,
      params.currency,
      ...(params.tags || []),
    ],
  };
}

function makeCrypto(symbol: string, base: string, quote: string, name: string, precision: number, priority: number): CanonicalInstrument {
  return {
    canonicalId: `CRYPTO:${symbol}`,
    symbol,
    pairCode: symbol,
    name,
    assetClass: 'crypto',
    exchange: 'BINANCE',
    exchangeLabel: 'Binance Spot',
    currency: quote,
    baseAsset: base,
    quoteAsset: quote,
    timezone: 'UTC',
    pricePrecision: precision,
    tickSize: Number((10 ** -precision).toFixed(precision)),
    volumeUnit: 'base_asset',
    priceKind: 'trade',
    supportsAdjustments: false,
    supportedTimeframes: CRYPTO_TFS,
    primaryProviderId: 'binance-spot',
    fallbackProviderIds: [],
    providerSymbols: {
      'binance-spot': symbol,
    },
    country: 'GLOBAL',
    ingestionPriority: priority,
    active: true,
    freshnessLabel: 'live',
    lastDataTimestampMs: null,
    lastUpdatedAtMs: null,
    storedBarCount: 0,
    earliestBarTimestampMs: null,
    latestBarTimestampMs: null,
    tags: ['crypto', 'spot', base, quote],
  };
}

/**
 * Expandable seed catalogue across all 6 required asset classes.
 * Cross-exchange collisions (e.g. XNYS:BHP vs XLON:BHP) are uniquely namespaced by MIC.
 */
export function buildInitialInstrumentCatalog(): CanonicalInstrument[] {
  return [
    // Crypto (existing Binance live feed preserved)
    makeCrypto('BTCUSDT', 'BTC', 'USDT', 'Bitcoin / TetherUS', 2, 1),
    makeCrypto('ETHUSDT', 'ETH', 'USDT', 'Ethereum / TetherUS', 2, 2),
    makeCrypto('SOLUSDT', 'SOL', 'USDT', 'Solana / TetherUS', 2, 3),
    makeCrypto('BNBUSDT', 'BNB', 'USDT', 'BNB / TetherUS', 2, 4),
    makeCrypto('XRPUSDT', 'XRP', 'USDT', 'XRP / TetherUS', 4, 5),

    // Forex Majors & ZAR Pairs (all required pairs — live daily reference rates via ECB / BoC!)
    makeFxPair('EUR', 'USD', 'Euro / US Dollar', 10, 5, false),
    makeFxPair('GBP', 'USD', 'British Pound / US Dollar', 11, 5, false),
    makeFxPair('USD', 'JPY', 'US Dollar / Japanese Yen', 12, 3, false),
    makeFxPair('AUD', 'USD', 'Australian Dollar / US Dollar', 13, 5, false),
    makeFxPair('USD', 'CAD', 'US Dollar / Canadian Dollar', 14, 5, true),
    makeFxPair('USD', 'CHF', 'US Dollar / Swiss Franc', 15, 5, false),
    makeFxPair('NZD', 'USD', 'New Zealand Dollar / US Dollar', 16, 5, false),
    makeFxPair('USD', 'ZAR', 'US Dollar / South African Rand', 17, 4, false),
    makeFxPair('EUR', 'ZAR', 'Euro / South African Rand', 18, 4, false),
    makeFxPair('GBP', 'ZAR', 'British Pound / South African Rand', 19, 4, false),
    // Additional popular FX crosses
    makeFxPair('EUR', 'GBP', 'Euro / British Pound', 20, 5, false),
    makeFxPair('EUR', 'JPY', 'Euro / Japanese Yen', 21, 3, false),
    makeFxPair('GBP', 'JPY', 'British Pound / Japanese Yen', 22, 3, false),
    makeFxPair('EUR', 'CAD', 'Euro / Canadian Dollar', 23, 5, true),
    makeFxPair('GBP', 'CAD', 'British Pound / Canadian Dollar', 24, 5, true),
    makeFxPair('AUD', 'JPY', 'Australian Dollar / Japanese Yen', 25, 3, false),
    makeFxPair('USD', 'SGD', 'US Dollar / Singapore Dollar', 26, 5, false),
    makeFxPair('USD', 'MXN', 'US Dollar / Mexican Peso', 27, 4, false),
    makeFxPair('USD', 'BRL', 'US Dollar / Brazilian Real', 28, 4, false),

    // Stocks — NASDAQ
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'AAPL', name: 'Apple Inc.', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Technology', priority: 30 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'MSFT', name: 'Microsoft Corporation', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Technology', priority: 31 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'NVDA', name: 'NVIDIA Corporation', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Semiconductors', priority: 32 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'TSLA', name: 'Tesla, Inc.', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Automotive', priority: 33 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'AMZN', name: 'Amazon.com, Inc.', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Consumer Discretionary', priority: 34 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'GOOGL', name: 'Alphabet Inc. Class A', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Technology', priority: 35 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'META', name: 'Meta Platforms, Inc.', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Technology', priority: 36 }),

    // Stocks — NYSE (note BHP collision intentionally tested alongside XLON:BHP!)
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE', symbol: 'JPM', name: 'JPMorgan Chase & Co.', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Financials', priority: 37 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE', symbol: 'IBM', name: 'International Business Machines', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Technology', priority: 38 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE', symbol: 'BRK.B', name: 'Berkshire Hathaway Inc. B', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Financials', priority: 39 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE', symbol: 'BHP', name: 'BHP Group Limited (ADR)', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Materials', priority: 40, tags: ['ADR', 'mining'] }),

    // Stocks — Johannesburg Stock Exchange (JSE)
    makeEquity({ exchange: 'XJSE', exchangeLabel: 'JSE', symbol: 'NPN', name: 'Naspers Limited', currency: 'ZAR', timezone: 'Africa/Johannesburg', country: 'ZA', sector: 'Consumer Internet', priority: 41, avSymbol: 'NPN.JO' }),
    makeEquity({ exchange: 'XJSE', exchangeLabel: 'JSE', symbol: 'SBK', name: 'Standard Bank Group Ltd', currency: 'ZAR', timezone: 'Africa/Johannesburg', country: 'ZA', sector: 'Financials', priority: 42, avSymbol: 'SBK.JO' }),
    makeEquity({ exchange: 'XJSE', exchangeLabel: 'JSE', symbol: 'FSR', name: 'FirstRand Limited', currency: 'ZAR', timezone: 'Africa/Johannesburg', country: 'ZA', sector: 'Financials', priority: 43, avSymbol: 'FSR.JO' }),
    makeEquity({ exchange: 'XJSE', exchangeLabel: 'JSE', symbol: 'MTN', name: 'MTN Group Limited', currency: 'ZAR', timezone: 'Africa/Johannesburg', country: 'ZA', sector: 'Telecom', priority: 44, avSymbol: 'MTN.JO' }),

    // Stocks — London Stock Exchange (LSE — GBX pence)
    makeEquity({ exchange: 'XLON', exchangeLabel: 'LSE', symbol: 'BHP', name: 'BHP Group Limited (London)', currency: 'GBX', timezone: 'Europe/London', country: 'GB', sector: 'Materials', priority: 45, avSymbol: 'BHP.LON', currencySubunitFactor: 0.01, tags: ['mining', 'pence'] }),
    makeEquity({ exchange: 'XLON', exchangeLabel: 'LSE', symbol: 'HSBA', name: 'HSBC Holdings plc', currency: 'GBX', timezone: 'Europe/London', country: 'GB', sector: 'Financials', priority: 46, avSymbol: 'HSBA.LON', currencySubunitFactor: 0.01 }),
    makeEquity({ exchange: 'XLON', exchangeLabel: 'LSE', symbol: 'AZN', name: 'AstraZeneca plc', currency: 'GBX', timezone: 'Europe/London', country: 'GB', sector: 'Healthcare', priority: 47, avSymbol: 'AZN.LON', currencySubunitFactor: 0.01 }),

    // Stocks — Euronext
    makeEquity({ exchange: 'XPAR', exchangeLabel: 'Euronext Paris', symbol: 'MC', name: 'LVMH Moët Hennessy', currency: 'EUR', timezone: 'Europe/Paris', country: 'FR', sector: 'Luxury', priority: 48, avSymbol: 'MC.PAR' }),
    makeEquity({ exchange: 'XAMS', exchangeLabel: 'Euronext Amsterdam', symbol: 'ASML', name: 'ASML Holding N.V.', currency: 'EUR', timezone: 'Europe/Paris', country: 'NL', sector: 'Semiconductors', priority: 49, avSymbol: 'ASML.AMS' }),

    // Stocks — Toronto Stock Exchange (TSX)
    makeEquity({ exchange: 'XTSE', exchangeLabel: 'TSX', symbol: 'RY', name: 'Royal Bank of Canada', currency: 'CAD', timezone: 'America/Toronto', country: 'CA', sector: 'Financials', priority: 50, avSymbol: 'RY.TRT' }),
    makeEquity({ exchange: 'XTSE', exchangeLabel: 'TSX', symbol: 'SHOP', name: 'Shopify Inc.', currency: 'CAD', timezone: 'America/Toronto', country: 'CA', sector: 'Technology', priority: 51, avSymbol: 'SHOP.TRT' }),

    // Stocks — Hong Kong Exchange (HKEX)
    makeEquity({ exchange: 'XHKG', exchangeLabel: 'HKEX', symbol: '0700', name: 'Tencent Holdings Limited', currency: 'HKD', timezone: 'Asia/Hong_Kong', country: 'HK', sector: 'Technology', priority: 52, avSymbol: '0700.HKG' }),
    makeEquity({ exchange: 'XHKG', exchangeLabel: 'HKEX', symbol: '9988', name: 'Alibaba Group Holding', currency: 'HKD', timezone: 'Asia/Hong_Kong', country: 'HK', sector: 'Consumer Internet', priority: 53, avSymbol: '9988.HKG' }),

    // ETFs
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE Arca', symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Broad Market ETF', assetClass: 'etf', priority: 60 }),
    makeEquity({ exchange: 'XNAS', exchangeLabel: 'NASDAQ', symbol: 'QQQ', name: 'Invesco QQQ Trust', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Tech ETF', assetClass: 'etf', priority: 61 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE Arca', symbol: 'IWM', name: 'iShares Russell 2000 ETF', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Small Cap ETF', assetClass: 'etf', priority: 62 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE Arca', symbol: 'VOO', name: 'Vanguard S&P 500 ETF', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Broad Market ETF', assetClass: 'etf', priority: 63 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE Arca', symbol: 'GLD', name: 'SPDR Gold Shares', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Gold ETF', assetClass: 'etf', priority: 64 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE Arca', symbol: 'SLV', name: 'iShares Silver Trust', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Silver ETF', assetClass: 'etf', priority: 65 }),
    makeEquity({ exchange: 'XNYS', exchangeLabel: 'NYSE Arca', symbol: 'EZA', name: 'iShares MSCI South Africa ETF', currency: 'USD', timezone: 'America/New_York', country: 'ZA', sector: 'Country ETF', assetClass: 'etf', priority: 66 }),

    // Market Indices
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'S&P Dow Jones', symbol: 'SPX', name: 'S&P 500 Index', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Equity Index', assetClass: 'index', priority: 70 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'NASDAQ Index', symbol: 'NDX', name: 'NASDAQ 100 Index', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Equity Index', assetClass: 'index', priority: 71 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'S&P Dow Jones', symbol: 'DJI', name: 'Dow Jones Industrial Average', currency: 'USD', timezone: 'America/New_York', country: 'US', sector: 'Equity Index', assetClass: 'index', priority: 72 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'FTSE Russell', symbol: 'FTSE', name: 'FTSE 100 Index', currency: 'GBP', timezone: 'Europe/London', country: 'GB', sector: 'Equity Index', assetClass: 'index', priority: 73 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'Deutsche Börse', symbol: 'DAX', name: 'DAX 40 Index', currency: 'EUR', timezone: 'Europe/Paris', country: 'DE', sector: 'Equity Index', assetClass: 'index', priority: 74 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'Euronext', symbol: 'CAC', name: 'CAC 40 Index', currency: 'EUR', timezone: 'Europe/Paris', country: 'FR', sector: 'Equity Index', assetClass: 'index', priority: 75 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'JSE / FTSE', symbol: 'J200', name: 'JSE Top 40 Index', currency: 'ZAR', timezone: 'Africa/Johannesburg', country: 'ZA', sector: 'Equity Index', assetClass: 'index', priority: 76 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'S&P / TSX', symbol: 'TSX', name: 'S&P/TSX Composite Index', currency: 'CAD', timezone: 'America/Toronto', country: 'CA', sector: 'Equity Index', assetClass: 'index', priority: 77 }),
    makeEquity({ exchange: 'INDEX', exchangeLabel: 'Hang Seng', symbol: 'HSI', name: 'Hang Seng Index', currency: 'HKD', timezone: 'Asia/Hong_Kong', country: 'HK', sector: 'Equity Index', assetClass: 'index', priority: 78 }),

    // Commodities
    makeEquity({ exchange: 'CMDTY', exchangeLabel: 'Commodities', symbol: 'XAUUSD', name: 'Gold / US Dollar Spot', currency: 'USD', timezone: 'America/New_York', country: 'GLOBAL', sector: 'Precious Metals', assetClass: 'commodity', precision: 2, priority: 80 }),
    makeEquity({ exchange: 'CMDTY', exchangeLabel: 'Commodities', symbol: 'XAGUSD', name: 'Silver / US Dollar Spot', currency: 'USD', timezone: 'America/New_York', country: 'GLOBAL', sector: 'Precious Metals', assetClass: 'commodity', precision: 3, priority: 81 }),
    makeEquity({ exchange: 'CMDTY', exchangeLabel: 'Commodities', symbol: 'WTI', name: 'WTI Crude Oil', currency: 'USD', timezone: 'America/New_York', country: 'GLOBAL', sector: 'Energy', assetClass: 'commodity', precision: 2, priority: 82 }),
    makeEquity({ exchange: 'CMDTY', exchangeLabel: 'Commodities', symbol: 'BRENT', name: 'Brent Crude Oil', currency: 'USD', timezone: 'Europe/London', country: 'GLOBAL', sector: 'Energy', assetClass: 'commodity', precision: 2, priority: 83 }),
  ];
}
