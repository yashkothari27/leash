// Offline self-check: npx tsx erc8004.check.ts
import assert from "node:assert";
import { buildReport } from "./erc8004.ts";

const vault = "0x0000000000000000000000000000000000000001";
const swaps = [
  { decisionId: "0xa", blockTime: 100, txHash: "0x1" }, // reasoning logged at 90  -> committed
  { decisionId: "0xb", blockTime: 200, txHash: "0x2" }, // reasoning logged AFTER  -> hindsight, not counted
  { decisionId: "0xc", blockTime: 300, txHash: "0x3" }, // only a tampered record  -> not counted
  { decisionId: "0xd", blockTime: 400, txHash: "0x4" }, // never logged            -> not counted
];
const log = [
  { id: "0xa", at: 90, valid: true },
  { id: "0xb", at: 250, valid: true },
  { id: "0xc", at: 50, valid: false },
];

const r = buildReport(7n, vault, swaps, log);
assert.equal(r.score, 25);
assert.match(r.hash, /^0x[0-9a-f]{64}$/);
assert.equal(buildReport(7n, vault, [], []).score, 0, "idle agent must not score 100");
assert.equal(buildReport(7n, vault, swaps.slice(0, 1), log).score, 100);
console.log("erc8004 ok");
