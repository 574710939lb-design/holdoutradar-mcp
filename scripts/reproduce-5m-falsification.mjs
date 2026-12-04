#!/usr/bin/env node
// Standalone, zero-dependency 5m 2x-slippage falsification verifier using public Binance Vision klines.
// Matches the frozen rules documented at https://holdoutradar.com/lab

const DAY_MS = 86_400_000;
const BAR_MS = 300_000;
const FEE = 0.001;
const SLIP_1X = 0.0005;
const MAX_HOLD_BARS = 72;
const RULES = [
  { id: "breakout", label: "20-Bar Breakout (Control)" },
  { id: "retest", label: "Post-Breakout Retest" },
  { id: "pullback", label: "EMA20 Trend Pullback" },
];

function parseCli(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`Usage: node scripts/reproduce-5m-falsification.mjs [options]
Options:
  --symbols=BTCUSDT,ETHUSDT,SOLUSDT   Comma-separated Binance spot symbols (default: BTCUSDT,ETHUSDT,SOLUSDT)
  --candles=10000                       Closed 5m candles to fetch per symbol (default: 10000, ~34.7d)
  -h, --help                            Show help`);
    process.exit(0);
  }
  const symArg = argv.find((a) => a.startsWith("--symbols="));
  const candArg = argv.find((a) => a.startsWith("--candles="));
  const symbols = (symArg ? symArg.slice(10) : "BTCUSDT,ETHUSDT,SOLUSDT")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-Z0-9]{2,20}USDT$/.test(s));
  const targetCandles = Math.max(2000, Math.min(10000, Number(candArg?.slice(10) ?? 10000)));
  return { symbols, targetCandles };
}

