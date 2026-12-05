import { createConfig, http } from "wagmi";
import { base, baseSepolia, foundry, sepolia } from "wagmi/chains";
import { injected, walletConnect } from "wagmi/connectors";

const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID;

export const wagmiConfig = createConfig({
  chains: [foundry, baseSepolia, base, sepolia],
  connectors: [
    injected(),
    // WalletConnect (mobile wallets, QR) needs a free project id from cloud.reown.com
    ...(wcProjectId ? [walletConnect({ projectId: wcProjectId, showQrModal: true })] : []),
  ],
  transports: {
    [foundry.id]: http("http://127.0.0.1:8545"),
    [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC || undefined),
    // empty = the chain's public RPC, which is rate-limited; set your own for real use
    [baseSepolia.id]: http(process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC || undefined),
    [base.id]: http(process.env.NEXT_PUBLIC_BASE_RPC || undefined),
  },
  ssr: true,
});

declare module "wagmi" {
  interface Register { config: typeof wagmiConfig }
}

/** Only the functions the owner panel calls. */
export const vaultAbi = [
  { type: "function", name: "setAgent", stateMutability: "nonpayable", inputs: [{ name: "_agent", type: "address" }], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable",
    inputs: [{ name: "currency", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "setMandate", stateMutability: "nonpayable", outputs: [], inputs: [{
    name: "m", type: "tuple", components: [
      { name: "owner", type: "address" }, { name: "maxInPerDay", type: "uint128" }, { name: "cosignAbove", type: "uint128" },
      { name: "expiry", type: "uint64" }, { name: "maxImpactBps", type: "uint16" }, { name: "active", type: "bool" },
    ] }] },
  { type: "error", name: "NotOwner", inputs: [] },
] as const;
