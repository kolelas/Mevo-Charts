// src/engine/calendar/relevance.ts
// MEVO CHARTS — Asset-to-Event Relevance Engine & Categorization

import { CalendarEvent, EventCategory } from './types';

/**
 * Maps currencies and macro jurisdictions to market symbols available across MEVO Charts
 */
export const CURRENCY_SYMBOL_MAP: Record<string, string[]> = {
  USD: [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT',
    'EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'NZDUSD', 'USDZAR',
    'XAUUSD', 'XAGUSD', 'USOIL', 'SPX500', 'NAS100', 'US30', 'DXY'
  ],
  EUR: [
    'EURUSD', 'EURGBP', 'EURJPY', 'EURCHF', 'EURCAD', 'EURAUD', 'EURZAR', 'BTCUSDT'
  ],
  GBP: [
    'GBPUSD', 'EURGBP', 'GBPJPY', 'GBPCHF', 'GBPCAD', 'GBPAUD'
  ],
  JPY: [
    'USDJPY', 'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'CHFJPY', 'NZDJPY'
  ],
  CAD: [
    'USDCAD', 'EURCAD', 'GBPCAD', 'CADJPY', 'AUDCAD'
  ],
  AUD: [
    'AUDUSD', 'AUDJPY', 'AUDNZD', 'EURAUD', 'GBPAUD', 'AUDCAD'
  ],
  NZD: [
    'NZDUSD', 'AUDNZD', 'NZDJPY', 'EURNZD'
  ],
  CHF: [
    'USDCHF', 'EURCHF', 'GBPCHF', 'CHFJPY'
  ],
  ZAR: [
    'USDZAR', 'EURZAR', 'GBPZAR', 'ZARJPY'
  ],
  CNY: [
    'USDCNH', 'AUDUSD', 'NZDUSD', 'XAUUSD', 'USOIL'
  ],
  CRYPTO: [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT'
  ]
};

/**
 * Checks whether an economic event is relevant to a specific trading instrument / symbol
 */
export function isEventRelevantToSymbol(event: CalendarEvent, symbol: string): boolean {
  if (!symbol) return true;
  const s = symbol.toUpperCase().trim();

  // If the event already has an explicit affectedSymbols array
  if (event.affectedSymbols && event.affectedSymbols.length > 0) {
    if (event.affectedSymbols.some(sym => sym.toUpperCase() === s)) {
      return true;
    }
  }

  const curr = event.currency ? event.currency.toUpperCase() : event.country.toUpperCase();

  // Check currency mapping
  const mapped = CURRENCY_SYMBOL_MAP[curr];
  if (mapped && mapped.includes(s)) {
    return true;
  }

  // Check if symbol contains currency code (e.g. "EURUSD" contains "EUR" and "USD")
  if (curr.length === 3 && s.includes(curr)) {
    return true;
  }

  // Crypto events affect crypto pairs
  if ((curr === 'CRYPTO' || event.category === 'crypto_event') && (s.endsWith('USDT') || s.endsWith('USD') || s.startsWith('BTC') || s.startsWith('ETH'))) {
    return true;
  }

  // High impact USD events affect almost everything (global liquidity)
  if (curr === 'USD' && event.impact === 'high') {
    return true;
  }

  return false;
}

/**
 * Classifies an economic event title into a standardized category
 */
export function categorizeEvent(title: string): EventCategory {
  const t = title.toLowerCase();

  // Monetary policy
  if (
    t.includes('interest rate') ||
    t.includes('rate decision') ||
    t.includes('central bank') ||
    t.includes('fomc') ||
    t.includes('fed funds') ||
    t.includes('ecb monetary') ||
    t.includes('boe rate') ||
    t.includes('boj rate') ||
    t.includes('sarb rate') ||
    t.includes('mpc statement') ||
    t.includes('minutes') ||
    t.includes('monetary policy') ||
    t.includes('press conference') ||
    t.includes('speaks')
  ) {
    return 'monetary_policy';
  }

  // Inflation
  if (
    t.includes('cpi') ||
    t.includes('consumer price') ||
    t.includes('inflation') ||
    t.includes('pce') ||
    t.includes('ppi') ||
    t.includes('producer price') ||
    t.includes('price index')
  ) {
    return 'inflation';
  }

  // Employment
  if (
    t.includes('non-farm') ||
    t.includes('nonfarm') ||
    t.includes('payroll') ||
    t.includes('unemployment') ||
    t.includes('jobless') ||
    t.includes('adp') ||
    t.includes('employment') ||
    t.includes('job openings') ||
    t.includes('average hourly earnings')
  ) {
    return 'employment';
  }

  // Growth & Activity
  if (
    t.includes('gdp') ||
    t.includes('gross domestic') ||
    t.includes('pmi') ||
    t.includes('purchasing managers') ||
    t.includes('retail sales') ||
    t.includes('industrial production') ||
    t.includes('manufacturing') ||
    t.includes('services index') ||
    t.includes('factory orders')
  ) {
    return 'growth';
  }

  // Trade
  if (
    t.includes('trade balance') ||
    t.includes('current account') ||
    t.includes('exports') ||
    t.includes('imports')
  ) {
    return 'trade';
  }

  // Housing
  if (
    t.includes('housing') ||
    t.includes('building permits') ||
    t.includes('home sales') ||
    t.includes('mortgage')
  ) {
    return 'housing';
  }

  // Consumer
  if (
    t.includes('consumer confidence') ||
    t.includes('consumer sentiment') ||
    t.includes('michigan')
  ) {
    return 'consumer';
  }

  // Commodities / Energy
  if (
    t.includes('crude') ||
    t.includes('inventories') ||
    t.includes('natural gas') ||
    t.includes('oil') ||
    t.includes('eia') ||
    t.includes('opec')
  ) {
    return 'commodities';
  }

  // Crypto
  if (
    t.includes('halving') ||
    t.includes('upgrade') ||
    t.includes('hard fork') ||
    t.includes('sec hearing') ||
    t.includes('etf approval') ||
    t.includes('token unlock')
  ) {
    return 'crypto_event';
  }

  return 'other';
}
