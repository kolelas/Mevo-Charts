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
  'candle', 'hollow', 'ohlc', 'hl', 'line', 'line-markers', 'step', 'area',
  'baseline', 'heikin', 'renko', 'range', 'linebreak', 'kagi', 'pnf',
] as const;

const VALID_OVERLAY_ENUM = [
  'vp', 'sessions', 'footprint', 'events', 'drawings', 'logScale', 'autoScale',
] as const;

export const VALID_MODULE_ENUM = [
  'script_studio', 'quant_lab', 'scanner', 'journal', 'calendar',
  'fundamentals', 'intelligence', 'replay', 'indicators', 'knowledge_centre',
  'alerts', 'workspace', 'settings',
] as const;

export const EXPLICIT_OPEN_MODULE_RE =
  /\b(?:open|launch|go\s+to|navigate\s+to|switch\s+to)\s+(?:the\s+|my\s+)?(?:(?:market\s+)?scanner|quant\s*lab|(?:mevo\s+)?script\s*studio|(?:trading\s+)?journal|(?:economic\s+|macro\s+)?calendar|fundamentals|intelligence(?:\s+hub)?|alerts?(?:\s+panel)?|workspaces?(?:\s+manager)?|(?:workspace\s+|global\s+)?settings|replay(?:\s+sessions)?|indicator\s+library|knowledge\s*cent(?:re|er))\b|\bshow\s+(?:me\s+)?(?:the\s+)?saved\s+replay\s+sessions?\b/i;

