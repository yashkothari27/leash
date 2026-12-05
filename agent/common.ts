// Shared wiring: deployment file, viem clients, decision log, decoded revert names.
import "dotenv/config";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { toHex,
  BaseError, createPublicClient, createWalletClient, decodeErrorResult, encodeAbiParameters, http,
  keccak256, type Abi, type Address, type Hex,
} from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { chainFor } from "./chains.ts";
import { decisionId, hederaClient, logDecision, verifyLog, type Decision } from "./hcs.ts";
import type { LogEntry } from "./erc8004.ts";

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
export const dep = read("./deployments.json") as {
  chainId: number; fromBlock: number; manager: Address; hook: Address; vault: Address;
  currency0: Address; currency1: Address; fee: number; tickSpacing: number; poolId: Hex;
};
// VAULT picks which of the deployed agents' vaults to act for
if (process.env.VAULT) dep.vault = process.env.VAULT as Address;
export const vaultAbi = read("../contracts/out/LeashVault.sol/LeashVault.json").abi as Abi;
export const hookAbi = read("../contracts/out/LeashHook.sol/LeashHook.json").abi as Abi;
export const key = {
  currency0: dep.currency0, currency1: dep.currency1, fee: dep.fee, tickSpacing: dep.tickSpacing, hooks: dep.hook,
};

export const isLocal = dep.chainId === 31337;
const chain = chainFor(dep.chainId);
// RPC_URL (or legacy SEPOLIA_RPC) overrides the public endpoint; use a private one for real trading
const transport = http(isLocal ? undefined : process.env.RPC_URL ?? (chain.id === 11155111 ? process.env.SEPOLIA_RPC : undefined));
export const pub = createPublicClient({ chain, transport });

// anvil's public test keys: used ONLY on chain 31337, never as a fallback on a real network
// derived from anvil's documented public seed phrase, so no key literal lives in the repo
const anvilKey = (addressIndex: number) =>
  toHex(mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex }).getHdKey().privateKey!);
const ANVIL = {
  OWNER_PRIVATE_KEY: anvilKey(0),
  AGENT_PRIVATE_KEY: anvilKey(1),
} as const;
export function account(name: keyof typeof ANVIL) {
  const k = isLocal ? ANVIL[name] : (process.env[name] as Hex | undefined);
  if (!k) throw new Error(`set ${name} in agent/.env`);
  return privateKeyToAccount(k);
}
export const wallet = (name: keyof typeof ANVIL) => createWalletClient({ account: account(name), chain, transport });

// --- decision log: Hedera HCS when configured, otherwise a local file (demo only, NOT tamper-proof) ---
export const useHcs = !!(process.env.HEDERA_ACCOUNT_ID && process.env.HEDERA_PRIVATE_KEY && process.env.HCS_TOPIC_ID);
const LOCAL_LOG = new URL("./decisions.local.jsonl", import.meta.url);
let hedera: ReturnType<typeof hederaClient> | undefined;

export async function record(d: Decision): Promise<Hex> {
  let id: Hex;
  if (useHcs) id = (await logDecision((hedera ??= hederaClient()), process.env.HCS_TOPIC_ID!, d)).id;
  else {
    id = decisionId(d);
    appendFileSync(LOCAL_LOG, JSON.stringify({ at: Date.now() / 1000, id, ...d }) + "\n");
  }
  // block timestamps are whole seconds; wait so the trade's block is strictly after the log time
  await new Promise((r) => setTimeout(r, 1500));
  return id;
}

export async function readLog(): Promise<LogEntry[]> {
  if (useHcs) return verifyLog(process.env.HCS_TOPIC_ID!);
  if (!existsSync(LOCAL_LOG)) return [];
  return readFileSync(LOCAL_LOG, "utf8").trim().split("\n").map((line) => {
    const { at, id, ...d } = JSON.parse(line);
    return { at, id, valid: decisionId(d as Decision) === id };
  });
}

/** sqrtPriceX96 straight from PoolManager storage (StateLibrary: pools mapping is slot 6). */
export async function poolPrice(): Promise<number> {
  const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [dep.poolId, 6n]));
  const word = await pub.readContract({
    address: dep.manager, functionName: "extsload", args: [slot],
    abi: [{ name: "extsload", type: "function", stateMutability: "view", inputs: [{ name: "s", type: "bytes32" }], outputs: [{ type: "bytes32" }] }],
  });
  const sqrt = BigInt(word) & ((1n << 160n) - 1n);
  return (Number(sqrt) / 2 ** 96) ** 2;
}

const wrappedAbi = [{ type: "error", name: "WrappedError", inputs: [
  { name: "target", type: "address" }, { name: "selector", type: "bytes4" },
  { name: "reason", type: "bytes" }, { name: "details", type: "bytes" }] }] as const;

/** Human name of a revert, unwrapping the PoolManager's WrappedError around hook errors. */
export function why(e: unknown): string {
  if (!(e instanceof BaseError)) return String(e);
  const raw = (e.walk((x: any) => typeof x?.raw === "string" || typeof x?.data === "string") as any);
  let data: Hex | undefined = raw?.raw ?? raw?.data;
  try {
    const w = decodeErrorResult({ abi: wrappedAbi, data: data! });
    data = w.args[2] as Hex;
  } catch { /* not wrapped */ }
  try { return decodeErrorResult({ abi: [...hookAbi, ...vaultAbi], data: data! }).errorName; }
  catch { return e.shortMessage; }
}
