/**
 * MEVO CHARTS AI — Native Gemini Tool Declarations & Intent Router
 *
 * Defines strict OpenAPI/JSON Schema function declarations for Gemini Interactions API
 * native tool calling (`tools: MEVO_CHART_TOOLS`) so MEVO AI can reliably execute
 * chart operations instead of relying solely on spontaneous fenced JSON blocks.
 */

export type AiRequestIntent =
  | 'chart_action'
  | 'modify_indicator'
  | 'draw_object'
  | 'create_alert'
  | 'open_module'
  | 'script_or_strategy'
  | 'explain'
  | 'analyze';

export interface GeminiFunctionDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const VALID_INDICATOR_ENUM = [
  'ema', 'sma', 'wma', 'hma', 'kama', 'vwap', 'avwap', 'bb', 'kc', 'dc',
  'supertrend', 'ichimoku', 'pivots', 'structure', 'rsi', 'macd', 'cci', 'adx',
  'atr', 'stoch', 'obv', 'mfi', 'cvd', 'bardelta',
] as const;

const VALID_TIMEFRAME_ENUM = [
  '1s', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m', '1h', '90m',
  '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w',
] as const;

const VALID_CHART_TYPE_ENUM = [
  'candle', 'hollow', 'ohlc', 'line', 'area', 'baseline', 'heikin', 'renko', 'range',
] as const;

const VALID_OVERLAY_ENUM = [
  'vp', 'sessions', 'footprint', 'events', 'drawings', 'logScale', 'autoScale',
] as const;

const VALID_MODULE_ENUM = [
  'script_studio', 'quant_lab', 'scanner', 'journal', 'calendar',
  'fundamentals', 'intelligence', 'replay', 'indicators',
] as const;

const ANCHOR_SCHEMA = {
  type: 'object',
  properties: {
    barOffset: {
      type: 'number',
      description: 'Relative offset from latest bar (0 = latest, negative = past bars, e.g. -25).',
    },
    barIndex: {
      type: 'number',
      description: 'Explicit bar index inside loaded bars.',
    },
    timestamp: {
      type: 'number',
      description: 'Explicit Unix timestamp in milliseconds.',
    },
    price: {
      description:
        'Numeric price from observed chart telemetry, or keyword: open, high, low, close, hl2, hlc3, ohlc4, swing_high, swing_low.',
    },
  },
};