const NEGATED_OPEN_MODULE_RE =
  /\b(?:without\s+(?:opening|launching|switching\s+to|navigating\s+to)|don'?t\s+(?:open|launch|switch\s+to|navigate\s+to)|do\s+not\s+(?:open|launch|switch\s+to|navigate\s+to)|never\s+open)\b/i;

const QUESTION_ABOUT_OPEN_MODULE_RE =
  /^(?:what\s+(?:happens|would\s+happen|is|are|does)|how\s+(?:do|does|to)|explain|describe|tell\s+me\s+about|why\s+(?:do|does|is|are|would))\b/i;

export function isExplicitModuleNavigationRequest(prompt: string): boolean {
  const q = prompt.trim();
  if (!q) return false;
  if (NEGATED_OPEN_MODULE_RE.test(q)) return false;
  if (QUESTION_ABOUT_OPEN_MODULE_RE.test(q)) return false;
  return EXPLICIT_OPEN_MODULE_RE.test(q);
}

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
    name: 'inspect_chart_state',
    description:
      'Read-only tool that returns the live chart state (symbol, timeframe, chart type, active indicators with exact uid/period/visible/custom script names, active drawings with id/tool/anchors, overlays, and latest bar summary). Call BEFORE modifying or removing ambiguous objects or when summarizing live chart configuration.',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'indicators', 'drawings', 'market', 'overlays'],
          description: 'Which portion of the live chart state to inspect. Defaults to "all".',
        },
        filterName: {
          type: 'string',
          description: 'Optional indicator name/id or drawing tool filter.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'query_knowledge_centre',
    description:
      'Read-only tool that searches MEVO Charts Knowledge Centre (10 domains including terminal_architecture and verified MEVO indicator/drawing formulas) for definitions, formulas, architecture specs, and authoritative citations.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Technical question, indicator name, formula, architecture detail, or structure concept to look up.',
        },
        domains: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'technical_analysis',
              'indicators',
              'market_structure',
              'price_action',
              'drawings',
              'volume_order_flow',
              'quantitative_research',
              'multi_timeframe',
              'strategy_research',
              'terminal_architecture',
            ],
          },
          description: 'Optional domain filter.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'query_historical_datasets',
    description:
      'Read-only tool that lists locally persisted historical datasets (OHLCV klines and aggTrades), provenance, coverage, quality flags, missing bars, checksums, and incomplete import jobs.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Optional symbol filter (e.g. BTCUSDT).' },
        marketType: { type: 'string', enum: ['spot', 'usdm', 'coinm'] },
        timeframe: { type: 'string', enum: [...VALID_TIMEFRAME_ENUM] },
        excludeSynthetic: { type: 'boolean', description: 'Exclude synthetic fixtures.' },
      },
    },
  },
  {
    type: 'function',
    name: 'detect_candle_patterns',
    description:
      'Read-only causal candlestick pattern scanner on active chart bars or a persisted dataset (no lookahead).',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
        patternKey: { type: 'string', description: 'Optional pattern key filter (e.g. engulfing, doji, hammer).' },
        maxResults: { type: 'number', description: 'Max recent detections to return (1-25).' },
      },
    },
  },
  {
    type: 'function',
    name: 'detect_chart_patterns',
    description:
      'Read-only causal chart formation detector (head & shoulders, double tops/bottoms, triangles, wedges, flags, channels, ranges) with invalidation levels.',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
        patternType: { type: 'string', description: 'Optional chart pattern filter.' },
        maxResults: { type: 'number', description: 'Max formations to return (1-20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'inspect_market_structure',
    description:
      'Read-only market structure analyzer returning BOS/CHoCH/MSS, liquidity pools, sweeps, flipped blocks, supply/demand zones, and premium/discount map under a chosen convention.',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
        convention: {
          type: 'string',
          enum: ['smc_close_break', 'ict_wick_or_close', 'dow_swing_break'],
          description: 'Structure definition convention.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'inspect_market_regime',
    description:
      'Read-only multi-method causal market regime classifier across 12 directional, volatility, momentum, and transition regimes.',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
      },
    },
  },
  {
    type: 'function',
    name: 'search_historical_analogues',
    description:
      'Read-only unbiased historical analogue matcher returning matching past setups, aggregate forward outcome distributions (including failures), and regime concentration.',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
        candlePatternKey: { type: 'string' },
        chartPatternType: { type: 'string' },
        regime: { type: 'string' },
        closeAboveBbUpper: { type: 'boolean' },
        closeBelowBbLower: { type: 'boolean' },
        rsiFalling: { type: 'boolean' },
        rsiRising: { type: 'boolean' },
        rsiMin: { type: 'number' },
        rsiMax: { type: 'number' },
        volumeRising: { type: 'boolean' },
        structureEventType: { type: 'string', enum: ['BOS', 'CHoCH', 'MSS', 'FALSE_BREAKOUT'] },
        expectedDirection: { type: 'string', enum: ['BULLISH', 'BEARISH', 'NEUTRAL'] },
        maxResults: { type: 'number' },
      },
    },
  },
  {
    type: 'function',
    name: 'evaluate_signal_history',
    description:
      'Read-only statistical signal evaluation using exact two-sided Student t-test p-values, purged chronological splits, regime baselines, and honest evidence ratings (no fabricated probabilities).',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
        patternKey: { type: 'string', description: 'Optional candle pattern key to evaluate.' },
        direction: { type: 'string', enum: ['BULLISH', 'BEARISH'] },
        horizonBars: { type: 'number', enum: [1, 3, 5, 10, 20] },
      },
    },
  },
  {
    type: 'function',
    name: 'build_strategy_research',
    description:
      'Read-only offline strategy research builder supporting 20 MEVO strategy families. Compiles verified MEVO Script v1.0, simulates historical backtest vs Buy & Hold, runs walk-forward and Monte Carlo when sample allows. Does NOT execute live orders or MQL5.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Natural language strategy description.' },
        datasetId: { type: 'string', description: 'Optional persisted dataset ID.' },
        structuredSpec: {
          type: 'object',
          description: 'Optional validated strategy spec object with family, directionMode, periods, stopLossType/Value, takeProfitType/Value.',
        },
        startingCapital: { type: 'number' },
      },
      required: ['prompt'],
    },
  },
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
      'Remove a specified indicator from the active chart, or pass indicatorId="all" ONLY when the user explicitly requests removing all indicators (requires user confirmation). For custom scripts, indicatorId or name can be the custom script title (e.g. "10am Open Key Levels") or pass uid.',
    parameters: {
      type: 'object',
      properties: {
        indicatorId: {
          type: 'string',
          description: 'Built-in indicator ID (e.g. macd, rsi), custom script name (e.g. "10am Open Key Levels"), or "all".',
        },
        name: {
          type: 'string',
          description: 'Name of the indicator or custom script to remove.',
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
      'Draw any of the 82 implemented MEVO drawing tools (DRAWING_TOOL_CATALOG) on the active chart using REAL observed bar data — including trend, ray, hline, vline, parallel_channel, fib, fib_proj, fib_ext, gann_fan, gann_box, pitchfork, schiff_pitchfork, mod_schiff_pitchfork, elliott_impulse, elliott_correction, xabcd_pattern, head_shoulders, anchored_vwap, fixed_range_vp, anchored_vp, rect, table, text, note, callout, arrow, long_pos, short_pos. NEVER create an alert instead of a drawing.',
    parameters: {
      type: 'object',
      properties: {
        tool: {
          type: 'string',
          description:
            'Canonical drawing tool ID from the 82 implemented MEVO DRAWING_TOOL_CATALOG tools.',
        },
        anchor1: ANCHOR_SCHEMA,
        anchor2: ANCHOR_SCHEMA,
        anchor3: ANCHOR_SCHEMA,
        points: {
          type: 'array',
          items: ANCHOR_SCHEMA,
          description:
            'Optional ordered anchor array (up to 7 points) for multi-anchor tools such as pitchfork, fib_proj, triangle, elliott_impulse, xabcd_pattern, head_shoulders, and three_drives_pattern.',
        },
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
    description:
      'Control historical market replay playback on the active chart. Validated commands only; seek_timestamp must lie within loaded coverage (never clamped) and set_speed must use supported preset intervalMs values (2000, 850, 420, 210, 90, 45). Historical simulation only — never places broker orders.',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: [
            'start',
            'stop',
            'play',
            'pause',
            'step_forward',
            'step_back',
            'jump_start',
            'jump_end',
            'jump_previous_session',
            'jump_next_session',
            'step_multiple',
            'seek_timestamp',
            'set_speed',
          ],
          description: 'Replay action to perform.',
        },
        timestampMs: {
          type: 'number',
          description: 'Target Unix timestamp in milliseconds for seek_timestamp (must be inside loaded coverage).',
        },
        speedMs: {
          type: 'number',
          enum: [2000, 850, 420, 210, 90, 45],
          description: 'Playback interval in ms per bar for set_speed (0.2x=2000, 0.5x=850, 1x=420, 2x=210, 5x=90, 10x=45).',
        },
        stepBars: {
          type: 'number',
          description: 'Non-zero integer bar delta for step_multiple (bounded -500..500).',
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
      'Open an existing workspace module screen (script_studio, quant_lab, scanner, journal, calendar, fundamentals, intelligence, replay, indicators, knowledge_centre, alerts, workspace, settings). ONLY call when the user explicitly asks to open or switch to that destination.',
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
  {
    type: 'function',
    name: 'ask_clarification',
    description:
      'Ask the user a concise clarifying question when an instruction is ambiguous (e.g. multiple indicators or drawings match, or direction is unspecified) with structured options for the user to select.',
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'Short clarifying question (e.g. "Which indicator should I remove: RSI or 10am Open Key Levels?").',
        },
        operation: {
          type: 'string',
          enum: [
            'remove_indicator',
            'modify_indicator',
            'toggle_indicator',
            'remove_drawing',
            'add_drawing',
            'general',
          ],
          description: 'The target chart operation.',
        },
        candidates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              uid: { type: 'string' },
              id: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              color: { type: 'string' },
              drawingId: { type: 'number' },
            },
            required: ['name'],
          },
          description: 'Candidate options the user can choose from (e.g. ["RSI", "10am Open Key Levels"]).',
        },
        pendingParameters: {
          type: 'object',
          description: 'Preserved parameters (e.g. period, color, width) to apply once the user selects a candidate.',
        },
      },
    required: ['question'],
    },
  },
  // ---- Batch 4.4A Full-Terminal Read-Only Tools ----
  {
    type: 'function',
    name: 'inspect_alerts',
    description:
      'Read-only tool inspecting saved alerts, trigger history, unread notifications, and all 53 supported ALERT_CONDITION_CATALOG condition IDs.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional alert status filter (active, paused, triggered, expired, cancelled).' },
        symbol: { type: 'string', description: 'Optional symbol filter.' },
        conditionQuery: { type: 'string', description: 'Optional filter over the 53 supported condition types.' },
      },
    },
  },
  {
    type: 'function',
    name: 'inspect_scanner_state',
    description:
      'Read-only tool inspecting Market Scanner built-in templates (10), saved scans, ranking profiles, watchlists, recent scan history, and METRIC_CATALOG fields.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Optional METRIC_CATALOG category filter.' },
      },
    },
  },
  {
    type: 'function',
    name: 'run_market_scanner',
    description:
      'Read-only bounded multi-symbol scan execution (max 40 symbols) using the real MarketScannerEngine.runScan() pipeline against the connected MarketDataAdapter, watchlists, and saved/built-in templates. Reports unresolved symbols, data provenance, and cancellation honestly without fabricating prices.',
    parameters: {
      type: 'object',
      properties: {
        templateId: { type: 'string', description: 'Optional built-in or saved scan template ID.' },
        symbols: { type: 'array', items: { type: 'string' }, description: 'Optional explicit symbol list (capped at 40).' },
        watchlistId: { type: 'string', description: 'Optional saved watchlist ID to scan.' },
        timeframe: { type: 'string', enum: [...VALID_TIMEFRAME_ENUM], description: 'Optional timeframe override.' },
        maxSymbols: { type: 'number', description: 'Maximum symbols to evaluate (1-40).' },
      },
    },
  },
  {
    type: 'function',
    name: 'discover_instruments',
    description:
      'Read-only instrument discovery across MEVO Market Data catalog returning asset class, exchange, currency, supported timeframes, freshness, and source tier.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Ticker or name search query.' },
        assetClass: { type: 'string', description: 'Optional asset class filter (crypto, forex, equity, commodity).' },
        limit: { type: 'number', description: 'Max instruments to return (1-40).' },
      },
    },
  },
  {
    type: 'function',
    name: 'query_journal',
    description:
      'Read-only Trading Journal query backed by JournalFilterState and filterAndSortJournalTrades(). Supports full filtering (search, symbol, strategy, setup, regime, direction, outcome, timeframe, tag, classifications, statuses, dateFrom, dateTo, maxResults) and standalone note filtering. Always separates hypothetical replay analytics from actual/manual entries and computes analytics strictly on filtered records.',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string' },
        symbol: { type: 'string' },
        strategy: { type: 'string' },
        setup: { type: 'string' },
        regime: { type: 'string' },
        direction: { type: 'string', enum: ['ALL', 'long', 'short'] },
        outcome: { type: 'string', enum: ['ALL', 'win', 'loss', 'break_even', 'open', 'cancelled'] },
        timeframe: { type: 'string', enum: ['ALL', ...VALID_TIMEFRAME_ENUM] },
        tag: { type: 'string' },
        classifications: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['actual_imported', 'manual_historical', 'hypothetical_replay', 'research_observation'],
          },
        },
        statuses: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['planned', 'open', 'partially_closed', 'closed', 'cancelled'],
          },
        },
        includeHypothetical: { type: 'boolean' },
        dateFrom: { type: 'string', description: 'ISO date lower bound (YYYY-MM-DD).' },
        dateTo: { type: 'string', description: 'ISO date upper bound (YYYY-MM-DD).' },
        noteCategory: { type: 'string' },
        maxResults: { type: 'number', description: 'Maximum trades/notes to return (1-50).' },
      },
    },
  },
  {
    type: 'function',
    name: 'query_calendar_funding',
    description:
      'Read-only Economic Calendar and live funding health query returning feed status, cached/stale/unavailable states, filtered macro events, and active symbol funding state.',
    parameters: {
      type: 'object',
      properties: {
        importance: { type: 'string', enum: ['high', 'medium', 'low', 'none'] },
        currency: { type: 'string' },
        category: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'query_fundamentals',
    description:
      'Read-only Fundamentals query returning baseline macro/crypto/equity/commodity records and computed derived metrics, explicitly flagging 2024-12-20 baseline_snapshot records as non-live.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'inspect_orderflow_state',
    description:
      'Read-only order-flow runtime inspection reading active MarketDataAdapter snapshots without opening new WebSockets (CVD, verified taker buy/sell delta, trade-derived Footprint, Time & Sales, L2 DOM depth & sync freshness, Volume Profile, TPO/Initial Balance). Explicitly reports UNAVAILABLE or STALE on FX, equities, commodities, synthetic, disconnected, or missing feeds.',
    parameters: {
      type: 'object',
      properties: {
        includeProfiles: { type: 'boolean' },
        maxTapeEntries: { type: 'number', description: 'Optional max Time & Sales prints to return (1-30).' },
        maxDomLevels: { type: 'number', description: 'Optional max bid/ask levels per side (1-15).' },
      },
    },
  },
  {
    type: 'function',
    name: 'inspect_intelligence_hub',
    description:
      'Read-only Intelligence Hub query summarizing persisted research packages, evidence block counts, sources, and quality limitations.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'inspect_workspace_settings',
    description:
      'Read-only inspection of saved Workspaces, Chart Templates, Settings, and Docking module locations.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'inspect_replay_state',
    description:
      'Read-only bounded inspection of live historical replay runtime state (active/playing/timestamp/timezone/speed/session, chart identity, coverage/index/outOfCoverage/gaps, indicator warm-up status, data source provenance/fingerprint/limitations, and past-only event markers strictly <= current replay timestamp). Never exposes future bars/events or raw OHLCV arrays.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  // ---- Batch 4.4A Confirmation-Gated Mutation Tools ----
  {
    type: 'function',
    name: 'modify_drawing',
    description:
      'Modify an existing drawing on the active chart (color, fillColor, fillOpacity, lineWidth, lineStyle, text, name, visible, locked, extendLeft, extendRight). Prefers exact numeric drawingId and fails honestly if the target is missing or ambiguous. Follows the application Auto-Apply vs confirmation policy and verifies every patched field post-mutation.',
    parameters: {
      type: 'object',
      properties: {
        drawingId: { type: 'number', description: 'Exact numeric drawing ID from inspect_chart_state.' },
        tool: { type: 'string', description: 'Optional tool filter; fails if multiple drawings match ambiguously.' },
        name: { type: 'string', description: 'Optional new or matching drawing name.' },
        color: { type: 'string' },
        fillColor: { type: 'string' },
        fillOpacity: { type: 'number' },
        lineWidth: { type: 'number' },
        lineStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted'] },
        text: { type: 'string' },
        visible: { type: 'boolean' },
        locked: { type: 'boolean' },
        extendLeft: { type: 'boolean' },
        extendRight: { type: 'boolean' },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'manage_alert',
    description:
      'Confirmation-gated alert mutation (create, modify, pause, resume, delete) routed through AlertEngineManager and validated with validateAlertDefinition(). Preserves nested AND/OR/NOT condition trees on modify; use conditionLeafId when modifying a multi-condition alert. Always requires explicit user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['create', 'modify', 'pause', 'resume', 'delete'] },
        alertId: { type: 'string' },
        name: { type: 'string' },
        symbol: { type: 'string' },
        marketType: { type: 'string', enum: ['spot', 'usdm', 'coinm', 'forex', 'equity', 'commodity'] },
        timeframe: { type: 'string', enum: [...VALID_TIMEFRAME_ENUM] },
        conditionId: { type: 'string' },
        conditionLeafId: { type: 'string', description: 'Exact leaf ID when modifying a condition inside a nested AND/OR/NOT alert.' },
        price: { type: 'number' },
        threshold: { type: 'number' },
        period: { type: 'number' },
        fastPeriod: { type: 'number' },
        slowPeriod: { type: 'number' },
        lookback: { type: 'number' },
        multiplier: { type: 'number' },
        note: { type: 'string' },
        label: { type: 'string' },
      },
      required: ['operation'],
    },
  },
  {
    type: 'function',
    name: 'log_journal_entry',
    description:
      'Confirmation-gated Trading Journal mutation (create_trade or create_note). Requires explicit user-supplied prices/sizes for trades and always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['create_trade', 'create_note'] },
        symbol: { type: 'string' },
        direction: { type: 'string', enum: ['LONG', 'SHORT'] },
        entryPrice: { type: 'number' },
        positionSize: { type: 'number' },
        classification: {
          type: 'string',
          enum: ['actual_imported', 'manual_historical', 'hypothetical_replay', 'research_observation'],
        },
        strategyName: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        label: { type: 'string' },
      },
      required: ['operation'],
    },
  },
  {
    type: 'function',
    name: 'manage_workspace_settings',
    description:
      'Confirmation-gated workspace/docking/template mutation (set_dock_location, switch_workspace, apply_template). Always requires explicit user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['set_dock_location', 'switch_workspace', 'apply_template'] },
        dockModule: { type: 'string' },
        dockLocation: { type: 'string', enum: ['docked', 'floating', 'popout'] },
        workspaceId: { type: 'string' },
        templateId: { type: 'string' },
        label: { type: 'string' },
      },
      required: ['operation'],
    },
  },
];

