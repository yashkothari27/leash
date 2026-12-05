// Server-only client for the Nest API. The browser never talks to it directly.
import "server-only";

// API_BASE is the Vercel service binding; API_URL overrides it
const API = process.env.API_URL ?? (process.env.API_BASE ? new URL("api", process.env.API_BASE).href : "http://localhost:4000/api");

export type Mandate = {
  active: boolean; cosigner: string; expiry: number; maxImpactBps: number;
  maxInPerDay: string; cosignAbove: string; spentToday: string;
};
export type AgentSummary = {
  vault: string; name: string; paused: boolean; price: number; mandate: Mandate;
  score: number; total: number; logSource: "local" | "hedera";
};
export type Trade = {
  txHash: string; blockNumber: number; blockTime: number; decisionId: string; direction: "sell0" | "sell1";
  amountIn: string; amountOut: string; reasoning: string | null; loggedAt: number | null;
  status: "committed" | "hindsight" | "missing";
};
export type AgentDetail = Omit<AgentSummary, "total"> & {
  owner: string; agent: string; chainId: number; hook: string; poolId: string; blockTime: number;
  tokens: { token0: `0x${string}`; token1: `0x${string}` };
  balances: { token0: string; token1: string }; total: number; committed: number; trades: Trade[];
};
export type Attack = { id: string; title: string; detail: string; expect: string; blocked: boolean; reason: string | null };

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new ApiError(503, "The Leash API is not reachable. Start it with `npm run start:dev` in api/.");
  }
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? "No agent with that address." : `API error ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  agents: () => call<AgentSummary[]>("/agents"),
  agent: (vault: string) => call<AgentDetail>(`/agents/${encodeURIComponent(vault)}`),
  attacks: (vault: string) => call<Attack[]>(`/agents/${encodeURIComponent(vault)}/attacks`, { method: "POST" }),
};
