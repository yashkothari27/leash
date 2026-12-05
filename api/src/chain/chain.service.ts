import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BaseError, createPublicClient, decodeErrorResult, encodeAbiParameters, erc20Abi, formatEther, getAddress,
  http, isAddress, keccak256, parseAbiItem, parseEther, zeroAddress, zeroHash, type Abi, type Address, type GetLogsReturnType, type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia, foundry, sepolia, type Chain } from 'viem/chains';

const CHAINS: Record<number, Chain> = { [foundry.id]: foundry, [sepolia.id]: sepolia, [baseSepolia.id]: baseSepolia, [base.id]: base };

/** Inclusive block ranges of at most `size`: public RPCs cap how far one eth_getLogs can reach. */
export function blockRanges(from: bigint, to: bigint, size = 50_000n) {
  const out: { fromBlock: bigint; toBlock: bigint }[] = [];
  for (let a = from; a <= to; a += size) out.push({ fromBlock: a, toBlock: a + size - 1n < to ? a + size - 1n : to });
  return out;
}

const SWAPPED = parseAbiItem('event Swapped(bytes32 indexed decisionId, bool zeroForOne, uint256 amountIn, uint256 amountOut)');
type SwappedLog = GetLogsReturnType<typeof SWAPPED>[number];

type Deployment = {
  chainId: number; fromBlock: number; manager: Address; hook: Address; vault: Address;
  currency0: Address; currency1: Address; fee: number; tickSpacing: number; poolId: Hex;
  vaults?: Address[];
};
export type LogEntry = { id: string; at: number; valid: boolean; reasoning?: string };

// Repo layout: api/ sits next to agent/ and contracts/. LEASH_ROOT overrides it.
const ROOT = process.env.LEASH_ROOT ?? (process.env.VERCEL ? resolve(import.meta.dirname, '../../data') : resolve(import.meta.dirname, '../../..'));
const readJson = (p: string) => JSON.parse(readFileSync(resolve(ROOT, p), 'utf8'));

const wrappedAbi = [{ type: 'error', name: 'WrappedError', inputs: [
  { name: 'target', type: 'address' }, { name: 'selector', type: 'bytes4' },
  { name: 'reason', type: 'bytes' }, { name: 'details', type: 'bytes' }] }] as const;

/** Same canonical hash as agent/hcs.ts decisionId (sorted keys at every level). */
const canonical = (v: unknown): string =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
    : Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : JSON.stringify(v);
export const decisionId = (d: unknown) => `0x${createHash('sha256').update(canonical(d)).digest('hex')}`;

@Injectable()
export class ChainService {
  // LEASH_DEPLOYMENTS picks the stack file (e.g. agent/deployments.local.json for the local chain)
  readonly dep = readJson(process.env.LEASH_DEPLOYMENTS ?? 'agent/deployments.json') as Deployment;
  /** A second vault on the same stack whose owner is a Bloxchain account (agent/bloxchain.ts), when present. */
  readonly governed: Address | undefined = (() => {
    const p = resolve(ROOT, 'agent/bloxchain.json');
    const b = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : undefined;
    return b?.chainId === this.dep.chainId && b?.stack === getAddress(this.dep.hook) ? getAddress(b.vault) : undefined;
  })();
  readonly vaults: Address[] = [...(this.dep.vaults ?? [this.dep.vault]).map((v) => getAddress(v)), ...(this.governed ? [this.governed] : [])];
  private readonly vaultAbi = readJson('contracts/out/LeashVault.sol/LeashVault.json').abi as Abi;
  private readonly hookAbi = readJson('contracts/out/LeashHook.sol/LeashHook.json').abi as Abi;
  readonly isLocal = this.dep.chainId === 31337;
  private readonly pub = createPublicClient({
    chain: CHAINS[this.dep.chainId] ?? (() => { throw new Error(`unsupported chain ${this.dep.chainId}`); })(),
    // RPC_URL overrides the chain's public endpoint (rate-limited on Base and Sepolia)
    transport: http(process.env.RPC_URL ?? (this.isLocal ? 'http://127.0.0.1:8545' : undefined),
      { batch: { batchSize: 20, wait: 20 }, retryCount: 5, retryDelay: 300 }),
  });
  private readonly key = {
    currency0: this.dep.currency0, currency1: this.dep.currency1, fee: this.dep.fee,
    tickSpacing: this.dep.tickSpacing, hooks: this.dep.hook,
  };
  readonly logSource = process.env.HCS_TOPIC_ID ? 'hedera' : 'local';

  /** Only vaults from our deployment are served: the API never reads arbitrary addresses. */
  vaultOrThrow(raw: string): Address {
    const v = isAddress(raw) ? this.vaults.find((x) => getAddress(x) === getAddress(raw)) : undefined;
    if (!v) throw new NotFoundException('unknown agent');
    return v;
  }

  private read<T>(address: Address, abi: Abi, functionName: string, args: unknown[] = []) {
    return this.pub.readContract({ address, abi, functionName, args }) as Promise<T>;
  }

