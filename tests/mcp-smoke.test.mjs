import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, "../bin/holdoutradar-mcp.mjs");

function startServer() {
  const child = spawn(process.execPath, [SERVER_PATH], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  const waiters = new Map();

  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parsed = JSON.parse(trimmed);
      const resolve = waiters.get(parsed.id);
      if (resolve) {
        waiters.delete(parsed.id);
        resolve(parsed);
      }
    }
  });

  const callRpc = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 15000);
      waiters.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  return { child, callRpc };
}

const { child, callRpc } = startServer();
try {
  const initRes = await callRpc(1, "initialize", { protocolVersion: "2025-03-26" });
  assert.equal(initRes.result?.serverInfo?.name, "holdoutradar-mcp");

  const listRes = await callRpc(2, "tools/list");
  assert.equal(listRes.result?.tools?.length, 4);

  const auditRes = await callRpc(3, "tools/call", {
    name: "bonferroni_audit",
    arguments: { coinsScanned: 100, holdoutTrades: 25, winningTrades: 15, payoffR: 2, stopDistancePct: 1.2, oneWayCostBps: 15 },
  });
  const auditData = JSON.parse(auditRes.result.content[0].text);
  assert.equal(auditData.expectedFalsePositivesByLuck, 5);
  assert.equal(auditData.bonferroniConfidencePct, 99.95);
  assert.equal(auditData.passesAntiPHackingGate, false);

  const reproRes = await callRpc(4, "tools/call", { name: "reproduce_5m_slippage_info", arguments: {} });
  const reproData = JSON.parse(reproRes.result.content[0].text);
  assert.match(reproData.reproduceCommand, /reproduce/);

  console.log("PASS: holdoutradar-mcp stdio protocol, 4 tools discovery, Bonferroni math & reproduction info verified.");
} finally {
  child.kill();
}
