// Leash as an ERC-8004 validator. ERC-8004 reputation is opinions (Sybil-prone, per the spec itself);
// a Leash validation is a score anyone can recompute from public data:
//   - every on-chain swap of the agent's vault (LeashVault.Swapped events)
//   - the Hedera HCS decision log
// A swap counts as "committed" only if its reasoning was on HCS, hash-valid, BEFORE the swap's block.
import { createHash } from "node:crypto";
import { createWalletClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

export type SwapEvent = { decisionId: string; blockTime: number; txHash: string }; // blockTime: unix seconds
export type LogEntry = { id: string; at: number; valid: boolean }; // at: HCS consensus time, unix seconds

export function buildReport(agentId: bigint, vault: Address, swaps: SwapEvent[], log: LogEntry[]) {
  const firstSeen = new Map<string, number>();
  for (const e of log) if (e.valid && !firstSeen.has(e.id)) firstSeen.set(e.id, e.at);

  const trades = swaps.map((s) => {
    const at = firstSeen.get(s.decisionId);
    return { ...s, committed: at !== undefined && at < s.blockTime, reasoningAt: at ?? null };
  });
  const committed = trades.filter((t) => t.committed).length;
  // ponytail: no trades = 0, not 100. An agent can't earn a score by doing nothing.
  const score = trades.length ? Math.floor((100 * committed) / trades.length) : 0;

  const report = { type: "leash-validation-v1", agentId: agentId.toString(), vault, score, total: trades.length, committed, trades };
  const json = JSON.stringify(report);
  return { score, json, hash: `0x${createHash("sha256").update(json).digest("hex")}` as `0x${string}` };
}

const validationAbi = [{
  name: "validationResponse", type: "function", stateMutability: "nonpayable", outputs: [],
  inputs: [
    { name: "requestHash", type: "bytes32" }, { name: "response", type: "uint8" },
    { name: "responseURI", type: "string" }, { name: "responseHash", type: "bytes32" }, { name: "tag", type: "string" },
  ],
}] as const;

/** Post the score to the ERC-8004 Validation Registry. responseURI points at the published report JSON. */
export async function respond(registry: Address, requestHash: `0x${string}`, r: ReturnType<typeof buildReport>, responseURI: string) {
  const account = privateKeyToAccount(process.env.VALIDATOR_PRIVATE_KEY as `0x${string}`);
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(process.env.SEPOLIA_RPC) });
  return wallet.writeContract({
    address: registry, abi: validationAbi, functionName: "validationResponse",
    args: [requestHash, r.score, responseURI, r.hash, "leash-committed-reasoning"],
  });
}
