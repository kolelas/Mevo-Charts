// src/engine/calendar/surprise.ts
// MEVO CHARTS — Economic Surprise Engine & Institutional Context Analysis

import { EventCategory, EventSurprise, SurpriseDirection } from './types';

/**
 * Robust numeric parser for macroeconomic figures
 * Parses strings like: "3.2%", "150K", "1.25M", "45.2B", "-0.4%", "52.8", "25.0K"
 */
export function parseEconomicNumber(val?: string | null): { value: number; unit: string } | null {
  if (!val || typeof val !== 'string') return null;
  const cleaned = val.trim();
  const lower = cleaned.toLowerCase();
  if (cleaned === '' || cleaned === '-' || cleaned === '—' || cleaned === '–' || cleaned === '--' || lower === 'n/a' || lower === 'tbd') {
    return null;
  }

  // Extract multiplier suffixes
  let multiplier = 1;
  let unit = '';

  let numStr = cleaned.replace(/,/g, '');

  if (numStr.endsWith('%')) {
    unit = '%';
    numStr = numStr.slice(0, -1).trim();
  } else if (numStr.endsWith('K') || numStr.endsWith('k')) {
    multiplier = 1000;
    unit = 'K';
    numStr = numStr.slice(0, -1).trim();
  } else if (numStr.endsWith('M') || numStr.endsWith('m')) {
    multiplier = 1000000;
    unit = 'M';
    numStr = numStr.slice(0, -1).trim();
  } else if (numStr.endsWith('B') || numStr.endsWith('b')) {
    multiplier = 1000000000;
    unit = 'B';
    numStr = numStr.slice(0, -1).trim();
  } else if (numStr.startsWith('$')) {
    unit = '$';
    numStr = numStr.slice(1).trim();
  }

  const parsed = parseFloat(numStr);
  if (isNaN(parsed)) return null;

  return {
    value: parsed * multiplier,
    unit: unit || 'pts'
  };
}

/**
 * Calculates economic surprise between actual and forecast prints
 * Non-repainting, mathematical, and unbiased
 */
export function calculateSurprise(
  title: string,
  category: EventCategory,
  actualStr?: string,
  forecastStr?: string,
  previousStr?: string
): EventSurprise | undefined {
  if (!actualStr || !forecastStr) {
    return undefined;
  }

  const actualParsed = parseEconomicNumber(actualStr);
  const forecastParsed = parseEconomicNumber(forecastStr);

  if (!actualParsed || !forecastParsed) {
    return undefined;
  }

  const actual = actualParsed.value;
  const forecast = forecastParsed.value;
  const absDiff = actual - forecast;

  // Format difference with original unit
  let formattedDiff = '';
  if (forecastParsed.unit === '%') {
    formattedDiff = `${absDiff > 0 ? '+' : ''}${absDiff.toFixed(2)}%`;
  } else if (forecastParsed.unit === 'K') {
    formattedDiff = `${absDiff > 0 ? '+' : ''}${(absDiff / 1000).toFixed(1)}K`;
  } else if (forecastParsed.unit === 'M') {
    formattedDiff = `${absDiff > 0 ? '+' : ''}${(absDiff / 1000000).toFixed(2)}M`;
  } else if (forecastParsed.unit === 'B') {
    formattedDiff = `${absDiff > 0 ? '+' : ''}${(absDiff / 1000000000).toFixed(2)}B`;
  } else {
    formattedDiff = `${absDiff > 0 ? '+' : ''}${absDiff.toFixed(2)}`;
  }

  // Calculate percentage surprise safely (avoid division by 0)
  let percentDiff: number | undefined;
  if (Math.abs(forecast) > 0.0001) {
    percentDiff = (absDiff / Math.abs(forecast)) * 100;
  }

  // Direction classification
  let direction: SurpriseDirection = 'in_line';
  const tolerance = Math.abs(forecast) * 0.002 || 0.0001; // 0.2% tolerance for 'in_line'

  if (Math.abs(absDiff) <= tolerance) {
    direction = 'in_line';
  } else if (absDiff > 0) {
    direction = 'positive';
  } else {
    direction = 'negative';
  }

  // Generate objective, institutional economic meaning (no deterministic dogmatic claims)
  const economicMeaning = generateInstitutionalContext(
    title,
    category,
    direction,
    actualStr,
    forecastStr,
    previousStr
  );

  const explanation = `${actualStr} vs expected ${forecastStr} (diff: ${formattedDiff})`;

  return {
    direction,
    absoluteDiff: absDiff,
    percentDiff,
    formattedDiff,
    explanation,
    economicMeaning
  };
}

/**
 * Objective institutional analysis: explains macroeconomic mechanics
 * without claiming deterministic market directions (which depend on market regimes).
 */
function generateInstitutionalContext(
  title: string,
  category: EventCategory,
  direction: SurpriseDirection,
  actual: string,
  forecast: string,
  previous?: string
): string {
  const t = title.toLowerCase();

  if (direction === 'in_line') {
    return 'Print aligned closely with market consensus expectations. Typically limits immediate surprise volatility, shifting focus to forward guidance and revisions.';
  }

  if (category === 'inflation' || t.includes('cpi') || t.includes('pce') || t.includes('ppi')) {
    if (direction === 'positive') {
      return 'Actual print came in hotter than consensus. Indicates persistent price pressures, which typically reduces near-term central bank easing probabilities and elevates short-term bond yields.';
    } else {
      return 'Actual print came in cooler than consensus. Reflects moderating price pressures, potentially opening policy space for rate cuts or dovish monetary policy recalibration.';
    }
  }

  if (category === 'employment' || t.includes('payrolls') || t.includes('employment') || t.includes('nfp') || t.includes('jobless')) {
    const isUnemploymentRate = t.includes('unemployment rate') || t.includes('jobless claims');
    const isStrength = isUnemploymentRate ? direction === 'negative' : direction === 'positive';

    if (isStrength) {
      return 'Labor market metrics printed stronger than consensus. Underscores resilient employment conditions and consumer wage stability, potentially keeping central bank hawkish vigilance intact.';
    } else {
      return 'Labor market metrics printed softer than consensus. Suggests cooling labor absorption, increasing macroeconomic sensitivity to growth slowdown risks.';
    }
  }

  if (category === 'monetary_policy' || t.includes('rate') || t.includes('fed') || t.includes('ecb') || t.includes('fomc') || t.includes('sarb')) {
    if (direction === 'positive') {
      return 'Monetary policy outcome printed higher/tighter than consensus expectations, signaling a more restrictive policy stance.';
    } else {
      return 'Monetary policy outcome printed lower/easier than consensus expectations, signaling an accommodative or decelerating tightening bias.';
    }
  }

  if (category === 'growth' || t.includes('gdp') || t.includes('retail sales') || t.includes('pmi')) {
    if (direction === 'positive') {
      return 'Economic expansion activity exceeded market estimates. Highlights solid domestic demand and business activity resilience.';
    } else {
      return 'Economic activity undershot forecasts, pointing to decelerating aggregate demand or cyclical deceleration.';
    }
  }

  // Default objective statement
  if (direction === 'positive') {
    return `Reported value exceeded market forecast (${actual} vs ${forecast}). Prior print was ${previous || 'N/A'}.`;
  } else {
    return `Reported value undershot market forecast (${actual} vs ${forecast}). Prior print was ${previous || 'N/A'}.`;
  }
}
