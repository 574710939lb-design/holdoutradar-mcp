#!/usr/bin/env node
import readline from "node:readline";

const API_BASE = "https://holdoutradar.com";
const STABLE_BASES = new Set([
  "USDT", "USDC", "DAI", "PYUSD", "USDS", "RLUSD", "USDG", "TUSD", "FDUSD", "EURT",
  "FIDD", "SOFID", "EURC", "USDE", "USD1", "USDP", "GUSD", "EURR", "USDR", "AEUR",
  "EUR", "GBP", "AUD", "CAD", "CHF", "JPY", "USD", "PAXG", "XAUT",
]);

function normalQuantile(p) {
  if (!(p > 0 && p < 1)) throw new Error("Probability must be strictly between 0 and 1.");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  const hi = 1 - lo;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > hi) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

function wilsonInterval(wins, count, z) {
  if (count <= 0 || wins < 0 || wins > count || !(z > 0)) return null;
  const p = wins / count;
  const z2 = z * z;
  const denom = 1 + z2 / count;
  const center = (p + z2 / (2 * count)) / denom;
  const radius = (z * Math.sqrt((p * (1 - p)) / count + z2 / (4 * count * count))) / denom;
  return {
    lowerPct: Number((Math.max(0, center - radius) * 100).toFixed(2)),
    upperPct: Number((Math.min(1, center + radius) * 100).toFixed(2)),
  };
}