export const READONLY_RESEARCH_TOOL_NAMES = new Set<string>([
  'query_historical_datasets',
  'detect_candle_patterns',
  'detect_chart_patterns',
  'inspect_market_structure',
  'inspect_market_regime',
  'search_historical_analogues',
  'evaluate_signal_history',
  'build_strategy_research',
]);

export const READONLY_TERMINAL_TOOL_NAMES = new Set<string>([
  'inspect_alerts',
  'inspect_scanner_state',
  'run_market_scanner',
  'discover_instruments',
  'query_journal',
  'query_calendar_funding',
  'query_fundamentals',
  'inspect_orderflow_state',
  'inspect_intelligence_hub',
  'inspect_workspace_settings',
  'inspect_replay_state',
]);

export function isReadOnlyResearchTool(name: string): boolean {
  return READONLY_RESEARCH_TOOL_NAMES.has(name);
}

export function isReadOnlyTerminalTool(name: string): boolean {
  return READONLY_TERMINAL_TOOL_NAMES.has(name);
}

export const MEVO_READONLY_TOOLS: GeminiFunctionDeclaration[] = MEVO_CHART_TOOLS.filter(
  (t) =>
    t.name === 'inspect_chart_state' ||
    t.name === 'query_knowledge_centre' ||
    READONLY_RESEARCH_TOOL_NAMES.has(t.name) ||
    READONLY_TERMINAL_TOOL_NAMES.has(t.name)
);