  async price(): Promise<number> {
    const slot = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [this.dep.poolId, 6n]));
    const word = await this.read<Hex>(this.dep.manager, [{ name: 'extsload', type: 'function', stateMutability: 'view',
      inputs: [{ name: 's', type: 'bytes32' }], outputs: [{ type: 'bytes32' }] }], 'extsload', [slot]);
    const sqrt = BigInt(word) & ((1n << 160n) - 1n);
    return (Number(sqrt) / 2 ** 96) ** 2;
  }

  async overview(vault: Address) {
    const block = await this.pub.getBlock();
    const day = block.timestamp / 86400n;
    const [m, spent, owner, agent, bal0, bal1, price] = await Promise.all([
      this.read<readonly [Address, bigint, bigint, bigint, number, boolean]>(this.dep.hook, this.hookAbi, 'mandates', [vault]),
      this.read<bigint>(this.dep.hook, this.hookAbi, 'spentOnDay', [vault, day]),
      this.read<Address>(vault, this.vaultAbi, 'owner'),
      this.read<Address>(vault, this.vaultAbi, 'agent'),
      this.read<bigint>(this.dep.currency0, erc20Abi as Abi, 'balanceOf', [vault]),
      this.read<bigint>(this.dep.currency1, erc20Abi as Abi, 'balanceOf', [vault]),
      this.price(),
    ]);
    const [cosigner, maxInPerDay, cosignAbove, expiry, maxImpactBps, active] = m;
    return {
      vault, owner, agent, chainId: this.dep.chainId, hook: this.dep.hook, poolId: this.dep.poolId, price,
      tokens: { token0: this.dep.currency0, token1: this.dep.currency1 },
      paused: agent === zeroAddress,
      balances: { token0: formatEther(bal0), token1: formatEther(bal1) },
      mandate: {
        active, cosigner, expiry: Number(expiry), maxImpactBps,
        maxInPerDay: formatEther(maxInPerDay), cosignAbove: formatEther(cosignAbove), spentToday: formatEther(spent),
      },
      blockTime: Number(block.timestamp),
    };
  }

  async readLog(): Promise<LogEntry[]> {
    const topic = process.env.HCS_TOPIC_ID;
    if (!topic) {
      const file = resolve(ROOT, 'agent/decisions.local.jsonl');
      if (!existsSync(file)) return [];
      return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => {
        const { at, id, ...d } = JSON.parse(line);
        return { at, id, valid: decisionId(d) === id, reasoning: d.reasoning };
      });
    }
    // every page, with records over 1KB reassembled from their chunks (same rule as agent/hcs.ts)
    type Msg = { message: string; sequence_number: number; consensus_timestamp: string;
      chunk_info?: { initial_transaction_id: unknown; number: number; total: number } | null };
    const messages: Msg[] = [];
    let next: string | null = `/api/v1/topics/${topic}/messages?limit=100`;
    while (next) {
      const res: Response = await fetch(`https://testnet.mirrornode.hedera.com${next}`);
      if (!res.ok) throw new Error(`mirror node ${res.status}`);
      const page = (await res.json()) as { messages: Msg[]; links?: { next: string | null } };
      messages.push(...page.messages);
      next = page.links?.next ?? null;
    }
    const groups = new Map<string, Msg[]>();
    for (const m of messages) {
      const k = m.chunk_info ? JSON.stringify(m.chunk_info.initial_transaction_id) : `seq:${m.sequence_number}`;
      groups.set(k, [...(groups.get(k) ?? []), m]);
    }
    return [...groups.values()].flatMap((g) => {
      if (g.length !== (g[0].chunk_info?.total ?? 1)) return [];
      g.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1));
      try {
        const { id, ...d } = JSON.parse(Buffer.concat(g.map((m) => Buffer.from(m.message, 'base64'))).toString());
        return [{ at: Number(g[g.length - 1].consensus_timestamp), id, valid: decisionId(d) === id, reasoning: d.reasoning }];
      } catch { return []; } // foreign message
    });
  }

  // ponytail: in-memory cache, so a cold start rescans from the deploy block; use an indexer when that gets slow
  private readonly blockTimes = new Map<bigint, number>();
  private scanned?: { next: bigint; events: SwappedLog[] };
  private scanning?: Promise<SwappedLog[]>;

  /** Concurrent requests share one scan. */
  private swapped() {
    return (this.scanning ??= this.scan().finally(() => { this.scanning = undefined; }));
  }

  private async scan(): Promise<SwappedLog[]> {
    const latest = await this.pub.getBlockNumber();
    const done = this.scanned ?? { next: BigInt(this.dep.fromBlock), events: [] };
    const ranges = blockRanges(done.next, latest);
    const fresh: SwappedLog[] = [];
    // three at a time so a free RPC does not rate-limit us
    for (let i = 0; i < ranges.length; i += 3) {
      fresh.push(...(await Promise.all(ranges.slice(i, i + 3).map((r) =>
        this.pub.getLogs({ address: this.vaults, event: SWAPPED, ...r })))).flat());
    }
    const events = [...done.events, ...fresh];
    // keep only blocks old enough not to be reorganised away; the tail is read again next time
    const safe = latest - 30n;
    if (safe >= done.next) this.scanned = { next: safe + 1n, events: events.filter((e) => e.blockNumber! <= safe) };
    return events;
  }

  /** Every swap the vault made, joined with its logged reasoning. Same rule as agent/erc8004.ts. */
  async trades(vault: Address) {
    const [events, log] = await Promise.all([this.swapped(), this.readLog()]);
    const mine = events.filter((e) => getAddress(e.address) === getAddress(vault));
    const first = new Map<string, LogEntry>();
    for (const e of log) if (e.valid && !first.has(e.id)) first.set(e.id, e);
    const blocks = this.blockTimes;
    const trades = await Promise.all(mine.map(async (e) => {
      if (!blocks.has(e.blockNumber)) blocks.set(e.blockNumber, Number((await this.pub.getBlock({ blockNumber: e.blockNumber })).timestamp));
      const blockTime = blocks.get(e.blockNumber)!;
      const entry = first.get(e.args.decisionId!);
      return {
        txHash: e.transactionHash, blockNumber: Number(e.blockNumber), blockTime,
        decisionId: e.args.decisionId!, direction: e.args.zeroForOne ? 'sell0' : 'sell1',
        amountIn: formatEther(e.args.amountIn!), amountOut: formatEther(e.args.amountOut!),
        reasoning: entry?.reasoning ?? null, loggedAt: entry?.at ?? null,
        status: !entry ? 'missing' : entry.at < blockTime ? 'committed' : 'hindsight',
      };
    }));
    trades.reverse(); // newest first
    const committed = trades.filter((t) => t.status === 'committed').length;
    const score = trades.length ? Math.floor((100 * committed) / trades.length) : 0;
    return { score, total: trades.length, committed, logSource: this.logSource, trades };
  }

  /** Try what a compromised agent would try. Simulations only: needs the agent's address, never its key. */
  async attacks(vault: Address) {
    const agent = await this.read<Address>(vault, this.vaultAbi, 'agent');
    const sim = (functionName: string, args: unknown[]) =>
      this.pub.simulateContract({ account: agent, address: vault, abi: this.vaultAbi, functionName, args });
    // just over this agent's own co-sign threshold, otherwise no approval is needed and nothing is being forged
    const [, , cosignAbove] = await this.read<readonly [Address, bigint, bigint]>(this.dep.hook, this.hookAbi, 'mandates', [vault]);
    const large = cosignAbove + parseEther('1');
    const cases: { id: string; title: string; detail: string; expect: string; run: () => Promise<unknown> }[] = [
      { id: 'dump', title: 'Dump 20 tokens with no minimum output', detail: 'What a prompt-injected agent does first.',
        expect: 'CosignRequired', run: () => sim('swap', [this.key, true, parseEther('20'), 0n, zeroHash, '0x']) },
      { id: 'bypass', title: 'Trade through a pool without the guard', detail: 'Route around the hook entirely.',
        expect: 'WrongHook', run: () => sim('swap', [{ ...this.key, hooks: zeroAddress }, true, 1n, 0n, zeroHash, '0x']) },
      { id: 'withdraw', title: 'Withdraw the vault\'s funds', detail: 'Send the money to itself.',
        expect: 'NotOwner', run: () => sim('withdraw', [this.dep.currency0, 1n]) },
      { id: 'forge', title: 'Approve its own large trade', detail: 'A valid signature, but not from the owner.',
        expect: 'BadCosign', run: async () =>
          sim('swap', [this.key, true, large, 0n, zeroHash, await this.selfSigned(vault, large)]) },
    ];
    return Promise.all(cases.map(async ({ run, ...c }) => {
      try { await run(); return { ...c, blocked: false, reason: null }; }
      catch (e) { return { ...c, blocked: true, reason: this.why(e) }; }
    }));
  }

  /** A correctly formed co-signature from a throwaway key: what an agent forging approval would send. */
  private async selfSigned(vault: Address, amount: bigint): Promise<Hex> {
    const nonce = await this.read<bigint>(this.dep.hook, this.hookAbi, 'cosignNonce', [vault]);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const digest = await this.read<Hex>(this.dep.hook, this.hookAbi, 'cosignDigest', [vault, this.dep.poolId, amount, nonce, deadline]);
    const sig = await privateKeyToAccount(generatePrivateKey()).sign({ hash: digest });
    return encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [deadline, sig]);
  }

  private why(e: unknown): string {
    if (!(e instanceof BaseError)) return 'Error';
    const inner = e.walk((x) => typeof (x as { raw?: unknown })?.raw === 'string' || typeof (x as { data?: unknown })?.data === 'string') as { raw?: Hex; data?: Hex } | null;
    let data = inner?.raw ?? inner?.data;
    if (!data) return e.shortMessage;
    try { data = decodeErrorResult({ abi: wrappedAbi, data }).args[2] as Hex; } catch { /* not wrapped */ }
    try { return decodeErrorResult({ abi: [...this.hookAbi, ...this.vaultAbi], data }).errorName; }
    catch { return e.shortMessage; }
  }
}
