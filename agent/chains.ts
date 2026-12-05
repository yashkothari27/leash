// Chains Leash runs on, picked by the deployment's chainId. RPC_URL overrides the default public RPC.
import { base, baseSepolia, foundry, sepolia, type Chain } from "viem/chains";

export const CHAINS: Record<number, Chain> = {
  [foundry.id]: { ...foundry, rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } } },
  [sepolia.id]: sepolia,
  [baseSepolia.id]: baseSepolia,
  [base.id]: base,
};

export function chainFor(id: number): Chain {
  const c = CHAINS[id];
  if (!c) throw new Error(`chain ${id} is not supported (use anvil, Sepolia, Base Sepolia or Base)`);
  return c;
}
