// Display names and explorers for the chains Leash supports (safe for server and client).
import { base, baseSepolia, foundry, sepolia } from "viem/chains";

const all = [foundry, sepolia, baseSepolia, base];
export const chainName = (id: number) =>
  id === foundry.id ? "Local (anvil)" : all.find((c) => c.id === id)?.name ?? `Chain ${id}`;
export const isBase = (id: number) => id === base.id || id === baseSepolia.id;
export const txUrl = (id: number, hash: string) => {
  const ex = all.find((c) => c.id === id)?.blockExplorers?.default.url;
  return ex ? `${ex}/tx/${hash}` : null;
};
export const addressUrl = (id: number, addr: string) => {
  const ex = all.find((c) => c.id === id)?.blockExplorers?.default.url;
  return ex ? `${ex}/address/${addr}` : null;
};
