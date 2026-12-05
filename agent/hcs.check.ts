// Offline self-check: run with `npx tsx hcs.check.ts`
import assert from "node:assert";
import { decisionId, type Decision } from "./hcs.ts";

const d: Decision = {
  agent: "alpha.yash.eth",
  observed: { price: 1.01, b: 2, a: 1 },
  reasoning: "price above band",
  action: { pool: "0xabc", zeroForOne: true, amountIn: "1", minOut: "0.9" },
  ts: 1,
};
const reordered = { ts: 1, action: { minOut: "0.9", amountIn: "1", zeroForOne: true, pool: "0xabc" },
  reasoning: "price above band", observed: { a: 1, b: 2, price: 1.01 }, agent: "alpha.yash.eth" };

assert.equal(decisionId(d), decisionId(reordered), "key order must not change the hash");
assert.notEqual(decisionId(d), decisionId({ ...d, reasoning: "edited later" }), "tampering must change the hash");
assert.match(decisionId(d), /^0x[0-9a-f]{64}$/, "must fit bytes32");
console.log("hcs ok");

// a record split into two HCS chunks (arriving out of order) must be reassembled
import { joinChunks } from "./hcs.ts";
const b64 = (s: string) => Buffer.from(s).toString("base64");
const info = (number: number) => ({ initial_transaction_id: { t: 1 }, number, total: 2 });
const joined = joinChunks([
  { message: b64("world"), sequence_number: 2, consensus_timestamp: "11", chunk_info: info(2) },
  { message: b64("hello "), sequence_number: 1, consensus_timestamp: "10", chunk_info: info(1) },
]);
assert.deepEqual(joined, [{ seq: 2, at: 11, text: "hello world" }]);
console.log("chunks ok");
