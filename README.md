# HoldoutRadar MCP & 5m Slippage Falsification Kit

[![Non-Custodial](https://img.shields.io/badge/custody-100%25%20non--custodial-brightgreen)](https://holdoutradar.com)
[![Zero API Keys](https://img.shields.io/badge/exchange%20keys-none%20required-blue)](https://holdoutradar.com/kraken)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933)](https://nodejs.org)

Open-source, **zero-dependency** read-only MCP server and standalone 5-minute backtest falsification verifier for [HoldoutRadar](https://holdoutradar.com) — the anti-p-hacking crypto spot screener across **Binance USDT** and **Kraken USD (US/EU accessible)**.

> **Filter, not a black-box forecast.** Zero order execution. Zero exchange API keys required.

---

## Quick Verification: 10,000 Candles at 2x Slippage (`0 of 9` Survived)

Most crypto breakout backtests show smooth curves by ignoring round-trip friction and optimizing parameters on in-sample bars. Reproduce our baseline benchmark locally on public Binance Vision klines with **zero API keys**:

```bash
git clone https://github.com/574710939lb-design/holdoutradar-mcp.git
cd holdoutradar-mcp
npm run reproduce
```

Or check any custom Binance spot symbols:

```bash
node ./scripts/reproduce-5m-falsification.mjs --symbols=BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT
```

- Web 5m Strategy Lab: **[holdoutradar.com/lab](https://holdoutradar.com/lab)**
- Free Interactive Bonferroni Calculator: **[holdoutradar.com/tools/bonferroni-calculator](https://holdoutradar.com/tools/bonferroni-calculator)**
- US/EU Kraken USD Screener (No HTTP 451): **[holdoutradar.com/kraken](https://holdoutradar.com/kraken)**

---

## Use as a Read-Only MCP Server (Claude Desktop / Cursor / Antigravity)

Run directly with zero setup via `npx`, or clone locally (zero environment secrets required):

```json
{
  "mcpServers": {
    "holdoutradar": {
      "command": "npx",
      "args": ["-y", "github:574710939lb-design/holdoutradar-mcp"]
    }
  }
}
```

Local clone config:

```json
{
  "mcpServers": {
    "holdoutradar": {
      "command": "node",
      "args": ["/ABS/PATH/TO/holdoutradar-mcp/bin/holdoutradar-mcp.mjs"]
    }
  }
}
```

### Exposed Read-Only Tools (4)

| Tool | Description | External Network |
| :--- | :--- | :--- |
| `kraken_falsification_brief` | Live daily Kraken USD falsification funnel: how many `>=3%` movers fail `$1M` volume / `<=10 bps` spread gates + top slippage traps + Bonferroni threshold. | `GET holdoutradar.com/api/daily-brief` |
| `kraken_spot_screener` | Filter 600+ live Kraken USD/USDT spot pairs (excludes stablecoins, supports min turnover, max spread bps, sorting). | `GET holdoutradar.com/api/kraken/screener` |
| `bonferroni_audit` | Compute `m * 0.05` expected false positives, exact Acklam Bonferroni critical `z`, Wilson lower bounds, and `1x -> 2x` slippage expectancy locally. | Local math (0 network) |
| `reproduce_5m_slippage_info` | Summary and CLI command to verify the 10,000-candle 5m `0/9` 2x-slippage benchmark yourself. | Local metadata |

---

## Run Smoke Test

```bash
npm test
```

## Live Web Platform

- Live Binance USDT Screener (5 Majors free forever): [https://holdoutradar.com](https://holdoutradar.com)
- Kraken USD Desk (US, UK & EU compliant): [https://holdoutradar.com/kraken](https://holdoutradar.com/kraken)
- TradingView Crypto Screener Comparison: [https://holdoutradar.com/alternatives/tradingview-crypto-screener](https://holdoutradar.com/alternatives/tradingview-crypto-screener)
- Plans & Hosted `/mcp` Access: [https://holdoutradar.com/pricing](https://holdoutradar.com/pricing)
