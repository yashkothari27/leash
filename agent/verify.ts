// Recompute the agent's score from public data: Swapped events vs the decision log.
import { parseAbiItem } from "viem";
import { dep, pub, readLog, useHcs } from "./common.ts";
import { buildReport } from "./erc8004.ts";

// public RPCs cap the block range of one log query, so read in chunks
const event = parseAbiItem("event Swapped(bytes32 indexed decisionId, bool zeroForOne, uint256 amountIn, uint256 amountOut)");
const latest = await pub.getBlockNumber();
const getRange = (fromBlock: bigint) => pub.getLogs({
  address: dep.vault, event, fromBlock, toBlock: fromBlock + 49_999n < latest ? fromBlock + 49_999n : latest,
});
const events: Awaited<ReturnType<typeof getRange>> = [];
for (let b = BigInt(dep.fromBlock); b <= latest; b += 50_000n) events.push(...(await getRange(b)));
const swaps = await Promise.all(events.map(async (e) => ({
  decisionId: e.args.decisionId!, txHash: e.transactionHash,
  blockTime: Number((await pub.getBlock({ blockNumber: e.blockNumber })).timestamp),
})));
const r = buildReport(BigInt(process.env.AGENT_ID ?? 0), dep.vault, swaps, await readLog());
const { total, committed } = JSON.parse(r.json);
console.log(`source=${useHcs ? "Hedera mirror node" : "LOCAL FILE (demo only)"} trades=${total} committed=${committed} score=${r.score}/100 reportHash=${r.hash}`);
