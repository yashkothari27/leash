// The mandate is published as an ENS text record on the agent's subname, so anyone
// (a user, a marketplace, another agent) can read what an agent may do before trusting it.
import { createPublicClient, createWalletClient, http, namehash, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet, sepolia } from "viem/chains";
import { normalize } from "viem/ens";

export type Mandate = {
  vault: Address; // LeashVault holding the funds
  maxInPerDay: string;
  pools: string[]; // allowed PoolIds
  expiry: number;
  hcsTopic: string; // where the decision log lives
};

export const MANDATE_KEY = "xyz.leash.mandate";

const resolverAbi = [
  { name: "setText", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "node", type: "bytes32" }, { name: "key", type: "string" }, { name: "value", type: "string" }], outputs: [] },
] as const;

// ENS lives on Ethereum L1 even when the vault trades on Base: Sepolia ENS for testnets, mainnet ENS for production.
const ensChain = process.env.ENS_CHAIN === "mainnet" ? mainnet : sepolia;
const ensRpc = process.env.ENS_RPC ?? (ensChain === sepolia ? process.env.SEPOLIA_RPC : undefined);
export const publicClient = createPublicClient({ chain: ensChain, transport: http(ensRpc) });

export async function publishMandate(name: string, m: Mandate) {
  const account = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as `0x${string}`);
  const wallet = createWalletClient({ account, chain: ensChain, transport: http(ensRpc) });
  const resolver = await publicClient.getEnsResolver({ name: normalize(name) });
  return wallet.writeContract({
    address: resolver, abi: resolverAbi, functionName: "setText",
    args: [namehash(normalize(name)), MANDATE_KEY, JSON.stringify(m)],
  });
}

export async function readMandate(name: string): Promise<Mandate | null> {
  const raw = await publicClient.getEnsText({ name: normalize(name), key: MANDATE_KEY });
  return raw ? JSON.parse(raw) : null;
}