function runBonferroniAudit(args = {}) {
  const m = Math.max(1, Math.min(2000, Math.round(Number(args.coinsScanned ?? 100))));
  const n = Math.max(1, Math.min(1000, Math.round(Number(args.holdoutTrades ?? 25))));
  const k = Math.min(n, Math.max(0, Math.round(Number(args.winningTrades ?? 15))));
  const payoffR = Math.max(0.5, Math.min(10, Number(args.payoffR ?? 2.0)));
  const stopPct = Math.max(0.2, Math.min(20, Number(args.stopDistancePct ?? 1.2)));
  const oneWayCostBps = Math.max(10, Math.min(200, Number(args.oneWayCostBps ?? 15)));

  const bonferroniConfidencePct = Number(((1 - 0.05 / m) * 100).toFixed(4));
  const zBonf = normalQuantile(1 - 0.05 / m / 2);
  const naive95 = wilsonInterval(k, n, 1.959963984540054);
  const bonf = wilsonInterval(k, n, zBonf);
  const breakevenWinPct = Number((100 / (1 + payoffR)).toFixed(2));
  const p = k / n;
  const feePerSideBps = 10;
  const slipPerSideBps = oneWayCostBps - feePerSideBps;
  const rt1x = (2 * (feePerSideBps + slipPerSideBps)) / 100;
  const rt2x = (2 * (feePerSideBps + 2 * slipPerSideBps)) / 100;
  const grossExp = p * payoffR * stopPct - (1 - p) * stopPct;
  const net1x = Number((grossExp - rt1x).toFixed(3));
  const net2x = Number((grossExp - rt2x).toFixed(3));
  const passes = n >= 30 && (bonf?.lowerPct ?? 0) > breakevenWinPct && net1x > 0 && net2x > 0;

  return {
    coinsScanned: m,
    holdoutTrades: n,
    winningTrades: k,
    rawWinRatePct: Number((p * 100).toFixed(2)),
    expectedFalsePositivesByLuck: Number((m * 0.05).toFixed(2)),
    bonferroniConfidencePct,
    bonferroniCriticalZ: Number(zBonf.toFixed(4)),
    naive95WilsonIntervalPct: naive95,
    bonferroniWilsonIntervalPct: bonf,
    theoreticalBreakevenWinPct: breakevenWinPct,
    netExpectancy1xCostPct: net1x,
    netExpectancy2xSlippagePct: net2x,
    passesAntiPHackingGate: passes,
    verdict: passes ? "PASSES_GATE" : "FALSIFIED_OR_INSUFFICIENT_SAMPLE",
    webCalculatorUrl: `${API_BASE}/tools/bonferroni-calculator`,
  };
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "holdoutradar-mcp/1.0.0" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

const TOOLS = [
  {
    name: "kraken_falsification_brief",
    description:
      "Fetch the live daily Kraken USD falsification funnel from HoldoutRadar: how many >=3% green candles failed $1M liquidity / <=10 bps spread gates, live Bonferroni threshold, and top slippage traps.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "kraken_spot_screener",
    description:
      "Query live Kraken USD or USDT spot pairs from HoldoutRadar with strict liquidity, spread (bps), and non-stablecoin filtering.",
    inputSchema: {
      type: "object",
      properties: {
        quote: { type: "string", enum: ["USD", "USDT"], default: "USD" },
        minVolumeUsd: { type: "number", minimum: 0, default: 1000000 },
        maxSpreadBps: { type: "number", minimum: 0, default: 10 },
        sortBy: { type: "string", enum: ["volume", "change", "spread"], default: "volume" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 15 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "bonferroni_audit",
    description:
      "Audit any crypto backtest or multi-coin screener hit against Bonferroni multiple-testing adjustment (1 - 0.05/m), Wilson confidence lower bounds, and 2x slippage friction.",
    inputSchema: {
      type: "object",
      properties: {
        coinsScanned: { type: "integer", minimum: 1, maximum: 2000, default: 100 },
        holdoutTrades: { type: "integer", minimum: 1, maximum: 1000, default: 25 },
        winningTrades: { type: "integer", minimum: 0, maximum: 1000, default: 15 },
        payoffR: { type: "number", minimum: 0.5, maximum: 10, default: 2.0 },
        stopDistancePct: { type: "number", minimum: 0.2, maximum: 20, default: 1.2 },
        oneWayCostBps: { type: "number", minimum: 0, maximum: 200, default: 15 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "reproduce_5m_slippage_info",
    description:
      "Return the 10,000-candle Binance 5m slippage falsification summary (0 of 9 survived 2x slippage) and how to reproduce it locally on public data.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleToolCall(name, args) {
  if (name === "bonferroni_audit") {
    return runBonferroniAudit(args);
  }
  if (name === "reproduce_5m_slippage_info") {
    return {
      summary:
        "Across 10,000 closed 5m Binance spot candles on BTCUSDT, ETHUSDT, and SOLUSDT (~20d dev / ~10d blind holdout) testing 3 frozen textbook rules (Breakout, Post-Breakout Retest, EMA20 Pullback) with 0.10% taker fees: 8 of 9 lost at 1x slippage (0.05%/side) and 0 of 9 survived positive at 2x slippage (0.10%/side).",
      reproduceCommand: "npm run reproduce",
      interactiveWebLab: `${API_BASE}/lab`,
      krakenDesk: `${API_BASE}/kraken`,
      disclaimer: "Non-custodial quantitative research only. Not financial advice.",
    };
  }
  if (name === "kraken_falsification_brief") {
    return await fetchJson(`${API_BASE}/api/daily-brief`);
  }
  if (name === "kraken_spot_screener") {
    const quote = args?.quote === "USDT" ? "USDT" : "USD";
    const minVol = Number(args?.minVolumeUsd ?? 1_000_000);
    const maxSpreadBps = Number(args?.maxSpreadBps ?? 10);
    const sortBy = ["volume", "change", "spread"].includes(args?.sortBy) ? args.sortBy : "volume";
    const limit = Math.max(1, Math.min(50, Math.round(Number(args?.limit ?? 15))));
    const payload = await fetchJson(`${API_BASE}/api/kraken/screener`);
    const rows = (payload?.snapshot?.rows ?? [])
      .filter((r) => {
        const bps = Number(r.spreadPct) * 100;
        return (
          r.quote === quote &&
          !STABLE_BASES.has(r.base) &&
          r.turnover24h >= minVol &&
          (maxSpreadBps <= 0 || bps <= maxSpreadBps)
        );
      })
      .sort((a, b) =>
        sortBy === "change"
          ? b.changeTodayPct - a.changeTodayPct
          : sortBy === "spread"
            ? a.spreadPct - b.spreadPct
            : b.turnover24h - a.turnover24h,
      )
      .slice(0, limit)
      .map((r) => ({
        pair: `${r.base === "XBT" ? "BTC" : r.base}/${r.quote}`,
        price: r.price,
        changeTodayPct: Number(r.changeTodayPct.toFixed(2)),
        turnover24hUsd: Math.round(r.turnover24h),
        spreadBps: Number((r.spreadPct * 100).toFixed(1)),
      }));
    return {
      state: payload.state,
      fresh: payload.fresh,
      quote,
      count: rows.length,
      rows,
      webDesk: `${API_BASE}/kraken`,
    };
  }
  throw new Error(`Unknown tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let rpc;
  try {
    rpc = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  const id = rpc?.id ?? null;
  if (typeof rpc?.method === "string" && rpc.method.startsWith("notifications/")) return;

  try {
    if (rpc.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: rpc?.params?.protocolVersion ?? "2025-03-26",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "holdoutradar-mcp", version: "1.0.0" },
          instructions:
            "Read-only crypto falsification tools powered by HoldoutRadar (https://holdoutradar.com). Zero custody, zero execution.",
        },
      });
      return;
    }
    if (rpc.method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (rpc.method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }
    if (rpc.method === "tools/call") {
      const name = rpc?.params?.name;
      const args = rpc?.params?.arguments ?? {};
      const out = await handleToolCall(name, args);
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], isError: false },
      });
      return;
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: err instanceof Error ? err.message : "Tool execution failed" }],
        isError: true,
      },
    });
  }
});
