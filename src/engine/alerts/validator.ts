import type { MarketType, Timeframe } from '../../types/mevo';
import { isTimeframeSupportedOnMarket, normalizeTimeframe } from '../timeframes';
import {
  ALERT_CONDITION_CATALOG,
  ALERT_CONDITION_MAP,
  collectConditionLeafList,
  createConditionGroup,
  createConditionLeaf,
  DEFAULT_ALERT_DELIVERY,
  formatConditionTree,
} from './catalog';
import type {
  AlertConditionId,
  AlertConditionLeaf,
  AlertConditionNode,
  AlertDraftProposal,
  AlertPriority,
  AlertValidationResult,
  InstitutionalAlert,
} from './types';

function validateNodeRecursive(
  node: AlertConditionNode,
  defaultMarket: MarketType,
  errors: string[],
  warnings: string[],
  depth = 0
): void {
  if (depth > 4) {
    errors.push('Condition nesting depth exceeds maximum supported depth (4).');
    return;
  }

  if (node.kind === 'group') {
    if (!node.children || node.children.length === 0) {
      errors.push(`Logic group "${node.operator}" has no conditions.`);
      return;
    }
    if (node.operator === 'NOT' && node.children.length > 1) {
      warnings.push('NOT group applies negation to the conjunction (AND) of its child conditions.');
    }
    for (const child of node.children) {
      validateNodeRecursive(child, defaultMarket, errors, warnings, depth + 1);
    }
    return;
  }

  const meta = ALERT_CONDITION_MAP[node.conditionId];
  if (!meta) {
    errors.push(`Unsupported condition identifier "${String(node.conditionId)}".`);
    return;
  }

  const mkt = node.marketType || defaultMarket;
  if (!isTimeframeSupportedOnMarket(node.timeframe, mkt)) {
    errors.push(`Timeframe ${node.timeframe} is not supported on ${mkt.toUpperCase()} market.`);
  }

  if (meta.needsThreshold) {
    if (node.threshold == null || !Number.isFinite(node.threshold)) {
      errors.push(`${meta.label} requires a valid numeric threshold.`);
    } else {
      if (meta.minThreshold != null && node.threshold < meta.minThreshold) {
        errors.push(`${meta.label} threshold (${node.threshold}) cannot be below ${meta.minThreshold}.`);
      }
      if (meta.maxThreshold != null && node.threshold > meta.maxThreshold) {
        errors.push(`${meta.label} threshold (${node.threshold}) cannot exceed ${meta.maxThreshold}.`);
      }
      if (node.category === 'price' && node.conditionId.startsWith('price_') && node.threshold <= 0) {
        errors.push(`${meta.label} price threshold must be strictly positive (> 0).`);
      }
    }
  }

  if (meta.needsPeriod) {
    const p = node.period;
    if (p == null || !Number.isFinite(p) || p < 1 || p > 500) {
      errors.push(`${meta.label} requires a period between 1 and 500.`);
    }
  }

  if (meta.needsFastSlow) {
    const f = node.fastPeriod;
    const s = node.slowPeriod;
    if (f == null || s == null || !Number.isFinite(f) || !Number.isFinite(s) || f < 1 || s < 2) {
      errors.push(`${meta.label} requires valid fast and slow EMA periods.`);
    } else if (f >= s) {
      errors.push(`${meta.label} fast period (${f}) must be strictly smaller than slow period (${s}).`);
    }
  }

  if (meta.needsMultiplier) {
    const m = node.multiplier;
    if (m == null || !Number.isFinite(m) || m <= 0 || m > 50) {
      errors.push(`${meta.label} requires a positive multiplier between 0 and 50.`);
    }
  }
}