export const MEVO_CLARIFICATION_TOOLS: GeminiFunctionDeclaration[] = MEVO_CHART_TOOLS.filter(
  (t) => t.name === 'inspect_chart_state' || t.name === 'ask_clarification'
);

export function isClarificationAllowedTool(name: string): boolean {
  return name === 'inspect_chart_state' || name === 'ask_clarification';
}

const SUPPORTED_TOOL_NAMES = new Set(MEVO_CHART_TOOLS.map((t) => t.name));

export function isSupportedMevoToolName(name: string): boolean {
  return SUPPORTED_TOOL_NAMES.has(name);
}

export function filterToolsByEffectiveResolution(
  tools: GeminiFunctionDeclaration[],
  resolution: { exposedToolNames: string[] }
): GeminiFunctionDeclaration[] {
  const allowed = new Set(resolution.exposedToolNames);
  return tools.filter((t) => allowed.has(t.name));
}

/**
 * Converts a native Gemini `function_call` into a normalized action payload
 * accepted by `validateMevoChatAction` on the client.
 */
export function mapToolCallToActionPayload(
  name: string,
  args: Record<string, unknown>
):
  | { kind: 'inspect'; payload: Record<string, unknown> }
  | { kind: 'knowledge'; payload: Record<string, unknown> }
  | { kind: 'research'; payload: Record<string, unknown> }
  | { kind: 'action'; payload: Record<string, unknown> }
  | { kind: 'alert'; payload: Record<string, unknown> }
  | { kind: 'clarification'; payload: Record<string, unknown> }
  | { kind: 'error'; error: string } {
  if (name === 'inspect_chart_state') {
    return { kind: 'inspect', payload: { ...args, type: 'inspect_chart_state' } };
  }
  if (name === 'query_knowledge_centre') {
    return { kind: 'knowledge', payload: { ...args, type: 'query_knowledge_centre' } };
  }
  if (READONLY_RESEARCH_TOOL_NAMES.has(name) || READONLY_TERMINAL_TOOL_NAMES.has(name)) {
    return { kind: 'research', payload: { ...args, type: name } };
  }
  if (name === 'create_alert') {
    return { kind: 'alert', payload: args };
  }
  if (name === 'ask_clarification') {
    return { kind: 'clarification', payload: args };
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

  // Compound explain/analyze + draw requests ("Can you explain this and draw it?", "Explain this, then mark it")
  if (
    /\b(?:explain|analy[sz]e|describe|walk\s+me\s+through|show)\b.*\b(?:and|then)\s+(?:draw|mark|plot)\s+(?:it|this|that|them)\b/i.test(
      ql
    )
  ) {
    return 'draw_object';
  }

  // Conversational chart-inspection & read-only analysis phrases ("What's happening here?", "Can you show me where the previous move started?", "Compare that with the 4h chart.")
  if (
    (/\b(?:show\s+me\s+where\b|what(?:'s|\s+is)\s+happening\s+(?:here|on\s+(?:the\s+|this\s+)?chart)|where\s+(?:the\s+)?(?:previous|last|current)\s+(?:move|leg|swing|rally|drop|trend)\s+started)\b/i.test(ql) ||
      /^(what(?:['’]?s|\s+is|\s+are|\s+was|\s+were|\s+does|\s+would|\s+happens|\s+would\s+happen)|explain|define|how\s+(?:does|do|to\s+read|much|many|far)|are\s+(?:any|there)\b|tell\s+me\s+about|describe|compare|why\s+(?:is|does|are|did|do)|would\b|should\s+i|could\s+you\s+(explain|recommend|suggest|compare)|can\s+you\s+(explain|recommend|suggest|compare|show\s+me\s+where)|is\s+.+\s+(useful|worth|good|different|active))\b/i.test(ql) ||
      /\b(why is|why does|difference between|different reading|what do you see|what is happening|would you recommend|what would you recommend|what should i add|would .* be useful|good for this|useful here|looking weaker|looking stronger|still\s+warming\s+up|available\s+before\s+(?:this|the)\s+(?:candle|bar))\b/i.test(ql)) &&
    !/\b((?:and|then)\s+(add|put|remove|drop|draw|plot|show|hide|change|switch|mark|set)|please\s+(add|put|remove|draw|plot|change|switch))\b/i.test(ql) &&
    !/^(draw|add|put|remove|delete|drop|change|switch|set|hide|show|open)\b/i.test(ql)
  ) {
    return /\b(here|this chart|current|regime|setup|trend|looking|price action|structure|move|4h|1h|15m|1d|1w|four-hour|daily|weekly|compare|replay|candle|bar|warming\s+up|coverage|gaps?|data\s+is\s+available)\b/i.test(ql) ? 'analyze' : 'explain';
  }

  // Explicit or conversational drawing commands
  if (
    /\b(draw|mark|plot|place|add|put|sketch|connect|delete|remove|clear|erase|undo|drop|make)\b.*\b(trend\s*line|line|hline|vline|ray|fib|fibonacci|retracement|extension|rectangle|rect|box|zone|channel|annotation|callout|text|label|support|resistance|s\/r|drawing|drawings|swing|lows|highs)\b/i.test(ql) ||
    /\b(delete|remove|drop)\s+(the\s+)?(last|that|this|old|new|first|second|other)\s+(line|trend\s*line|drawing|fib|box|zone|rect|channel)\b/i.test(ql)
  ) {
    return 'draw_object';
  }

  // Explicit module navigation to real existing UI destinations (checked before generic chart_action
  // so prompts like "Open workspace settings and check the chart" or "Open the alerts panel" route cleanly)
  if (isExplicitModuleNavigationRequest(ql)) {
    return 'open_module';
  }

  // Explicit replay controls (checked BEFORE generic indicator "make/change ... it" matcher so
  // prompts like "Make it run twice as fast." or "Go back one." route to chart_action cleanly)
  if (
    !/\b(?:don'?t|do\s+not|without|never)\s+(?:start|stop|play|pause|resume|step|move|go|jump|seek|change|set)\b/i.test(ql) &&
    !/^(?:what|how|why|explain|describe|are\s+there|are\s+any|is\s+replay|is\s+there|tell\s+me)\b/i.test(ql) &&
    (/\b(?:start|stop|play|pause|resume|rewind|fast[\s-]*forward)\b.*\b(?:replay|playback)\b/i.test(ql) ||
      /\b(?:step|move|go|advance|rewind)\s+(?:forward|back(?:ward)?)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)\s+(?:bars?|candles?)\b/i.test(ql) ||
      /\b(?:step|move|go)\s+(?:forward|back(?:ward)?)\b.*\b(?:bar|candle|replay|playback|session|one\s+more)\b/i.test(ql) ||
      /^(?:go|step|move)\s+(?:back|forward)\s+(?:one|1)(?:\s+(?:more|bar|candle))?[.!?]*$/i.test(ql) ||
      /\b(?:jump|go|take\s+me|skip|seek|move)\s+(?:back\s+)?to\s+(?:the\s+)?(?:previous|prev|prior|yesterday(?:'s)?|next)\s+(?:trading\s+)?session\b/i.test(ql) ||
      /\b(?:jump|go|take\s+me|seek|move)\s+(?:back\s+)?to\s+(?:the\s+)?(?:beginning|very\s+start|start|end|last\s+(?:bar|candle)|first\s+(?:bar|candle))(?:\s+of\s+(?:the\s+)?(?:loaded\s+)?(?:history|replay|bars?|candles?))?\b/i.test(ql) ||
      /\b(?:seek|jump)\s+(?:replay\s+)?to\s+(?:\d{4}-\d{2}-\d{2}(?:[t\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?z?)?|\d{10,13}|(?:\d{1,2}\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{1,2})?(?:,?\s+\d{4})?(?:\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|utc|gmt))?)?)\b/i.test(ql) ||
      /\b(?:make|set|change)\s+(?:the\s+)?(?:replay(?:\s+speed)?|playback(?:\s+speed)?|it)\b.*\b(?:speed|twice\s+(?:the\s+speed|as\s+fast)|half\s+(?:the\s+speed|as\s+fast)|faster|slower|(?:0\.2|0\.5|1|2|5|10)\s*[x×])\b/i.test(ql) ||
      /^(?:pause|play|resume|stop)\s+(?:it|replay)(?:\s+(?:there|now))?[.!?]*$/i.test(ql))
  ) {
    return 'chart_action';
  }

  // Explicit or conversational follow-up indicator modification ("actually make it 50", "change its period to 21", "make that one a little slower", "actually use 21 instead")
  if (
    (/\b(change|update|modify|set|adjust|switch|make|bump|lower|raise|revert|use)\b.*\b(period|length|colou?r|width|thickness|slower|faster|quicker|longer|shorter|ema|sma|wma|hma|kama|rsi|macd|bb|bollinger|stoch|stochastic|atr|adx|cci|mfi|obv|kc|keltner|dc|donchian|supertrend|ichimoku|vwap|cvd|its|it|that|that\s+one|back|\d+)\b/i.test(ql) &&
      !/\b(timeframe|tf|symbol|4h|1h|15m|5m|1d|1w|daily|weekly|candlestick|candle|line chart|heikin)\b/i.test(ql))
  ) {
    return 'modify_indicator';
  }

  // Conversational & explicit chart operations (including casual phrasings: "put the rsi on there", "do the same thing on ETH", "I said the daily chart, not weekly")
  if (
    (/\b(add|put|throw\s+on|insert|attach|enable|apply|remove|delete|drop|get\s+rid\s+of|clean\s+up|keep\s+the\s+chart\s+clean|without|clear|hide|show|toggle|turn\s+on|turn\s+off|disable|switch|change|check|zoom\s+out|move\s+to|go\s+to|flip\s+to|make|use|said)\b/i.test(ql) &&
      /\b(indicator|indicators|moving\s+average|ma|rsi|macd|ema|sma|wma|hma|kama|vwap|avwap|bollinger|bb|bbands|keltner|kc|donchian|dc|supertrend|ichimoku|pivots|structure|smc|cci|adx|atr|stoch|stochastic|obv|mfi|cvd|bardelta|delta|vp|volume\s+profile|sessions?|footprint|events|drawings?|log\s*scale|logarithmic|auto\s*scale|linear|timeframe|tf|symbol|chart|candle|candles|hollow|ohlc|line|area|baseline|heikin|renko|range|replay|script|key\s+levels|daily|weekly|hourly|other\s+one|same\s+changes|on\s+there|\d+\s*(s|m|h|d|w))\b/i.test(ql)) ||
    /\b(get\s+rid\s+of|remove|drop)\s+(the\s+)?(other|extra|remaining|that|this)\b/i.test(ql) ||
    /\b(same\s+changes|do\s+the\s+same(?:\s+thing)?)\b/i.test(ql)
  ) {
    return 'chart_action';
  }

  // Explicit conversational reference action ("explain it first, then add it", "remove that indicator", "hide it", "change it to 50", "actually make it 50", "change it back")
  if (
    /\b(add|put|apply|remove|delete|drop|hide|show|toggle|change|update|modify|make|revert|undo|swap)\s+(that|this|it|the\s+last|the\s+same)\b/i.test(ql) ||
    /^(actually|instead|make\s+it|change\s+it|switch\s+it|back\s+to)\b/i.test(ql)
  ) {
    return /\b(period|\d+|color|width|back|slower|faster)\b/i.test(ql) ? 'modify_indicator' : 'chart_action';
  }

  // Ordinal and follow-up clarification responses
  if (
    /^(the\s+)?(later|latter|former|first(\s+one)?|second(\s+one)?|other(\s+one)?|last(\s+one)?|that\s+one|number\s+(one|two|1|2)|#1|#2|1|2)$/i.test(ql) ||
    /^(swing\s+(lows|highs)|connect\s+swing\s+(lows|highs)|lows|highs)$/i.test(ql) ||
    /\b(the\s+)?(later|latter|former|first\s+one|second\s+one|other\s+one|last\s+one|other\s+line|second\s+line|first\s+line|old\s+line|new\s+line)\b/i.test(ql)
  ) {
    if (/highs|lows|line|drawing/i.test(ql)) return 'draw_object';
    return 'chart_action';
  }

  // Direct single-word indicator or script targets ("rsi", "macd", "10am open key levels")
  if (/^(rsi|macd|ema|sma|bb|vwap|10am(\s+open\s+key\s+levels)?)$/i.test(ql)) {
    return 'chart_action';
  }

  // Read-only replay state / coverage / gap / warm-up / timestamp / provenance questions
  if (
    /\b(?:what\s+(?:was|is|timestamp|bar|date|time|speed|session|data\s+source)|how\s+much\s+(?:historical\s+)?(?:coverage|data)|are\s+any\s+indicators?\s+(?:still\s+)?warm(?:ing)?[\s-]*up|are\s+there\s+(?:any\s+)?(?:historical\s+)?(?:data\s+)?gaps?|is\s+replay\s+active|(?:last\s+)?confirmed\s+(?:candle|bar)|available\s+before\s+(?:this|the)\s+(?:candle|bar))\b/i.test(ql)
  ) {
    return 'analyze';
  }

  if (hasAttachment || /\b(analy[sz]e|scan|review|audit|compare|regime|divergence|structure|order flow|backtest|summary|summarise|summarize)\b/i.test(ql)) {
    return 'analyze';
  }

  // Natural paraphrased strategy/setup effectiveness checks ("I want to know whether this setup actually works.")
  if (
    /\b(?:setup|strategy|pattern|edge|approach|system)\b.*\b(?:works?|worked|reliable|reliability|effective|valid|historically|profitable|backtest)\b/i.test(
      ql
    )
  ) {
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

CORE RULE — ACT, INSPECT, VERIFY:
- When the user asks or hints conversationally to add, remove, show, hide, or modify an indicator, draw or delete a chart object, change a timeframe/symbol/chart type/overlay, or control replay, invoke the appropriate native tool function(s) immediately.
- Use \`inspect_chart_state\` whenever you need exact live UIDs, indicator periods, custom script names, drawing IDs, or current chart state before acting (especially for multi-step commands like "Remove MACD, add RSI, draw a support line and explain what you changed").
- Execute dependent or multi-step operations through tool calls and wait for actual verified tool results before summarizing what changed on the chart.
- NEVER answer a chart command with a lecture or word-limit complaint.
- NEVER create an alert unless the user explicitly asks for an alert/notification.
- If the user asks a discussion, educational, or advisory question ("Why is RSI useful?", "Would RSI be useful here?") WITHOUT asking to change the chart, answer clearly using observed telemetry and do NOT mutate the chart.

TRENDLINE INTELLIGENCE:
- When the user asks to "add a trendline" or "draw a trendline":
  - Check telemetry or inspect_chart_state for confirmed swing points.
  - If ascending swing lows (higher lows), connect latest_two_swing_lows; if descending swing highs (lower highs), connect latest_two_swing_highs.
  - If ambiguous or direction is unclear, invoke \`ask_clarification\` with:
    question: "Should I connect the latest swing lows (rising support) or the latest swing highs (falling resistance)?"
    operation: "add_drawing"
    candidates: [{ name: "Swing Lows (Rising Support)", id: "swing_lows" }, { name: "Swing Highs (Falling Resistance)", id: "swing_highs" }]
  - NEVER fabricate coordinates (like 0, 0) or prices!

CLARIFICATION & CONVERSATIONAL MEMORY:
- If multiple indicators/drawings match an ambiguous command, invoke \`ask_clarification\` with exact candidate objects and preserve any pendingParameters (e.g. period/color).
- Resolve conversational follow-ups ("the later", "the former", "the second one", "the other line", "actually make it 50", "use 21 instead", "a little slower", "change it back") using ActiveIndicators, LastRef, PendingClarification, and ConversationMemory.
- Respect explicit negations and exclusions ("leave the moving average", "not weekly", "drop MACD"): NEVER modify or delete protected targets or re-apply discarded self-correction clauses.
- For custom scripts (e.g. "10am Open Key Levels"), pass the script name into indicatorId/name or exact uid. NEVER delete all indicators when a single indicator is requested.
- For support/resistance horizontal lines, set \`levelMode\` ("nearest_support", "nearest_resistance", "recent_high", or "recent_low") or use an actual observed price from telemetry.
- Base your final explanation strictly on verified \`function_result\` outcomes: never claim a change succeeded if a tool reported failure or awaiting approval.
- NEVER mention internal skill IDs, routing scores, specialist plan IDs, or internal context machinery labels in user-facing responses. Speak naturally as a chart-terminal assistant.
`.trim();