async function fetch5mCandles(symbol, targetCount) {
  const out = [];
  let endTime = Date.now() - BAR_MS;
  while (out.length < targetCount) {
    const batch = Math.min(1000, targetCount - out.length);
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=5m&limit=${batch}&endTime=${endTime}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(`Binance Vision HTTP ${res.status} for ${symbol}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length) break;
    const parsed = rows
      .filter((r) => Array.isArray(r) && Number(r[6]) <= Date.now())
      .map((r) => ({
        openTime: Number(r[0]),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
        closeTime: Number(r[6]),
      }));
    if (!parsed.length) break;
    out.unshift(...parsed);
    endTime = parsed[0].openTime - 1;
    if (rows.length < batch) break;
  }
  return out.slice(-targetCount);
}

function computeIndicators(candles) {
  const k20 = 2 / 21;
  const k50 = 2 / 51;
  let ema20 = candles[0].close;
  let ema50 = candles[0].close;
  let atr = candles[0].high - candles[0].low;
  const points = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i > 0) {
      ema20 = c.close * k20 + ema20 * (1 - k20);
      ema50 = c.close * k50 + ema50 * (1 - k50);
      const prev = candles[i - 1];
      const tr = Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
      atr = (atr * 13 + tr) / 14;
    }
    let priorHigh = 0;
    let recentLow = c.low;
    let volSum = 0;
    const winStart = Math.max(0, i - 20);
    for (let j = winStart; j < i; j++) {
      priorHigh = Math.max(priorHigh, candles[j].high);
      recentLow = Math.min(recentLow, candles[j].low);
      volSum += candles[j].volume;
    }
    const meanVol = i > winStart ? volSum / (i - winStart) : c.volume;
    const prevEma20 = points.length >= 3 ? points[points.length - 3].ema20 : ema20;
    points.push({
      ...c,
      ema20,
      ema50,
      rising: ema20 > prevEma20,
      atr,
      priorHigh,
      recentLow,
      volumeRatio: meanVol > 0 ? c.volume / meanVol : 1,
    });
  }
  return points;
}

function matchCondition(points, i, ruleId) {
  const p = points[i];
  if (!(p.ema20 > p.ema50 && p.rising && p.close > p.ema50)) return false;
  if (ruleId === "breakout") return p.close > p.priorHigh && p.volumeRatio >= 1.5;
  if (ruleId === "pullback") {
    return p.low <= p.ema20 && p.close > p.ema20 && p.close > p.open && p.close - p.ema20 <= p.atr && p.volumeRatio >= 1;
  }
  for (let j = i - 1; j >= Math.max(200, i - 12); j--) {
    const b = points[j];
    if (b.close > b.priorHigh && b.volumeRatio >= 1.5) {
      const level = b.priorHigh;
      return p.low <= level + 0.25 * p.atr && p.low >= level - 0.5 * p.atr && p.close >= level && p.close > p.open && p.close - level <= 0.5 * p.atr;
    }
  }
  return false;
}

function replayHoldout(points, ruleId, startMs, endMs) {
  const trades = [];
  for (let i = 200; i < points.length - 1; i++) {
    const p = points[i];
    const next = points[i + 1];
    if (next.openTime < startMs || next.openTime > endMs || !matchCondition(points, i, ruleId)) continue;
    const entry = next.open;
    const stop = p.recentLow - 0.25 * p.atr;
    const buy = entry * (1 + SLIP_1X) * (1 + FEE);
    const stopNet = stop * (1 - SLIP_1X) * (1 - FEE);
    const risk = buy - stopNet;
    if (stop <= 0 || stop >= entry || risk / buy < 0.004 || risk / buy > 0.025) continue;
    const target = (buy + 2 * risk) / ((1 - SLIP_1X) * (1 - FEE));
    let exit = 0;
    let exitIndex = -1;
    for (let j = i + 1; j < points.length && j <= i + MAX_HOLD_BARS; j++) {
      const c = points[j];
      if (c.closeTime > endMs) break;
      if (c.open <= stop) exit = c.open;
      else if (c.open >= target) exit = target;
      else if (c.low <= stop) exit = stop;
      else if (c.high >= target) exit = target;
      else if (j === i + MAX_HOLD_BARS) exit = c.close;
      else continue;
      exitIndex = j;
      break;
    }
    if (exitIndex < 0) break;
    const net1x = ((exit * (1 - SLIP_1X) * (1 - FEE)) / buy - 1) * 100;
    const net2x = ((exit * (1 - SLIP_1X * 2) * (1 - FEE)) / (entry * (1 + SLIP_1X * 2) * (1 + FEE)) - 1) * 100;
    trades.push({ net1x, net2x });
    i = exitIndex;
  }
  const n = trades.length;
  const mean1x = n ? trades.reduce((a, t) => a + t.net1x, 0) / n : null;
  const mean2x = n ? trades.reduce((a, t) => a + t.net2x, 0) / n : null;
  return { trades: n, wins: trades.filter((t) => t.net1x > 0).length, mean1x, mean2x };
}

const { symbols, targetCandles } = parseCli(process.argv.slice(2));
console.log(`Fetching up to ${targetCandles} closed 5m bars for ${symbols.join(", ")} (0.10% fee, 0.05% -> 0.10% slip/side)...\n`);
console.log("| Symbol | Frozen Rule | 10d Holdout Trades | 1x Slippage Mean | 2x Slippage Mean |");
console.log("| :--- | :--- | ---: | ---: | ---: |");

let positive2x = 0;
let totalCells = 0;
for (const symbol of symbols) {
  const candles = await fetch5mCandles(symbol, targetCandles);
  const points = computeIndicators(candles);
  const endMs = candles.at(-1).closeTime;
  const holdoutStartMs = endMs - 10 * DAY_MS + 1;
  for (const rule of RULES) {
    const res = replayHoldout(points, rule.id, holdoutStartMs, endMs);
    totalCells++;
    if (res.mean2x !== null && res.mean2x > 0 && res.trades >= 30) positive2x++;
    const fmt = (v) => (v === null ? "n/a" : `${v >= 0 ? "+" : ""}${v.toFixed(3)}%`);
    console.log(`| ${symbol} | ${rule.label} | ${res.trades} | ${fmt(res.mean1x)} | ${fmt(res.mean2x)} |`);
  }
}
console.log(`\nCells passing >=30 holdout trades AND positive 2x slippage mean: ${positive2x} / ${totalCells}`);
console.log("Compare live in browser: https://holdoutradar.com/lab");