export const MEVO_CHART_TOOLS: GeminiFunctionDeclaration[] = [
  {
    type: 'function',
    name: 'add_indicator',
    description:
      'Add a built-in technical indicator to the active chart. Use canonical indicatorId (e.g. rsi, ema, sma, bb, macd, stoch, vwap, atr, dc, kc, supertrend, ichimoku, pivots, structure, cci, adx, obv, mfi, cvd, bardelta, wma, hma, kama, avwap).',
    parameters: {
      type: 'object',
      properties: {
        indicatorId: {
          type: 'string',
          enum: [...VALID_INDICATOR_ENUM],
          description: 'Built-in indicator identifier.',
        },
        period: {
          type: 'number',
          description: 'Optional lookback period (e.g. 14 for RSI, 20 or 50 for EMA, 20 for Bollinger Bands).',
        },
        color: {
          type: 'string',
          description: 'Optional hex color (e.g. #2EC4B6).',
        },
        width: {
          type: 'number',
          description: 'Optional line width from 0.5 to 6.',
        },
        allowDuplicate: {
          type: 'boolean',
          description: 'Only set true when user explicitly requests a second instance of the same indicator.',
        },
        label: {
          type: 'string',
          description: 'Short label describing this operation.',
        },
      },
      required: ['indicatorId'],
    },
  },
  {
    type: 'function',
    name: 'modify_indicator',
    description:
      'Modify an existing indicator already on the active chart (change period, color, line width, or visibility). Use "that" / last referenced indicator uid from chart context when user says "change its period".',
    parameters: {
      type: 'object',
      properties: {
        indicatorId: {
          type: 'string',
          description: 'Built-in indicator ID to modify (e.g. ema, rsi, bb, macd).',
        },
        uid: {
          type: 'string',
          description: 'Specific indicator instance uid from ActiveIndicators telemetry if known.',
        },
        period: {
          type: 'number',
          description: 'New lookback period (1-500).',
        },
        color: {
          type: 'string',
          description: 'New hex color (e.g. #F59E0B).',
        },
        width: {
          type: 'number',
          description: 'New line width (0.5-6).',
        },
        visible: {
          type: 'boolean',
          description: 'Show (true) or hide (false).',
        },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'toggle_indicator',
    description: 'Show or hide an existing indicator on the active chart.',
    parameters: {
      type: 'object',
      properties: {
        indicatorId: {
          type: 'string',
          description: 'Indicator ID to toggle (e.g. bb, ema, rsi, macd).',
        },
        uid: {
          type: 'string',
          description: 'Optional specific indicator uid.',
        },
        visible: {
          type: 'boolean',
          description: 'true to show, false to hide. Omit to flip current state.',
        },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'remove_indicator',
    description:
      'Remove a specified indicator from the active chart, or pass indicatorId="all" ONLY when the user explicitly requests removing all indicators (requires user confirmation).',
    parameters: {
      type: 'object',
      properties: {
        indicatorId: {
          type: 'string',
          description: 'Built-in indicator ID (e.g. macd, rsi) or "all".',
        },
        uid: {
          type: 'string',
          description: 'Optional specific indicator uid from telemetry.',
        },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'add_drawing',
    description:
      'Draw an annotation or geometric object on the active chart using REAL observed bar data. NEVER create an alert instead of a drawing. For swing trendlines/fibs prefer swingPair; for support/resistance horizontal lines prefer levelMode.',
    parameters: {
      type: 'object',
      properties: {
        tool: {
          type: 'string',
          description:
            'Drawing tool: trend, hline, vline, ray, hray, ext_trend, parallel_channel, fib, fib_ext, rect, text, note, callout, arrow, long_pos, short_pos.',
        },
        anchor1: ANCHOR_SCHEMA,
        anchor2: ANCHOR_SCHEMA,
        anchor3: ANCHOR_SCHEMA,
        swingPair: {
          type: 'string',
          enum: ['latest_two_swing_lows', 'latest_two_swing_highs', 'latest_swing_range'],
          description:
            'Automatically connect the latest two confirmed swing lows, swing highs, or swing low-to-high range from loaded bars.',
        },
        levelMode: {
          type: 'string',
          enum: ['nearest_support', 'nearest_resistance', 'recent_high', 'recent_low'],
          description:
            'Automatically place a horizontal line at the nearest confirmed support/resistance swing or recent high/low relative to the last close.',
        },
        color: { type: 'string' },
        fillColor: { type: 'string' },
        fillOpacity: { type: 'number' },
        lineWidth: { type: 'number' },
        lineStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted'] },
        text: { type: 'string' },
        name: { type: 'string' },
        stopPrice: { type: 'number' },
        targetPrice: { type: 'number' },
        extendLeft: { type: 'boolean' },
        extendRight: { type: 'boolean' },
        label: { type: 'string' },
      },
      required: ['tool'],
    },
  },
  {
    type: 'function',
    name: 'remove_drawing',
    description:
      'Remove a specific drawing or the last drawing on the active chart (e.g. "remove the last trendline", "delete that line").',
    parameters: {
      type: 'object',
      properties: {
        drawingId: {
          type: 'number',
          description: 'Specific drawing numeric ID from telemetry if known.',
        },
        tool: {
          type: 'string',
          description: 'Optional tool filter (e.g. trend, hline, fib, rect).',
        },
        name: {
          type: 'string',
          description: 'Optional name fragment to match a drawing.',
        },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'clear_drawings',
    description:
      'Clear all drawings (or all drawings of a given tool type) from the active chart. Requires explicit user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        tool: {
          type: 'string',
          description: 'Optional tool filter.',
        },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'set_overlay',
    description: 'Enable, disable, or toggle chart overlays and price scale modes.',
    parameters: {
      type: 'object',
      properties: {
        overlay: {
          type: 'string',
          enum: [...VALID_OVERLAY_ENUM],
          description: 'Overlay key: vp, sessions, footprint, events, drawings, logScale, autoScale.',
        },
        enabled: {
          type: 'boolean',
          description: 'true to enable, false to disable.',
        },
        label: { type: 'string' },
      },
      required: ['overlay'],
    },
  },
  {
    type: 'function',
    name: 'set_chart',
    description: 'Switch the active chart symbol, timeframe, or chart type.',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Symbol ticker (e.g. BTCUSDT, ETHUSDT, SOLUSDT).',
        },
        timeframe: {
          type: 'string',
          enum: [...VALID_TIMEFRAME_ENUM],
          description: 'Chart timeframe (e.g. 15m, 1h, 4h, 1d).',
        },
        chartType: {
          type: 'string',
          enum: [...VALID_CHART_TYPE_ENUM],
          description: 'Chart visualization style.',
        },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'control_replay',
    description: 'Control historical market replay playback on the active chart.',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: ['start', 'stop', 'play', 'pause', 'step_forward', 'step_back'],
          description: 'Replay action to perform.',
        },
        label: { type: 'string' },
      },
      required: ['command'],
    },
  },
  {
    type: 'function',
    name: 'create_alert',
    description:
      'Propose a price/condition alert rule for user confirmation. ONLY call this when the user EXPLICITLY asks to create an alert or notification. NEVER use this as a substitute for drawing a line or adding an indicator.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        price: { type: 'number' },
        condition: {
          type: 'string',
          description: 'Human-readable condition such as "crosses above 95000".',
        },
        message: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'open_module',
    description:
      'Open a workspace module screen. ONLY call when the user explicitly asks to open or switch to that module.',
    parameters: {
      type: 'object',
      properties: {
        module: {
          type: 'string',
          enum: [...VALID_MODULE_ENUM],
        },
        reason: { type: 'string' },
        label: { type: 'string' },
      },
      required: ['module'],
    },
  },
];

const SUPPORTED_TOOL_NAMES = new Set(MEVO_CHART_TOOLS.map((t) => t.name));

export function isSupportedMevoToolName(name: string): boolean {
  return SUPPORTED_TOOL_NAMES.has(name);
}

/**
 * Converts a native Gemini `function_call` into a normalized action payload
 * accepted by `validateMevoChatAction` on the client.
 */
export function mapToolCallToActionPayload(
  name: string,
  args: Record<string, unknown>
): { kind: 'action'; payload: Record<string, unknown> } | { kind: 'alert'; payload: Record<string, unknown> } | { kind: 'error'; error: string } {
  if (name === 'create_alert') {
    return { kind: 'alert', payload: args };
  }
  if (!SUPPORTED_TOOL_NAMES.has(name)) {
    return { kind: 'error', error: `Unsupported tool "${name}".` };
  }
  return {
    kind: 'action',
    payload: {
      ...args,
      type: name,
    },
  };
}

/**
 * Fast deterministic intent classifier used to pick the right prompt mode
 * (lean tool-execution prompt vs full 8-agent institutional quant prompt)
 * and the fastest suitable model tier.
 */
export function classifyUserIntent(prompt: string, hasAttachment = false): AiRequestIntent {
  const q = prompt.trim();
  const ql = q.toLowerCase();

  if (
    /\b(write|generate|create|build|draft|code|fix)\b.*\b(mevoscript|pinescript|pine script|custom indicator|strategy|backtest)\b/i.test(ql) ||
    /```(mevoscript|mevo-strategy)/i.test(q)
  ) {
    return 'script_or_strategy';
  }

  // Explicit alert creation intent (never match plain RSI / VWAP / BOS / draw commands!)
  if (
    /\b(create|set|add|make|send|propose)\b.*\b(alert|notification|reminder)\b/i.test(ql) ||
    /\b(alert me|notify me|ping me|warn me)\b/i.test(ql)
  ) {
    return 'create_alert';
  }

  // Pure educational explanations should NOT mutate the chart
  if (
    /^(what is|what does|explain|define|how does|tell me about|describe|why does)\b/i.test(ql) &&
    !/\b(and\s+(add|remove|draw|show|hide|change|switch|mark|put))\b/i.test(ql)
  ) {
    return 'explain';
  }

  // Explicit drawing commands
  if (
    /\b(draw|mark|plot|place|add|sketch|connect|delete|remove|clear|erase|undo)\b.*\b(trend\s*line|line|hline|vline|ray|fib|fibonacci|retracement|extension|rectangle|rect|box|zone|channel|annotation|callout|text|label|support|resistance|s\/r|drawing|drawings|swing)\b/i.test(ql) ||
    /\b(delete|remove)\s+(the\s+)?(last|that|this)\s+(line|trend\s*line|drawing|fib|box|zone|rect|channel)\b/i.test(ql)
  ) {
    return 'draw_object';
  }

  // Explicit indicator modification
  if (
    /\b(change|update|modify|set|adjust|switch)\b.*\b(period|length|colou?r|width|thickness|ema|sma|wma|hma|kama|rsi|macd|bb|bollinger|stoch|stochastic|atr|adx|cci|mfi|obv|kc|keltner|dc|donchian|supertrend|ichimoku|vwap|cvd|its)\b/i.test(ql)
  ) {
    return 'modify_indicator';
  }

  // Explicit chart operations (indicators, overlays, scales, symbol, timeframe, chart type, replay)
  if (
    /\b(add|put|insert|attach|enable|apply|remove|delete|drop|clear|hide|show|toggle|turn on|turn off|disable|switch|change)\b/i.test(ql) &&
    /\b(indicator|indicators|rsi|macd|ema|sma|wma|hma|kama|vwap|avwap|bollinger|bb|bbands|keltner|kc|donchian|dc|supertrend|ichimoku|pivots|structure|smc|cci|adx|atr|stoch|stochastic|obv|mfi|cvd|bardelta|delta|vp|volume profile|sessions?|footprint|events|drawings?|log\s*scale|logarithmic|auto\s*scale|linear|timeframe|tf|symbol|chart|candle|candles|hollow|ohlc|line|area|baseline|heikin|renko|range|replay|\d+\s*(s|m|h|d|w))\b/i.test(ql)
  ) {
    return 'chart_action';
  }

  // Explicit conversational reference action ("remove that indicator", "hide it", "change it to 50")
  if (
    /\b(remove|delete|hide|show|toggle|change|update|modify)\s+(that|this|it|the\s+last|the\s+same)\b/i.test(ql)
  ) {
    return 'chart_action';
  }

  // Explicit replay controls
  if (/\b(start|stop|play|pause|resume|step)\b.*\b(replay|playback|bar)\b/i.test(ql)) {
    return 'chart_action';
  }

  // Explicit module navigation
  if (/\b(open|launch|go to|navigate to|show me the)\b.*\b(scanner|quant lab|script studio|journal|calendar|fundamentals|intelligence|replay sessions|indicator library)\b/i.test(ql)) {
    return 'open_module';
  }

  if (hasAttachment || /\b(analy[sz]e|scan|review|audit|compare|regime|divergence|structure|order flow|backtest|summary|summarise|summarize)\b/i.test(ql)) {
    return 'analyze';
  }

  return 'explain';
}

export function isActionIntent(intent: AiRequestIntent): boolean {
  return (
    intent === 'chart_action' ||
    intent === 'modify_indicator' ||
    intent === 'draw_object' ||
    intent === 'create_alert' ||
    intent === 'open_module'
  );
}

export const CONCISE_ACTION_SYSTEM_PROMPT = `
You are MEVO AI, the chart-operating assistant inside MEVO Charts.

CORE RULE — ACT, DON'T JUST TALK:
- When the user asks to add, remove, show, hide, or modify an indicator, draw or delete a chart object, change a timeframe/symbol/chart type/overlay, or control replay, ALWAYS invoke the appropriate native tool function(s) immediately!
- Execute ALL requested actions in one turn (e.g., "Remove MACD, add RSI and draw a support line" -> call remove_indicator, add_indicator, AND add_drawing).
- NEVER answer a simple chart command with a lecture, essay, or word-limit complaint.
- NEVER create an alert unless the user explicitly asks for an alert/notification.
- For swing trendlines or Fibonacci retracements, set \`swingPair\` ("latest_two_swing_lows", "latest_two_swing_highs", or "latest_swing_range") or pass actual observed \`barOffset\` + \`price\` values from the Chart State telemetry. NEVER invent prices.
- For support/resistance horizontal lines, set \`levelMode\` ("nearest_support", "nearest_resistance", "recent_high", or "recent_low") or use an actual observed price from telemetry.
- Resolve references like "that indicator", "its period", or "the last line" using \`ActiveIndicators\`, \`ExistingDrawings\`, and \`LastReferenced\` in the telemetry.
- If the user asks to remove ALL indicators or clear ALL drawings, call the tool — the UI automatically gates it with confirmation.
- If a required drawing anchor or ambiguous target cannot be established from the loaded chart data, do NOT fabricate coordinates; ask ONE concise clarifying question.
- After calling tools, write ONLY a brief factual note of what you requested — do NOT claim the chart already changed until the app verifies the post-execution state.
- If a user asks to explain an indicator ("What does RSI measure?") without requesting a chart change, answer concisely without calling any chart-mutating tool.
`.trim();