function detectContradictions(leaves: AlertConditionLeaf[], operator: 'AND' | 'OR' | 'NOT'): string[] {
  if (operator !== 'AND' || leaves.length < 2) return [];
  const warnings: string[] = [];

  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i];
      const b = leaves[j];
      const sameScope =
        a.timeframe === b.timeframe &&
        (a.symbol || '') === (b.symbol || '') &&
        a.evalTiming === b.evalTiming;
      if (!sameScope) continue;

      if (
        a.conditionId === 'price_above' &&
        b.conditionId === 'price_below' &&
        a.threshold != null &&
        b.threshold != null &&
        a.threshold > b.threshold
      ) {
        warnings.push(
          `Contradictory price range in AND group: price ≥ ${a.threshold} and price ≤ ${b.threshold} cannot both hold.`
        );
      }
      if (
        a.conditionId === 'rsi_above' &&
        b.conditionId === 'rsi_below' &&
        a.threshold != null &&
        b.threshold != null &&
        a.threshold > b.threshold
      ) {
        warnings.push(
          `Contradictory RSI range in AND group: RSI ≥ ${a.threshold} and RSI ≤ ${b.threshold} cannot both hold.`
        );
      }
    }
  }
  return warnings;
}

export function validateAlertDefinition(
  alert: InstitutionalAlert,
  availableWatchlistIds?: Set<string>
): AlertValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!alert.name || !alert.name.trim()) {
    errors.push('Alert name is required.');
  }

  if (alert.target.mode === 'single') {
    if (!alert.target.symbol || !alert.target.symbol.trim()) {
      errors.push('Target symbol is required.');
    }
  } else if (alert.target.mode === 'multi_symbol') {
    const syms = alert.target.symbols || [];
    if (syms.length === 0) {
      errors.push('Multi-symbol alert requires at least one selected instrument.');
    }
  } else if (alert.target.mode === 'watchlist') {
    if (!alert.target.watchlistId) {
      errors.push('Watchlist alert requires selecting a saved watchlist.');
    } else if (availableWatchlistIds && !availableWatchlistIds.has(alert.target.watchlistId)) {
      errors.push(`Selected watchlist "${alert.target.watchlistId}" no longer exists.`);
    }
  }

  if (!alert.rootGroup || alert.rootGroup.kind !== 'group') {
    errors.push('Alert rule tree is missing a root condition group.');
  } else {
    validateNodeRecursive(alert.rootGroup, alert.target.marketType, errors, warnings, 0);
    const topLeaves = alert.rootGroup.children.filter((c): c is AlertConditionLeaf => c.kind === 'condition');
    const contradictions = detectContradictions(topLeaves, alert.rootGroup.operator);
    if (contradictions.length) {
      errors.push(...contradictions);
    }
  }

  if (alert.frequency === 'cooldown' && (!Number.isFinite(alert.cooldownSeconds) || alert.cooldownSeconds < 5)) {
    errors.push('Cooldown interval must be at least 5 seconds.');
  }

  if (alert.expiresAtMs != null && alert.expiresAtMs <= Date.now() && alert.status === 'active') {
    errors.push('Expiration timestamp is already in the past.');
  }

  if (alert.delivery.email || alert.delivery.telegram || alert.delivery.webhook) {
    const uncfg: string[] = [];
    if (alert.delivery.email) uncfg.push('Email');
    if (alert.delivery.telegram) uncfg.push('Telegram');
    if (alert.delivery.webhook) uncfg.push('Webhook');
    warnings.push(
      `${uncfg.join(', ')} selected, but external backend dispatch providers are not configured — local In-App/Sound/Desktop alerts still execute.`
    );
  }

  const leaves = collectConditionLeafList(alert.rootGroup);
  if (leaves.some((l) => l.evalTiming === 'intrabar' && ALERT_CONDITION_MAP[l.conditionId]?.category === 'structure')) {
    warnings.push(
      'Market structure (BOS/CHoCH/FVG/Sweep) uses strictly causal closed candles even when paired with intrabar conditions.'
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Parses either structured JSON alert blocks (`mevo-alert` fence) or natural-language alert prompts
 * into a validated, confirmation-gated AlertDraftProposal.
 * Explicitly flags unsupported conditions instead of fabricating them.
 */
export function buildAlertDraftProposalFromPrompt(params: {
  text: string;
  defaultSymbol: string;
  defaultMarket: MarketType;
  defaultTimeframe: Timeframe;
  lastPrice?: number | null;
  knownSymbols?: string[];
}): AlertDraftProposal | null {
  const { text, defaultSymbol, defaultMarket, defaultTimeframe, lastPrice, knownSymbols = [] } = params;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1) Try structured JSON block first if AI returned ```mevo-alert { ... } ```
  const fence = /```(?:mevo-alert|json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence && fence[1]) {
    try {
      const parsed = JSON.parse(fence[1]) as Partial<InstitutionalAlert> & {
        unsupportedClauses?: string[];
      };
      if (parsed && parsed.rootGroup && Array.isArray(parsed.rootGroup.children)) {
        const now = Date.now();
        const alert: InstitutionalAlert = {
          id: `alt_ai_${now.toString(36)}`,
          schemaVersion: 2,
          name: parsed.name || `AI Draft · ${parsed.target?.symbol || defaultSymbol}`,
          note: parsed.note || 'Generated via MEVO AI Alert Assistant (Pending Confirmation)',
          status: 'active',
          priority: (parsed.priority as AlertPriority) || 'medium',
          target: {
            mode: parsed.target?.mode || 'single',
            symbol: parsed.target?.symbol || defaultSymbol,
            marketType: parsed.target?.marketType || defaultMarket,
            symbols: parsed.target?.symbols,
            watchlistId: parsed.target?.watchlistId,
          },
          rootGroup: parsed.rootGroup,
          frequency: parsed.frequency || 'once',
          cooldownSeconds: parsed.cooldownSeconds ?? 60,
          maxTriggers: parsed.maxTriggers ?? 1,
          expiresAtMs: parsed.expiresAtMs ?? null,
          delivery: { ...DEFAULT_ALERT_DELIVERY, ...(parsed.delivery || {}) },
          createdAtMs: now,
          updatedAtMs: now,
          triggerCount: 0,
          sourceOrigin: 'ai_draft',
          runtimeState: {},
        };
        const validation = validateAlertDefinition(alert);
        return {
          id: `prop_${now.toString(36)}`,
          title: alert.name,
          rationale: formatConditionTree(alert.rootGroup, alert.target.symbol),
          alert,
          validation,
          unsupportedClauses: Array.isArray(parsed.unsupportedClauses) ? parsed.unsupportedClauses : [],
          status: 'pending_confirmation',
        };
      }
    } catch {
      // fall through to deterministic natural-language parser
    }
  }

  // 2) Deterministic natural-language parser for user alert requests
  const upper = trimmed.toUpperCase();
  const unsupportedClauses: string[] = [];

  // Flag explicitly unsupported external/non-OHLCV clauses honestly
  if (/twitter|tweet|news|headline|sentiment|whale wallet|on-chain|onchain|liquidation heatmap/i.test(trimmed)) {
    unsupportedClauses.push(
      'External social/news/on-chain feeds are not connected as real-time alert triggers in MEVO.'
    );
  }
  if (/orderbook imbalance|spoofing|level\s*2 imbalance|l2 imbalance/i.test(trimmed)) {
    unsupportedClauses.push(
      'Order-book L2 imbalance triggers require streaming depth persistence and are not available in Batch 7 rule conditions.'
    );
  }

  // Detect symbol
  let targetSymbol = defaultSymbol;
  for (const sym of knownSymbols) {
    if (new RegExp(`\\b${sym.toUpperCase()}\\b`).test(upper)) {
      targetSymbol = sym.toUpperCase();
      break;
    }
  }
  if (targetSymbol === defaultSymbol) {
    const symMatch = /\b([A-Z]{2,8}(?:USDT|FDUSD|USD_PERP|USDC))\b/.exec(upper);
    if (symMatch) targetSymbol = symMatch[1];
  }

  // Detect timeframe
  const tfMatch = /\b(1m|3m|5m|15m|30m|45m|1h|2h|4h|6h|8h|12h|1d|1w)\b/i.exec(trimmed);
  const tf = tfMatch ? normalizeTimeframe(tfMatch[1].toLowerCase()) : defaultTimeframe;

  const evalTiming = /intrabar|live tick|real-?time/i.test(trimmed) ? 'intrabar' : 'closed_bar';
  const operator: 'AND' | 'OR' = /\bor\b|\beither\b/i.test(trimmed) ? 'OR' : 'AND';
  const leaves: AlertConditionLeaf[] = [];

  // RSI clause
  const rsiMatch = /\brsi(?:\s*\(\s*(\d+)\s*\))?\s*(above|over|>|>=|cross(?:es)?\s+above|below|under|<|<=|cross(?:es)?\s+below)\s*(\d+(?:\.\d+)?)/i.exec(
    trimmed
  );
  if (rsiMatch) {
    const period = rsiMatch[1] ? Number(rsiMatch[1]) : 14;
    const dirRaw = rsiMatch[2].toLowerCase();
    const val = Number(rsiMatch[3]);
    const isCross = /cross/.test(dirRaw);
    const isBelow = /below|under|</.test(dirRaw);
    const cid: AlertConditionId = isCross
      ? isBelow
        ? 'rsi_cross_below'
        : 'rsi_cross_above'
      : isBelow
        ? 'rsi_below'
        : 'rsi_above';
    leaves.push(createConditionLeaf(cid, tf, { period, threshold: val, evalTiming }));
  }

  // VWAP clause
  if (/\bvwap\b/i.test(trimmed)) {
    const isBelow = /below|under|cross(?:es)?\s+below/i.test(trimmed);
    const isCross = /cross/i.test(trimmed);
    const cid: AlertConditionId = isCross
      ? isBelow
        ? 'vwap_cross_below'
        : 'vwap_cross_above'
      : isBelow
        ? 'vwap_below'
        : 'vwap_above';
    leaves.push(createConditionLeaf(cid, tf, { evalTiming }));
  }

  // EMA cross clause
  const emaCrossMatch = /\bema\s*\(?(\d+)\)?\s*(?:and|\/|x|cross(?:es)?\s*(above|below|over|under))\s*ema\s*\(?(\d+)\)?/i.exec(
    trimmed
  );
  if (emaCrossMatch) {
    const p1 = Number(emaCrossMatch[1]);
    const p2 = Number(emaCrossMatch[3]);
    const fast = Math.min(p1, p2);
    const slow = Math.max(p1, p2);
    const isBelow = /below|under/i.test(emaCrossMatch[2] || '');
    leaves.push(
      createConditionLeaf(isBelow ? 'ema_cross_below' : 'ema_cross_above', tf, {
        fastPeriod: fast,
        slowPeriod: slow,
        evalTiming,
      })
    );
  }

  // Market structure BOS / CHoCH / Sweep
  if (/\bbos\b|break of structure/i.test(trimmed)) {
    const bear = /bearish|down|short/i.test(trimmed);
    leaves.push(createConditionLeaf(bear ? 'bos_bearish' : 'bos_bullish', tf, { evalTiming: 'closed_bar' }));
  }
  if (/\bchoch\b|change of character/i.test(trimmed)) {
    const bear = /bearish|down|short/i.test(trimmed);
    leaves.push(createConditionLeaf(bear ? 'choch_bearish' : 'choch_bullish', tf, { evalTiming: 'closed_bar' }));
  }
  if (/liquidity\s*sweep|stop\s*hunt|sweep/i.test(trimmed)) {
    const highSweep = /high|resistance|top|bear/i.test(trimmed);
    leaves.push(
      createConditionLeaf(highSweep ? 'liquidity_sweep_high' : 'liquidity_sweep_low', tf, {
        evalTiming: 'closed_bar',
      })
    );
  }

  // Volume spike / Relative volume
  const volMatch = /(?:volume|vol|relvol)\s*(?:above|spike|>|>=|over)?\s*(\d+(?:\.\d+)?)\s*(?:x|×|times)?/i.exec(trimmed);
  if (volMatch) {
    const mult = Number(volMatch[1]);
    if (Number.isFinite(mult) && mult > 0) {
      leaves.push(createConditionLeaf('volume_spike_mult', tf, { multiplier: mult, period: 20, evalTiming }));
    }
  }

  // Price threshold clause
  const priceMatch =
    /(?:price|above|below|breaks?|cross(?:es)?\s+(?:above|below))\s*(?:above|below|over|under|at|>=|<=|>|<)?\s*\$?\s*(\d[\d,]*(?:\.\d+)?)/i.exec(
      trimmed
    );
  if (priceMatch && leaves.length === 0) {
    const rawNum = Number(priceMatch[1].replace(/,/g, ''));
    if (Number.isFinite(rawNum) && rawNum > 0) {
      const below = /below|under|drop|falls?\s+under|<=/i.test(trimmed);
      leaves.push(
        createConditionLeaf(below ? 'price_cross_below' : 'price_cross_above', tf, {
          threshold: rawNum,
          evalTiming,
        })
      );
    }
  }

  // Fallback price watch level if user simply asked to watch/alert without exact numbers
  if (leaves.length === 0 && lastPrice != null && lastPrice > 0) {
    const below = /below|down|support|drop/i.test(trimmed);
    const px = Number((lastPrice * (below ? 0.995 : 1.005)).toPrecision(6));
    leaves.push(
      createConditionLeaf(below ? 'price_cross_below' : 'price_cross_above', tf, {
        threshold: px,
        evalTiming: 'intrabar',
      })
    );
  }

  if (leaves.length === 0) return null;

  const now = Date.now();
  const rootGroup = createConditionGroup(operator, leaves);
  const summary = formatConditionTree(rootGroup, targetSymbol);
  const priority: AlertPriority = /critical|urgent/i.test(trimmed)
    ? 'critical'
    : /high/i.test(trimmed)
      ? 'high'
      : 'medium';

  const alert: InstitutionalAlert = {
    id: `alt_ai_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    schemaVersion: 2,
    name: `AI: ${targetSymbol} · ${leaves.map((l) => ALERT_CONDITION_MAP[l.conditionId]?.shortLabel || l.conditionId).join(' & ')}`,
    note: `Drafted from prompt: "${trimmed.slice(0, 120)}"`,
    status: 'active',
    priority,
    target: {
      mode: 'single',
      symbol: targetSymbol,
      marketType: defaultMarket,
    },
    rootGroup,
    frequency: /repeat|every|recurring/i.test(trimmed) ? 'every_bar_close' : 'once',
    cooldownSeconds: 60,
    maxTriggers: /repeat|every|recurring/i.test(trimmed) ? null : 1,
    expiresAtMs: null,
    delivery: { ...DEFAULT_ALERT_DELIVERY },
    createdAtMs: now,
    updatedAtMs: now,
    triggerCount: 0,
    sourceOrigin: 'ai_draft',
    runtimeState: {},
  };

  const validation = validateAlertDefinition(alert);
  if (unsupportedClauses.length) {
    validation.warnings.push(...unsupportedClauses);
    validation.unsupportedRequested = unsupportedClauses;
  }

  return {
    id: `prop_${now.toString(36)}`,
    title: alert.name,
    rationale: summary,
    alert,
    validation,
    unsupportedClauses,
    status: 'pending_confirmation',
  };
}

export function listSupportedConditionIds(): AlertConditionId[] {
  return ALERT_CONDITION_CATALOG.map((c) => c.id);
}
