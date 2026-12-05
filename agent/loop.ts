// Agent loop: price -> decide -> clamp to mandate -> quote -> log reasoning -> swap with decisionId.
// usage: npx tsx loop.ts [ticks]
import { erc20Abi, formatEther, parseEther, zeroHash } from "viem";
import { account, dep, hookAbi, key, poolPrice, pub, record, useHcs, vaultAbi, wallet, why } from "./common.ts";
import { decide, MODEL, useModel } from "./decide.ts";

const TICKS = Number(process.argv[2] ?? 5);
const INTERVAL_MS = Number(process.env.INTERVAL_MS ?? 3000);
const AGENT_NAME = process.env.AGENT_ENS ?? "alpha.leash.eth";
const history: number[] = [];
const agent = account("AGENT_PRIVATE_KEY");
const send = wallet("AGENT_PRIVATE_KEY");

async function tick() {
  const block = await pub.getBlock();
  const now = BigInt(Math.max(Number(block.timestamp), Math.floor(Date.now() / 1000)));
  const price = await poolPrice();
  history.push(price);
  const [mandate, spent, bal0, bal1] = await Promise.all([
    pub.readContract({ address: dep.hook, abi: hookAbi, functionName: "mandates", args: [dep.vault] }) as Promise<readonly [string, bigint, bigint, bigint, number, boolean]>,
    pub.readContract({ address: dep.hook, abi: hookAbi, functionName: "spentOnDay", args: [dep.vault, now / 86400n] }) as Promise<bigint>,
    pub.readContract({ address: dep.currency0, abi: erc20Abi, functionName: "balanceOf", args: [dep.vault] }),
    pub.readContract({ address: dep.currency1, abi: erc20Abi, functionName: "balanceOf", args: [dep.vault] }),
  ]);
  const [, maxPerDay, cosignAbove] = mandate;
  const remaining = maxPerDay > spent ? maxPerDay - spent : 0n;
  const cap = remaining < cosignAbove ? remaining : cosignAbove;
  if (cap === 0n) return console.log("daily cap used up; holding");

  const choice = await decide({
    price, recentPrices: history.slice(-10),
    balance0: Number(formatEther(bal0)), balance1: Number(formatEther(bal1)), maxTrade: Number(formatEther(cap)),
  });

  // never trust the model's numbers: clamp to mandate and balance (the hook would reject anyway)
  const zeroForOne = choice.action === "sell0";
  const balance = zeroForOne ? bal0 : bal1;
  let amountIn = choice.action === "hold" || !(choice.amount > 0) ? 0n : parseEther(choice.amount.toFixed(18));
  if (amountIn > cap) amountIn = cap;
  if (amountIn > balance) amountIn = balance;

  const quote = async (minOut: bigint, id: `0x${string}`) =>
    pub.simulateContract({ account: agent, address: dep.vault, abi: vaultAbi, functionName: "swap", args: [key, zeroForOne, amountIn, minOut, id, "0x"] });
  const minOut = amountIn ? (((await quote(0n, zeroHash)).result as bigint) * 995n) / 1000n : 0n;

  const id = await record({
    agent: AGENT_NAME,
    observed: { price, block: block.number.toString() },
    reasoning: choice.reasoning,
    action: { pool: dep.poolId, zeroForOne, amountIn: amountIn.toString(), minOut: minOut.toString() },
    ts: Number(now),
  });
  if (!amountIn) return console.log(`hold: ${choice.reasoning}`);

  const hash = await send.writeContract((await quote(minOut, id)).request);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`${rc.status} ${zeroForOne ? "sell0" : "sell1"} ${formatEther(amountIn)} @ ${price.toFixed(6)} id=${id.slice(0, 10)} | ${choice.reasoning}`);
}

console.log(`decider=${useModel ? MODEL : "rule (offline)"} log=${useHcs ? "Hedera HCS" : "LOCAL FILE (demo only)"} vault=${dep.vault}`);
for (let i = 0; i < TICKS; i++) {
  try { await tick(); } catch (e) { console.log(`tick failed: ${why(e)}`); } // one bad tick must not stop the agent
  if (i < TICKS - 1) await new Promise((r) => setTimeout(r, INTERVAL_MS));
}

// the Hedera client keeps the process alive; everything is awaited by now
process.exit(process.exitCode ?? 0);
