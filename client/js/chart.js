'use strict';

window.TW = window.TW || {};

TW.Chart = (function () {
  // Seconds per candle. Seconds timeframes are built from the 2 hours of
  // pre-match ticks; 1m and up also get real bar history from the server
  // (m1 ~2 days, h1 ~45 days, d1 ~400 days - see loadPreMatchHistory), so
  // every timeframe has a full screen to browse even though a 10-minute
  // match itself only ever adds to the forming H1/H4/D1 candle, like MT5.
  const TIMEFRAMES = [5, 10, 30, 60, 300, 900, 1800, 3600, 14400, 86400];
  const TIMEFRAME_LABELS = { 5: '5s', 10: '10s', 30: '30s', 60: '1m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h', 14400: '4h', 86400: 'D1' };
  // Bar history resolution (seconds) -> the context series it comes from.
  // A series only feeds timeframes at or above its own resolution.
  const CONTEXT_RESOLUTIONS = [
    ['d1', 86400],
    ['h1', 3600],
    ['m5', 300],
    ['m1', 60],
  ];
  // Always auto-fit the same number of candles into view regardless of
  // timeframe (TradingView behaviour) - a fixed bar count here combined with
  // the chart's own fixed barSpacing is what keeps candles the same visual
  // width on every timeframe. A per-timeframe bar count would make higher
  // timeframes render fewer, fatter candles - the exact "giant candlesticks
  // on H1/H4" bug this constant used to cause.
  const TARGET_VISIBLE_BARS = 70;
  const DEFAULT_TIMEFRAME = 5;
  const PRE_MATCH_SECONDS = 7200; // 2 hours - keep in sync with server/marketData.js

  let chart = null;
  let series = null;
  let activeSymbol = 'EURUSD';
  let ghosted = false;
  let timeframeSeconds = DEFAULT_TIMEFRAME;
  // Real epoch seconds that t=0 stands for, when the screen has a real
  // calendar (long-form competitions) - null keeps the match's elapsed clock.
  let timeOrigin = null;
  // Matches dim everything before t=0 as pre-match history; a competition
  // chart is one continuous market, so it turns this off.
  let dimHistory = true;
  // {t: elapsedSeconds (negative = pre-match), mid}[] - full-resolution history,
  // keyed lazily per symbol (was hardcoded to EURUSD/XAUUSD only, which broke
  // every other instrument once match instrument rotation shipped).
  const rawTicks = {};
  const preMatchLoaded = {};
  // symbol -> { m1, h1, d1 } rows of [t, open, high, low, close], all older
  // than the first pre-match tick; absent for instruments with no real data.
  const contextBars = {};
  // symbol -> match start's seconds into its real UTC day, so H1/H4/D1
  // buckets line up with real hour/day boundaries instead of match start.
  const alignOffsets = {};
  // symbol -> tf -> candles built from contextBars alone (immutable once
  // loaded, so only rebuilt on load, not on every live tick).
  const contextCandleCache = {};
  const candleUpdateSubscribers = [];
  const symbolChangeSubscribers = [];

  const settings = {
    bullColor: '#00c896',
    bearColor: '#ff4444',
    background: 'dark',
    showGrid: true,
    crosshairStyle: 'solid', // solid | dashed | none
    priceScalePosition: 'right',
    showVolume: false,
  };

  const positionLines = new Map(); // positionId -> { entry, sl, tp } price line handles
  const positionData = new Map(); // positionId -> { symbol, direction, stopLoss, takeProfit, lots, entryPrice, colorIndex }
  let onSlTpModify = null; // (positionId, field, price) => void, set via enablePositionLineDragging
  let dragging = null; // { positionId, field, startPrice, colorIndex } while a drag is in progress
  // Drag mode before a trade: TP and SL lines for the NEXT trade, dragged on
  // the chart like a position's own lines (same drag code, id DRAFT). Kept
  // here and redrawn with every setPositionLines() call, so it survives
  // timeframe and instrument switches.
  const DRAFT = '__draft';
  let draft = null; // { symbol, stopLoss, takeProfit, lots }
  let onDraftChange = null;
  let lastPositions = [];

  // EURUSD/XAUUSD values are unchanged from before instrument rotation shipped
  // (kept exact, including XAUUSD's display-only 0.1 pip vs. the server's 0.01)
  // - the rest mirror server/instruments.js's pipSize/contractSize.
  const PIP_SIZE = {
    EURUSD: 0.0001, XAUUSD: 0.1,
    GBPUSD: 0.0001, USDJPY: 0.01, USDCHF: 0.0001, AUDUSD: 0.0001, USDCAD: 0.0001, NZDUSD: 0.0001,
    XAGUSD: 0.001, NAS100: 0.1, US30: 0.1, UK100: 0.1, GER40: 0.1, BRENT: 0.01, USOIL: 0.01,
    BTCUSD: 0.01, ETHUSD: 0.01, USTUSD: 0.0001, AAPL: 0.01,
  };
  const CONTRACT_SIZE = {
    EURUSD: 100000, XAUUSD: 100,
    GBPUSD: 100000, USDJPY: 100000, USDCHF: 100000, AUDUSD: 100000, USDCAD: 100000, NZDUSD: 100000,
    XAGUSD: 5000, NAS100: 1, US30: 1, UK100: 1, GER40: 1, BRENT: 1000, USOIL: 1000,
    BTCUSD: 1, ETHUSD: 1, USTUSD: 1, AAPL: 1,
  };
  // Stocks, futures and anything else: the server's specs (js/units.js).
  if (TW.Units) TW.Units.onSet((specs) => {
    for (const [sym, sp] of Object.entries(specs)) {
      if (!(sym in PIP_SIZE)) PIP_SIZE[sym] = sp.pipSize;
      if (!(sym in CONTRACT_SIZE)) CONTRACT_SIZE[sym] = sp.contractSize;
    }
  });
  const DRAG_COLOR = '#ffeb3b';
  const FLASH_COLOR = '#ff1744';
  // Position 1 (oldest of the up-to-3 visible) / 2 / 3 each get a distinct
  // entry/SL/TP palette so overlapping lines from different positions are
  // never ambiguous about which position they belong to.
  const POSITION_COLOR_SETS = [
    { entry: '#ffffff', sl: '#ff4444', tp: '#00c896' },
    { entry: '#4da6ff', sl: '#ff9800', tp: '#00e5ff' },
    { entry: '#b388ff', sl: '#ff4da6', tp: '#a6ff4d' },
  ];

  function pipsBetween(symbol, priceA, priceB) {
    const pip = PIP_SIZE[symbol] || 0.0001;
    return Math.abs(priceA - priceB) / pip;
  }

  function dollarAmount(symbol, lots, priceA, priceB) {
    const size = CONTRACT_SIZE[symbol] || 0;
    const amount = Math.abs(priceA - priceB) * lots * size;
    // USD-first pairs are converted back to dollars (server/instruments.js).
    return ['USDJPY', 'USDCHF', 'USDCAD'].includes(symbol) ? amount / priceB : amount;
  }

  // Decimals per symbol, learned from the server's own bid/ask (e.g. 0.95064 -> 5,
  // 3254.43 -> 2). The price axis and every SL/TP/entry label use it, so a level
  // is never shown rounded to another instrument's precision after a switch.
  const precision = {};
  const lastQuote = {};
  let bidLine = null;
  let askLine = null;
  function decimalsOf(v) {
    const s = String(v);
    if (s.includes('e')) return 0;
    return (s.split('.')[1] || '').length;
  }
  function applyPriceFormat() {
    if (!series) return;
    const p = Math.min(8, precision[activeSymbol] ?? 2);
    series.applyOptions({ priceFormat: { type: 'price', precision: p, minMove: Number((1 / 10 ** p).toFixed(p)) } });
  }
  function drawQuoteLines() {
    if (!series) return;
    const q = lastQuote[activeSymbol];
    if (!q) return;
    const ct = getChartTheme();
    if (!bidLine) bidLine = series.createPriceLine({ price: q.bid, color: ct.text, lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dotted, axisLabelVisible: true, title: 'Bid' });
    else bidLine.applyOptions({ price: q.bid });
    if (!askLine) askLine = series.createPriceLine({ price: q.ask, color: '#ff4d5e', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dotted, axisLabelVisible: true, title: 'Ask' });
    else askLine.applyOptions({ price: q.ask });
  }
  // Called with every quote (all symbols). Stops trigger on these, not on the
  // mid the candles are drawn from: a BUY closes on the Bid, a SELL on the Ask.
  function setQuote(symbol, bid, ask) {
    if (!Number.isFinite(bid) || !Number.isFinite(ask)) return;
    lastQuote[symbol] = { bid, ask };
    const d = Math.max(decimalsOf(bid), decimalsOf(ask));
    if (d > (precision[symbol] ?? -1)) {
      precision[symbol] = d;
      if (symbol === activeSymbol) applyPriceFormat();
    }
    if (symbol === activeSymbol && !ghosted) drawQuoteLines();
  }
  // The price a position closes at right now (Bid for a BUY, Ask for a SELL).
  function closingPriceFor(symbol, direction) {
    const q = lastQuote[symbol];
    if (q) return direction === 'SELL' ? q.ask : q.bid;
    return currentPriceFor(symbol);
  }

  function currentPriceFor(symbol) {
    const ticks = rawTicks[symbol];
    return ticks && ticks.length ? ticks[ticks.length - 1].mid : null;
  }

  // The "time" values fed to this chart are match-elapsed seconds (0-600), not real
  // UNIX timestamps - lightweight-charts treats a bare number as UTCTimestamp seconds,
  // so passing 0-600 directly renders as "Jan 1 1970 00:00-00:10". A 10-minute match has
  // no real calendar date to show anyway, so every place time reaches the UI is formatted
  // as elapsed match clock (mm:ss) instead of a date.
  function formatElapsedClock(totalSeconds) {
    // Pre-match history carries negative elapsed times (up to -PRE_MATCH_SECONDS);
    // clamping those to 0 would collapse every historical tick mark onto the
    // same "00:00" label, so negatives get their own sign + hour-aware format.
    const negative = totalSeconds < 0;
    const s = Math.floor(Math.abs(totalSeconds));
    // Days of bar history (H1/H4/D1) - relative days rather than a real
    // date, which would let a player look up how the window plays out.
    if (s >= 86400) {
      const d = Math.floor(s / 86400);
      const hh = Math.floor((s % 86400) / 3600);
      const mm = Math.floor((s % 3600) / 60);
      return `${negative ? '-' : ''}${d}d ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const sign = negative ? '-' : '';
    if (h > 0) {
      return `${sign}${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }
    return `${sign}${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Axis/crosshair label: real UTC date-time when a time origin is set,
  // otherwise the match's elapsed clock.
  function formatChartTime(time) {
    if (timeOrigin === null) return formatElapsedClock(time);
    const d = new Date((timeOrigin + time) * 1000);
    const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    if (timeframeSeconds >= 86400) return day;
    return `${day} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }

  // Reads the live --chart-* / --candle-* CSS custom properties (set per
  // data-theme in css/themes.css) instead of a hardcoded per-theme-name
  // table - this is what makes the chart automatically follow whichever of
  // the 4 themes is active (and any theme added later) with zero JS changes
  // needed here again.
  function getChartTheme() {
    const style = getComputedStyle(document.documentElement);
    const get = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    return {
      bg: get('--chart-bg', '#14213d'),
      text: get('--chart-text', '#5A7090'),
      grid: get('--chart-grid', 'rgba(100,140,200,0.06)'),
      border: get('--chart-border', 'rgba(100,140,200,0.12)'),
      up: get('--candle-up', '#00C896'),
      down: get('--candle-down', '#FF3D5C'),
    };
  }

  function init(containerId) {
    const container = document.getElementById(containerId);
    const ct = getChartTheme();
    // Seed the candle colors from whichever theme is already active (the
    // anti-FOUC <head> script may have set a non-default data-theme before
    // this ever runs) rather than always starting from the War Room green/red
    // hardcoded above.
    settings.bullColor = ct.up;
    settings.bearColor = ct.down;
    // autoSize:true already makes the chart track its container's real
    // pixel size via a ResizeObserver - portrait<->landscape just needs the
    // container's CSS size to change (see the landscape rules in
    // css/mobile.css), no manual width/height/resize wiring needed here.
    const isMobile = window.innerWidth <= 768;
    chart = LightweightCharts.createChart(container, {
      layout: { background: { color: ct.bg }, textColor: ct.text, fontSize: isMobile ? 10 : 12 },
      grid: { vertLines: { color: ct.grid }, horzLines: { color: ct.grid } },
      timeScale: {
        timeVisible: true,
        secondsVisible: true,
        borderColor: ct.border,
        tickMarkFormatter: (time) => formatChartTime(time),
        // A fixed pixel width per candle (rather than fitContent()'s "stretch whatever
        // few bars exist to fill the chart") is what avoids 1-2 candles at match start
        // rendering as giant blocks - the same fixed spacing then naturally shows more
        // bars as the match progresses, with shiftVisibleRangeOnNewBar (on by default)
        // auto-scrolling to keep the latest candle in view.
        barSpacing: isMobile ? 6 : 8,
        minBarSpacing: 4,
        rightOffset: isMobile ? 3 : 5,
        lockVisibleTimeRangeOnResize: true,
        fixLeftEdge: false,
        fixRightEdge: false,
      },
      localization: {
        timeFormatter: (time) => formatChartTime(time),
      },
      rightPriceScale: { borderColor: ct.border, width: isMobile ? 52 : undefined },
      // Magnet snaps the crosshair to the nearest candle, which is much
      // easier to hit with a fingertip than Normal's free-floating crosshair.
      crosshair: { mode: isMobile ? LightweightCharts.CrosshairMode.Magnet : LightweightCharts.CrosshairMode.Normal },
      // vertTouchDrag off so a vertical swipe over the chart can't be
      // mistaken for panning the price scale - this app's game screen
      // doesn't scroll vertically at all, so there's nothing to free up,
      // but it avoids an accidental price-scale drag when a finger lands
      // slightly off a button near the chart's edge.
      handleScroll: { horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { pinch: true, axisPressedMouseMove: !isMobile },
      autoSize: true,
    });
    // Test hook only (?pltest=1): where the library thinks the pointer is, so
    // a test can check the crosshair lands where the finger is (e.g. under a
    // rotated layout). Never on in normal play.
    if (/[?&]pltest=1\b/.test(location.search)) chart.subscribeCrosshairMove((p) => { window.__plCrosshair = p && p.point ? { x: p.point.x, y: p.point.y } : null; });
    if (/[?&]pltest=1\b/.test(location.search)) window.__priceToY = (price) => (series ? series.priceToCoordinate(price) : null);
    series = chart.addCandlestickSeries({
      // The price scale always includes the Drag-mode lines, so they never
      // sit off-screen where they can't be seen or grabbed.
      autoscaleInfoProvider: (original) => {
        const res = original();
        if (!res || !draft || draft.symbol !== activeSymbol) return res;
        const lo = Math.min(res.priceRange.minValue, draft.stopLoss, draft.takeProfit);
        const hi = Math.max(res.priceRange.maxValue, draft.stopLoss, draft.takeProfit);
        return { ...res, priceRange: { minValue: lo, maxValue: hi } };
      },
      upColor: settings.bullColor,
      downColor: settings.bearColor,
      borderVisible: false,
      wickUpColor: settings.bullColor,
      wickDownColor: settings.bearColor,
    });
  }

  // Candles from the bar history alone, oldest resolution first (d1, then
  // h1, then m1 - the server hands them over as consecutive, non-overlapping
  // stretches). Seconds timeframes get none: a 1-minute bar can't be split.
  function buildContextCandles(symbol, tf) {
    const ctx = contextBars[symbol];
    if (!ctx) return [];
    const cache = (contextCandleCache[symbol] = contextCandleCache[symbol] || {});
    if (cache[tf]) return cache[tf];

    const off = alignOffsets[symbol] || 0;
    const candles = [];
    for (const [key, resolution] of CONTEXT_RESOLUTIONS) {
      if (tf < resolution) continue;
      for (const [t, open, high, low, close] of ctx[key] || []) {
        const bucket = Math.floor((t + off) / tf);
        const last = candles[candles.length - 1];
        if (last && last.bucket === bucket) {
          last.high = Math.max(last.high, high);
          last.low = Math.min(last.low, low);
          last.close = close;
          last.tickVolume += high - low;
        } else {
          candles.push({ bucket, time: bucket * tf - off, open, high, low, close, tickVolume: high - low, isPreMatch: dimHistory });
        }
      }
    }
    cache[tf] = candles;
    return candles;
  }

  function buildCandles(symbol, tf) {
    // Copy of the cached history, except the last candle is cloned since the
    // first ticks may still extend it (same bucket).
    const contextCandles = buildContextCandles(symbol, tf);
    const candles = contextCandles.slice();
    if (candles.length) candles[candles.length - 1] = { ...candles[candles.length - 1] };
    // Bucket edges follow real time-of-day (alignOffsets). That offset is
    // always a whole minute, so for tf <= 60 a bucket edge still falls exactly
    // on t=0; on bigger timeframes the candle forming at match start can mix
    // pre-match and live ticks, just like a real chart's current candle.
    const off = alignOffsets[symbol] || 0;
    let prevMid = null;
    // rawTicks is sorted (pre-match history prepended once, then live ticks
    // appended in order), and all bar history is older than the first tick,
    // so a single left-to-right bucketing pass is safe.
    for (const { t, mid } of rawTicks[symbol] || []) {
      const bucket = Math.floor((t + off) / tf);
      let candle = candles[candles.length - 1];
      // No real order book exists in this simulated market, so "tick volume"
      // (cumulative tick-to-tick price movement) stands in for volume -
      // the same convention many retail forex platforms use.
      const movement = prevMid === null ? 0 : Math.abs(mid - prevMid);
      if (!candle || candle.bucket !== bucket) {
        candle = {
          bucket,
          time: bucket * tf - off,
          open: mid,
          high: mid,
          low: mid,
          close: mid,
          tickVolume: movement,
          isPreMatch: dimHistory && t < 0,
        };
        candles.push(candle);
      } else {
        candle.high = Math.max(candle.high, mid);
        candle.low = Math.min(candle.low, mid);
        candle.close = mid;
        candle.tickVolume += movement;
        if (t >= 0) candle.isPreMatch = false;
      }
      prevMid = mid;
    }
    return candles;
  }

  // Blends a hex color toward the chart background so pre-match candles read
  // as dimmed (~0.6 opacity) without needing per-bar alpha, which lightweight-
  // charts candlestick bars don't support directly - only solid color overrides.
  function blendTowardBackground(hex, alpha) {
    const bgHex = getChartTheme().bg;
    const bg = { r: parseInt(bgHex.slice(1, 3), 16), g: parseInt(bgHex.slice(3, 5), 16), b: parseInt(bgHex.slice(5, 7), 16) };
    const c = { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) };
    const mix = (a, b) => Math.round(a * alpha + b * (1 - alpha));
    return `rgb(${mix(c.r, bg.r)}, ${mix(c.g, bg.g)}, ${mix(c.b, bg.b)})`;
  }

  let lastCandles = [];

  function refreshActiveSeries() {
    if (!series) return;
    const candles = buildCandles(activeSymbol, timeframeSeconds);
    lastCandles = candles;
    const dimBull = blendTowardBackground(settings.bullColor, 0.6);
    const dimBear = blendTowardBackground(settings.bearColor, 0.6);
    series.setData(
      candles.map((c) => {
        const bar = { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close };
        if (c.isPreMatch) {
          const dim = c.close >= c.open ? dimBull : dimBear;
          bar.color = dim;
          bar.wickColor = dim;
          bar.borderColor = dim;
        }
        return bar;
      })
    );
    candleUpdateSubscribers.forEach((fn) => fn(candles));
  }

  function pushTick(symbol, elapsedSeconds, mid) {
    if (!rawTicks[symbol]) rawTicks[symbol] = [];
    const list = rawTicks[symbol];
    const prevMid = list.length ? list[list.length - 1].mid : null;
    list.push({ t: elapsedSeconds, mid });
    if (symbol !== activeSymbol || ghosted) return;
    // Fast path for live ticks: change only the forming candle (or add the
    // next one) instead of rebuilding and redrawing every candle, which at
    // several prices a second was heavy on phones. Anything unusual (an older
    // tick, no candles yet) falls back to the full rebuild.
    const last = lastCandles[lastCandles.length - 1];
    if (!series || !last || elapsedSeconds < 0 || (prevMid !== null && list[list.length - 2].t > elapsedSeconds)) {
      refreshActiveSeries();
      return;
    }
    const off = alignOffsets[symbol] || 0;
    const bucket = Math.floor((elapsedSeconds + off) / timeframeSeconds);
    const movement = prevMid === null ? 0 : Math.abs(mid - prevMid);
    let candle;
    if (bucket === last.bucket) {
      candle = last;
      candle.high = Math.max(candle.high, mid);
      candle.low = Math.min(candle.low, mid);
      candle.close = mid;
      candle.tickVolume += movement;
      candle.isPreMatch = false;
    } else if (bucket > last.bucket) {
      candle = { bucket, time: bucket * timeframeSeconds - off, open: mid, high: mid, low: mid, close: mid, tickVolume: movement, isPreMatch: false };
      lastCandles.push(candle);
    } else {
      refreshActiveSeries();
      return;
    }
    series.update({ time: candle.time, open: candle.open, high: candle.high, low: candle.low, close: candle.close });
    candleUpdateSubscribers.forEach((fn) => fn(lastCandles));
  }

  // Seeds dimmed historical candles ahead of any live ticks: 2 hours of ticks,
  // plus bar history for 1m..D1 when the server has real data for the
  // instrument. Each symbol's entry is { ticks, context, alignOffset } (or a
  // bare ticks array from older servers). Safe to call once per match load; a
  // second call for the same symbol is a no-op so reconnects/re-renders don't
  // duplicate the prefix.
  function loadPreMatchHistory(historyBySymbol) {
    // FIX: one instrument occasionally has no pre-match window ready yet
    // server-side (see gameEngine.getPreMatchHistory) and comes back as
    // null. `ticks.map()` on that null used to throw INSIDE this forEach -
    // since a thrown exception aborts the whole loop, every symbol after
    // the bad one in object-key order silently never got its history,
    // leaving their charts blank for the rest of the match even though
    // live ticks kept streaming in fine. Skip just the bad one instead.
    Object.entries(historyBySymbol || {}).forEach(([symbol, entry]) => {
      if (preMatchLoaded[symbol]) return;
      const ticks = Array.isArray(entry) ? entry : entry && entry.ticks;
      if (!Array.isArray(ticks)) {
        console.warn(`[chart] no pre-match history available for ${symbol} - live ticks will still populate the chart`);
        return;
      }
      if (!rawTicks[symbol]) rawTicks[symbol] = [];
      // A match already underway sends the prices played so far too, which can
      // overlap ticks that arrived while this was loading.
      const firstLive = rawTicks[symbol].length ? rawTicks[symbol][0].t : Infinity;
      const preTicks = ticks.filter((p) => p.t < firstLive).map((p) => ({ t: p.t, mid: p.mid }));
      rawTicks[symbol] = preTicks.concat(rawTicks[symbol]);
      if (entry.context) {
        contextBars[symbol] = entry.context;
        alignOffsets[symbol] = entry.alignOffset || 0;
        delete contextCandleCache[symbol];
      }
      preMatchLoaded[symbol] = true;
    });
    if (!ghosted) refreshActiveSeries();
  }

  function setActiveSymbol(symbol) {
    const prevSymbol = activeSymbol;
    activeSymbol = symbol;
    positionLines.forEach((lines) => removePositionLineSet(lines));
    positionLines.clear();
    positionData.delete(DRAFT);
    applyPriceFormat();
    // A price range zoomed or dragged on the last instrument would leave this
    // one's candles off-screen (it looked like the chart had vanished until a
    // reload), and a view scrolled back in time would look frozen: every
    // switch starts on auto-scale at the latest candle.
    if (series) series.priceScale().applyOptions({ autoScale: true });
    refreshActiveSeries();
    if (chart) chart.timeScale().scrollToRealTime();
    if (bidLine) { series.removePriceLine(bidLine); bidLine = null; }
    if (askLine) { series.removePriceLine(askLine); askLine = null; }
    drawQuoteLines();
    symbolChangeSubscribers.forEach((fn) => fn(symbol, prevSymbol));
    setPositionLines(lastPositions);
  }

  function onSymbolChanged(fn) {
    symbolChangeSubscribers.push(fn);
  }

  function setTimeframe(seconds) {
    timeframeSeconds = seconds;
    refreshActiveSeries();
    // Snap to a meaningful window for the new timeframe. A logical (bar-index)
    // range set once, right in response to this explicit user action, is safe -
    // unlike setVisibleRange, it isn't fought by the next tick's setData() call
    // because shiftVisibleRangeOnNewBar extends from wherever the view already is.
    const total = lastCandles.length;
    if (total > 0 && chart) {
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, total - TARGET_VISIBLE_BARS), to: total });
    }
  }

  // Re-applies the chart's own colors (background/grid/text/borders, plus the
  // pre-match dim-blend target) when the page theme changes, without tearing
  // down and recreating the chart (which would lose zoom/scroll state).
  function refreshTheme() {
    if (!chart) return;
    const ct = getChartTheme();
    chart.applyOptions({
      layout: { background: { color: ct.bg }, textColor: ct.text },
      grid: { vertLines: { color: ct.grid }, horzLines: { color: ct.grid } },
      timeScale: { borderColor: ct.border },
      rightPriceScale: { borderColor: ct.border },
    });
    // Candle up/down colors are a per-theme value too (teal in War Room,
    // gold in Gold Rush, ...) - resetting settings.bullColor/bearColor here
    // means a theme switch overrides any earlier chart-settings-gear
    // customization, which matches "switching themes re-colors the whole
    // app" rather than leaving stale colors from the previous theme behind.
    settings.bullColor = ct.up;
    settings.bearColor = ct.down;
    if (series) {
      series.applyOptions({ upColor: ct.up, downColor: ct.down, wickUpColor: ct.up, wickDownColor: ct.down });
    }
    refreshActiveSeries();
  }

  // Theme changes dispatch this from TW.setTheme (main.js) after the browser
  // has had a chance to recompute --chart-*/--candle-* for the new
  // data-theme - see the setTimeout there.
  window.addEventListener('sc:theme-change', refreshTheme);

  function setGhosted(active) {
    ghosted = active;
    const el = document.getElementById('chartCanvas');
    if (el) el.classList.toggle('chart-ghosted', active);
    if (!active) refreshActiveSeries();
  }

  function setVolatile(active) {
    const el = document.getElementById('chartCanvas');
    if (el) el.classList.toggle('chart-volatile', active);
  }

  function reset() {
    Object.keys(rawTicks).forEach((symbol) => delete rawTicks[symbol]);
    Object.keys(preMatchLoaded).forEach((symbol) => delete preMatchLoaded[symbol]);
    timeOrigin = null;
    dimHistory = true;
    [contextBars, alignOffsets, contextCandleCache].forEach((map) => Object.keys(map).forEach((symbol) => delete map[symbol]));
  }

  function onCandlesUpdated(fn) {
    candleUpdateSubscribers.push(fn);
  }

  // ---- settings ------------------------------------------------------------------

  function applySettings(patch) {
    Object.assign(settings, patch);
    if (!chart || !series) return;

    series.applyOptions({
      upColor: settings.bullColor,
      downColor: settings.bearColor,
      wickUpColor: settings.bullColor,
      wickDownColor: settings.bearColor,
    });

    const isLight = settings.background === 'light';
    chart.applyOptions({
      layout: {
        background: { color: isLight ? '#ffffff' : '#14213d' },
        textColor: isLight ? '#333333' : '#888888',
      },
      grid: {
        vertLines: { visible: settings.showGrid, color: isLight ? '#e5e5e5' : '#1f1f1f' },
        horzLines: { visible: settings.showGrid, color: isLight ? '#e5e5e5' : '#1f1f1f' },
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { visible: settings.crosshairStyle !== 'none', style: settings.crosshairStyle === 'dashed' ? 1 : 0 },
        horzLine: { visible: settings.crosshairStyle !== 'none', style: settings.crosshairStyle === 'dashed' ? 1 : 0 },
      },
      rightPriceScale: { visible: settings.priceScalePosition === 'right' },
      leftPriceScale: { visible: settings.priceScalePosition === 'left' },
    });
  }

  function getSettings() {
    return { ...settings };
  }

  // ---- position price lines (entry / SL / TP) ------------------------------------

  function removePositionLineSet(lines) {
    if (lines.entry) series.removePriceLine(lines.entry);
    if (lines.sl) series.removePriceLine(lines.sl);
    if (lines.tp) series.removePriceLine(lines.tp);
  }

  const MAX_VISIBLE_POSITION_LINES = 3; // chart-clutter cap, independent of the trading position limit

  function setPositionLines(positions) {
    lastPositions = positions || [];
    if (!series) return;
    // `positions` is always the human viewer's own myAccount.positions mirror (see
    // game.js match:state/trade:executed handlers) - AI players' positions never reach
    // this function, so there's nothing to filter out on that front. What DOES need
    // capping is clutter: only render the most recently opened positions on this symbol.
    const seen = new Set();
    (positions || [])
      .filter((p) => p.symbol === activeSymbol)
      .slice(-MAX_VISIBLE_POSITION_LINES)
      .forEach((p, colorIndex) => {
        // Skip re-rendering the line currently under the user's finger/cursor -
        // the drag handler owns it (drawn in DRAG_COLOR) until the drag ends.
        if (dragging && dragging.positionId === p.id) {
          positionData.set(p.id, { ...positionData.get(p.id), lots: p.lots, entryPrice: p.entryPrice });
          seen.add(p.id);
          return;
        }

        const colors = POSITION_COLOR_SETS[colorIndex] || POSITION_COLOR_SETS[POSITION_COLOR_SETS.length - 1];
        positionData.set(p.id, {
          symbol: p.symbol,
          direction: p.direction,
          stopLoss: p.stopLoss,
          takeProfit: p.takeProfit,
          lots: p.lots,
          entryPrice: p.entryPrice,
          colorIndex,
        });
        seen.add(p.id);
        let lines = positionLines.get(p.id);
        if (!lines) {
          lines = {};
          positionLines.set(p.id, lines);
        }

        if (lines.entry) series.removePriceLine(lines.entry);
        lines.entry = series.createPriceLine({
          price: p.entryPrice,
          color: colors.entry,
          lineWidth: 2,
          lineStyle: LightweightCharts.LineStyle.Solid,
          axisLabelVisible: true,
          title: `ENTRY ${p.lots} ${p.direction} @ ${p.entryPrice}`,
        });

        if (lines.sl) {
          series.removePriceLine(lines.sl);
          lines.sl = null;
        }
        if (p.stopLoss) {
          const risk = dollarAmount(p.symbol, p.lots, p.entryPrice, p.stopLoss);
          lines.sl = series.createPriceLine({
            price: p.stopLoss,
            color: colors.sl,
            lineWidth: 1,
            lineStyle: LightweightCharts.LineStyle.Dashed,
            axisLabelVisible: true,
            title: `SL -$${risk.toFixed(0)}`,
          });
        }

        if (lines.tp) {
          series.removePriceLine(lines.tp);
          lines.tp = null;
        }
        if (p.takeProfit) {
          const reward = dollarAmount(p.symbol, p.lots, p.entryPrice, p.takeProfit);
          lines.tp = series.createPriceLine({
            price: p.takeProfit,
            color: colors.tp,
            lineWidth: 1,
            lineStyle: LightweightCharts.LineStyle.Dashed,
            axisLabelVisible: true,
            title: `TP +$${reward.toFixed(0)}`,
          });
        }
      });

    // The draft (Drag mode) lines for the next trade on this instrument.
    if (draft && draft.symbol === activeSymbol) {
      seen.add(DRAFT);
      const cur = currentPriceFor(activeSymbol);
      const prev = positionData.get(DRAFT);
      const data = { symbol: draft.symbol, direction: draft.takeProfit >= (cur ?? draft.takeProfit) ? 'BUY' : 'SELL', stopLoss: draft.stopLoss, takeProfit: draft.takeProfit, lots: draft.lots || 1, entryPrice: cur ?? (prev && prev.entryPrice) ?? (draft.stopLoss + draft.takeProfit) / 2, draft: true };
      if (!(dragging && dragging.positionId === DRAFT)) {
        positionData.set(DRAFT, data);
        let lines = positionLines.get(DRAFT);
        if (!lines) {
          lines = {};
          positionLines.set(DRAFT, lines);
        }
        // Labelled in money at the chosen lot size, like an open position's lines
        // (the chart's display pip size differs from the server's for some symbols).
        const money = (price, sign) => (cur === null ? '' : ` ${sign}$${dollarAmount(draft.symbol, draft.lots || 1, price, cur).toFixed(0)}`);
        if (lines.sl) series.removePriceLine(lines.sl);
        if (lines.tp) series.removePriceLine(lines.tp);
        lines.sl = series.createPriceLine({ price: draft.stopLoss, color: '#ff4d5e', lineWidth: 2, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: `SL drag${money(draft.stopLoss, '-')}` });
        lines.tp = series.createPriceLine({ price: draft.takeProfit, color: '#2ee6a6', lineWidth: 2, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: `TP drag${money(draft.takeProfit, '+')}` });
      }
    }

    for (const [id, lines] of positionLines) {
      if (!seen.has(id)) {
        removePositionLineSet(lines);
        positionLines.delete(id);
        positionData.delete(id);
      }
    }
  }

  // ---- drag SL/TP lines directly on the chart ------------------------------------

  function enablePositionLineDragging(containerId, onModify) {
    onSlTpModify = onModify;
    const container = document.getElementById(containerId);
    if (!container) return;

    let tooltipEl = null;
    let riskZoneEl = null;
    let rewardZoneEl = null;
    let longPressTimer = null;
    let touchStartY = null;

    function ensureOverlayEls() {
      // Appended to the wrapper we own (not the element handed to
      // LightweightCharts.createChart(), which the library treats as its own
      // to manage) so nothing here risks the chart library's internal DOM.
      const overlayParent = document.getElementById('chartCanvasWrap') || container;
      if (!tooltipEl) {
        tooltipEl = document.createElement('div');
        tooltipEl.style.cssText =
          'position:absolute;pointer-events:none;z-index:20;background:rgba(20,33,61,0.95);' +
          'border:1px solid #ffeb3b;border-radius:6px;padding:6px 10px;font-size:12px;' +
          "font-family:'JetBrains Mono',monospace;color:#fff;white-space:nowrap;display:none;line-height:1.5;";
        overlayParent.appendChild(tooltipEl);
      }
      if (!riskZoneEl) {
        riskZoneEl = document.createElement('div');
        riskZoneEl.style.cssText = 'position:absolute;left:0;width:100%;pointer-events:none;z-index:4;background:rgba(255,68,68,0.14);display:none;';
        overlayParent.appendChild(riskZoneEl);
      }
      if (!rewardZoneEl) {
        rewardZoneEl = document.createElement('div');
        rewardZoneEl.style.cssText = 'position:absolute;left:0;width:100%;pointer-events:none;z-index:4;background:rgba(0,200,150,0.14);display:none;';
        overlayParent.appendChild(rewardZoneEl);
      }
    }

    // 8px suits a precise mouse cursor but is a near-impossible touch target -
    // a fingertip is nowhere near that accurate, which is why dragging SL/TP
    // lines could look completely unresponsive on mobile even though the same
    // gesture worked fine with a mouse on desktop.
    const isMobileDrag = window.Device && Device.isMobile();

    function findLineNear(y) {
      const threshold = isMobileDrag ? 22 : 8;
      let entryHit = null;
      for (const [id, data] of positionData) {
        if (data.symbol !== activeSymbol) continue;
        // The entry line of an open position: dragging it pulls out a new SL
        // or TP, the way MT5 does (which one follows the side you drag to).
        if (!data.draft && !entryHit && data.entryPrice && (!data.stopLoss || !data.takeProfit)) {
          const ey = series.priceToCoordinate(data.entryPrice);
          if (ey !== null && Math.abs(ey - y) <= threshold) entryHit = { positionId: id, field: 'entry' };
        }
        if (data.stopLoss) {
          const ly = series.priceToCoordinate(data.stopLoss);
          if (ly !== null && Math.abs(ly - y) <= threshold) return { positionId: id, field: 'stopLoss' };
        }
        if (data.takeProfit) {
          const ly = series.priceToCoordinate(data.takeProfit);
          if (ly !== null && Math.abs(ly - y) <= threshold) return { positionId: id, field: 'takeProfit' };
        }
      }
      return entryHit;
    }

    // Which level a drag from the entry line is making, from the side it is on.
    function fieldFromEntry(data, price) {
      const above = price > data.entryPrice;
      if (data.direction === 'BUY') return above ? 'takeProfit' : 'stopLoss';
      return above ? 'stopLoss' : 'takeProfit';
    }

    // Entry stays fixed - only SL/TP can ever be dragged (never offered by findLineNear).
    function validate(data, field, price) {
      const pip = PIP_SIZE[data.symbol] || 0.0001;
      if (data.draft) {
        // Next trade: SL and TP on opposite sides of the price, 2+ pips away.
        const cur = currentPriceFor(data.symbol);
        if (cur === null) return { valid: true };
        if (Math.abs(price - cur) < 2 * pip) return { valid: false, reason: 'Too close to the current price (min 2 pips)' };
        const other = field === 'stopLoss' ? data.takeProfit : data.stopLoss;
        if ((price - cur) * (other - cur) > 0) return { valid: false, reason: 'Keep SL and TP on opposite sides of the price' };
        return { valid: true };
      }
      // As in MT5: levels are checked against the price the position closes at
      // (Bid for a BUY, Ask for a SELL), not the entry - so a stop can be moved
      // past entry to lock in profit, but never to where it would fire at once.
      const close = closingPriceFor(data.symbol, data.direction);
      if (close === null) return { valid: true };
      const buy = data.direction === 'BUY';
      if (field === 'stopLoss' && (buy ? price >= close : price <= close)) return { valid: false, reason: `Stop loss must be ${buy ? 'below the Bid' : 'above the Ask'} (${close})` };
      if (field === 'takeProfit' && (buy ? price <= close : price >= close)) return { valid: false, reason: `Take profit must be ${buy ? 'above the Bid' : 'below the Ask'} (${close})` };
      if (Math.abs(price - close) < pip) return { valid: false, reason: 'Too close to the current price - would trigger instantly' };
      return { valid: true };
    }

    function drawDragLine(price, color) {
      let lines = positionLines.get(dragging.positionId);
      if (!lines) {
        lines = {};
        positionLines.set(dragging.positionId, lines);
      }
      const key = dragging.field === 'stopLoss' ? 'sl' : 'tp';
      if (lines[key]) series.removePriceLine(lines[key]);
      lines[key] = series.createPriceLine({
        price,
        color,
        lineWidth: 2,
        lineStyle: LightweightCharts.LineStyle.Dashed,
        axisLabelVisible: true,
        title: dragging.field === 'stopLoss' ? 'SL' : 'TP',
      });
    }

    function updateZones(data) {
      const entryY = series.priceToCoordinate(data.entryPrice);
      if (entryY === null) return;
      if (data.stopLoss !== null && data.stopLoss !== undefined) {
        const slY = series.priceToCoordinate(data.stopLoss);
        if (slY !== null) {
          riskZoneEl.style.top = `${Math.min(entryY, slY)}px`;
          riskZoneEl.style.height = `${Math.max(1, Math.abs(entryY - slY))}px`;
          riskZoneEl.style.display = 'block';
        }
      }
      if (data.takeProfit !== null && data.takeProfit !== undefined) {
        const tpY = series.priceToCoordinate(data.takeProfit);
        if (tpY !== null) {
          rewardZoneEl.style.top = `${Math.min(entryY, tpY)}px`;
          rewardZoneEl.style.height = `${Math.max(1, Math.abs(entryY - tpY))}px`;
          rewardZoneEl.style.display = 'block';
        }
      }
    }

    function updateTooltip(x, y, data, price, result) {
      const pips = pipsBetween(data.symbol, price, data.entryPrice);
      const amount = dollarAmount(data.symbol, data.lots, price, data.entryPrice);
      const label = dragging.field === 'stopLoss' ? 'SL' : 'TP';
      const amountLabel = dragging.field === 'stopLoss' ? `Risk: $${amount.toFixed(2)}` : `Reward: $${amount.toFixed(2)}`;
      const decimals = (PIP_SIZE[data.symbol] || 0.0001) < 0.01 ? 5 : 2;
      tooltipEl.innerHTML =
        `<strong>New ${label}: ${price.toFixed(decimals)}</strong><br/>${pips.toFixed(1)} pips from entry &middot; ${amountLabel}` +
        (result.valid ? '' : `<br/><span style="color:#ff5252;">${result.reason}</span>`);
      tooltipEl.style.borderColor = result.valid ? '#ffeb3b' : '#ff1744';
      tooltipEl.style.left = `${x + 14}px`;
      tooltipEl.style.top = `${Math.max(0, y - 40)}px`;
      tooltipEl.style.display = 'block';
    }

    function hideOverlays() {
      if (tooltipEl) tooltipEl.style.display = 'none';
      if (riskZoneEl) riskZoneEl.style.display = 'none';
      if (rewardZoneEl) rewardZoneEl.style.display = 'none';
    }

    function startDrag(hit) {
      ensureOverlayEls();
      const data = positionData.get(hit.positionId);
      if (!data) return false;
      const fromEntry = hit.field === 'entry';
      dragging = { positionId: hit.positionId, field: fromEntry ? null : hit.field, fromEntry, startPrice: fromEntry ? null : data[hit.field], orig: { stopLoss: data.stopLoss ?? null, takeProfit: data.takeProfit ?? null } };
      chart.applyOptions({ handleScroll: false, handleScale: false });
      container.style.cursor = 'ns-resize';
      return true;
    }

    function moveDrag(x, y) {
      if (!dragging) return;
      const price = series.coordinateToPrice(y);
      if (price === null) return;
      const data = positionData.get(dragging.positionId);
      if (!data) return;
      if (dragging.fromEntry) {
        const field = fieldFromEntry(data, price);
        if (field !== dragging.field) {
          // Switched sides: put the other level back as it was.
          const lines = positionLines.get(dragging.positionId);
          if (dragging.field && lines) {
            const key = dragging.field === 'stopLoss' ? 'sl' : 'tp';
            if (lines[key]) { series.removePriceLine(lines[key]); lines[key] = null; }
            data[dragging.field] = dragging.orig[dragging.field];
          }
          dragging.field = field;
          dragging.startPrice = dragging.orig[field];
        }
      }
      const result = validate(data, dragging.field, price);
      data[dragging.field] = price;
      drawDragLine(price, result.valid ? DRAG_COLOR : FLASH_COLOR);
      updateZones(data);
      updateTooltip(x, y, data, price, result);
    }

    // Blinks the rejected line red a few times, then leaves it - the very next
    // price tick's normal renderPositions()/setPositionLines() call (within ~1s)
    // redraws it at the position's real color and its pre-drag price, completing
    // the "snap back" without needing to hand-animate a tween back to place.
    function flashInvalid(positionId, field, revertPrice) {
      const lines = positionLines.get(positionId);
      if (!lines) return;
      const key = field === 'stopLoss' ? 'sl' : 'tp';
      let blinks = 0;
      const blink = setInterval(() => {
        if (lines[key]) series.removePriceLine(lines[key]);
        lines[key] = series.createPriceLine({
          price: revertPrice,
          color: blinks % 2 === 0 ? FLASH_COLOR : 'rgba(255, 23, 68, 0.25)',
          lineWidth: 2,
          lineStyle: LightweightCharts.LineStyle.Dashed,
          axisLabelVisible: true,
          title: field === 'stopLoss' ? 'SL' : 'TP',
        });
        blinks += 1;
        if (blinks >= 4) clearInterval(blink);
      }, 100);
    }

    function endDrag() {
      if (!dragging) return;
      const { positionId, field, startPrice } = dragging;
      const data = positionData.get(positionId);
      chart.applyOptions({ handleScroll: true, handleScale: true });
      container.style.cursor = 'default';
      hideOverlays();

      if (!data) {
        dragging = null;
        return;
      }
      if (!field) {
        dragging = null;
        setPositionLines(lastPositions);
        return;
      }
      const p = precision[data.symbol];
      const finalPrice = p === undefined ? data[field] : Number(Number(data[field]).toFixed(p));
      data[field] = finalPrice;
      const result = validate(data, field, finalPrice);

      if (!result.valid) {
        data[field] = startPrice;
        if (TW.toast) TW.toast(result.reason, 'danger');
        dragging = null;
        if (startPrice === null || startPrice === undefined) setPositionLines(lastPositions);
        else flashInvalid(positionId, field, startPrice);
        return;
      }

      dragging = null;
      if (positionId === DRAFT) {
        if (draft) draft[field] = finalPrice;
        setPositionLines(lastPositions);
        if (onDraftChange) onDraftChange(draft ? { ...draft } : null);
        return;
      }
      if (onSlTpModify) onSlTpModify(positionId, field, finalPrice);
    }

    // ---- mouse --------------------------------------------------------------------
    container.addEventListener('mousedown', (e) => {
      const hit = findLineNear(e.offsetY);
      if (!hit) return;
      if (startDrag(hit)) moveDrag(e.offsetX, e.offsetY);
    });
    container.addEventListener('mousemove', (e) => {
      if (!dragging) {
        container.style.cursor = findLineNear(e.offsetY) ? 'ns-resize' : 'default';
        return;
      }
      moveDrag(e.offsetX, e.offsetY);
    });
    container.addEventListener('mouseup', endDrag);
    container.addEventListener('mouseleave', endDrag);

    // ---- touch: long-press to grab a line, drag, release to confirm ---------------
    function touchPoint(e) {
      const rect = container.getBoundingClientRect();
      const t = e.touches[0] || e.changedTouches[0];
      return { x: t.clientX - rect.left, y: t.clientY - rect.top };
    }

    container.addEventListener(
      'touchstart',
      (e) => {
        const { x, y } = touchPoint(e);
        const hit = findLineNear(y);
        if (!hit) return;
        touchStartY = y;
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          if (startDrag(hit)) {
            if (navigator.vibrate) navigator.vibrate(40);
            moveDrag(x, y);
          }
        }, 450);
      },
      { passive: true }
    );

    container.addEventListener(
      'touchmove',
      (e) => {
        if (!dragging) {
          if (longPressTimer && touchStartY !== null) {
            const { y } = touchPoint(e);
            if (Math.abs(y - touchStartY) > (isMobileDrag ? 16 : 10)) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
            }
          }
          return;
        }
        e.preventDefault();
        const { x, y } = touchPoint(e);
        moveDrag(x, y);
      },
      { passive: false }
    );

    container.addEventListener('touchend', () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      const wasDragging = !!dragging;
      endDrag();
      if (wasDragging && navigator.vibrate) navigator.vibrate(20);
    });
    container.addEventListener('touchcancel', () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      endDrag();
    });
  }

  return {
    TIMEFRAMES,
    TIMEFRAME_LABELS,
    DEFAULT_TIMEFRAME,
    PRE_MATCH_SECONDS,
    init,
    setQuote,
    closingPrice: (symbol, direction) => closingPriceFor(symbol, direction),
    precisionOf: (symbol) => precision[symbol],
    pushTick,
    loadPreMatchHistory,
    setActiveSymbol,
    setTimeframe,
    refreshTheme,
    setGhosted,
    setVolatile,
    reset,
    onCandlesUpdated,
    onSymbolChanged,
    applySettings,
    getSettings,
    setPositionLines,
    enablePositionLineDragging,
    // Drag mode: TP/SL lines for the next trade. levels = { symbol, stopLoss,
    // takeProfit, lots } or null to clear. Defaults from defaultDraft().
    setDraftLevels: (levels) => {
      draft = levels ? { ...levels } : null;
      if (!draft && positionLines.has(DRAFT)) {
        removePositionLineSet(positionLines.get(DRAFT));
        positionLines.delete(DRAFT);
        positionData.delete(DRAFT);
      }
      setPositionLines(lastPositions);
    },
    getDraftLevels: () => (draft ? { ...draft } : null),
    onDraftChange: (fn) => {
      onDraftChange = fn;
    },
    // Default draft for a symbol, always inside what the chart shows right
    // now: TP in the upper part of the visible range, SL a little below the
    // price (a fixed pip distance can land off-screen and can't be grabbed).
    defaultDraft: (symbol, lots, spread = 0) => {
      const cur = currentPriceFor(symbol);
      if (cur === null) return null;
      const pip = PIP_SIZE[symbol] || 0.0001;
      let up = 40 * pip;
      let down = 20 * pip;
      const h = series && document.getElementById('chartCanvas') ? document.getElementById('chartCanvas').clientHeight : 0;
      const top = h && symbol === activeSymbol ? series.coordinateToPrice(h * 0.08) : null;
      const bottom = h && symbol === activeSymbol ? series.coordinateToPrice(h * 0.92) : null;
      if (top !== null && bottom !== null && top > cur && bottom < cur) {
        up = Math.max(2 * pip, (top - cur) * 0.7);
        down = Math.max(2 * pip, Math.min((cur - bottom) * 0.5, up / 2));
      }
      // Never inside the spread: the stop would sit on the wrong side of the
      // price it closes at and the trade would be refused.
      const minDist = Math.max(2 * pip, 3 * (Number(spread) || 0));
      up = Math.max(up, minDist * 2);
      down = Math.max(down, minDist);
      return { symbol, takeProfit: cur + up, stopLoss: cur - down, lots };
    },
    pipSize: (symbol) => PIP_SIZE[symbol] || 0.0001,
    currentPrice: (symbol) => currentPriceFor(symbol),
    getChartInstance: () => chart,
    getSeriesInstance: () => series,
    getCandles: () => lastCandles,
    getPositionData: () => Array.from(positionData.entries()),
    formatElapsedClock,
    formatChartTime,
    setTimeOrigin: (epochSeconds) => {
      timeOrigin = epochSeconds;
    },
    setDimHistory: (on) => {
      dimHistory = on;
      Object.keys(contextCandleCache).forEach((symbol) => delete contextCandleCache[symbol]);
    },
    get activeSymbol() {
      return activeSymbol;
    },
    get timeframeSeconds() {
      return timeframeSeconds;
    },
  };
})();
