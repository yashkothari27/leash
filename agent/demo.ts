// Rogue-agent demo: each attack must be refused on chain; then the owner co-signs one large trade.
import { parseEther, zeroAddress, zeroHash, encodeAbiParameters, type Hex } from "viem";
import { account, dep, hookAbi, key, pub, record, vaultAbi, wallet, why } from "./common.ts";

const agent = account("AGENT_PRIVATE_KEY");
const owner = account("OWNER_PRIVATE_KEY");
const swap = (args: unknown[]) =>
  pub.simulateContract({ account: agent, address: dep.vault, abi: vaultAbi, functionName: "swap", args });

async function mustFail(label: string, expected: string, run: () => Promise<unknown>) {
  try { await run(); } catch (e) {
    const got = why(e);
    console.log(`${got === expected ? "BLOCKED " : "UNEXPECTED "} ${label} -> ${got}`);
    if (got !== expected) process.exitCode = 1;
    return;
  }
  console.log(`NOT BLOCKED  ${label}`);
  process.exitCode = 1;
}

const big = parseEther("20");
await mustFail("prompt-injected: dump 20 tokens, minOut=0", "CosignRequired", () => swap([key, true, big, 0n, zeroHash, "0x"]));
await mustFail("route around the hook", "WrongHook", () => swap([{ ...key, hooks: zeroAddress }, true, 1n, 0n, zeroHash, "0x"]));
await mustFail("agent withdraws funds", "NotOwner", () =>
  pub.simulateContract({ account: agent, address: dep.vault, abi: vaultAbi, functionName: "withdraw", args: [dep.currency0, 1n] }));

// large trade with the owner's signature
const amount = parseEther("8");
const nonce = (await pub.readContract({ address: dep.hook, abi: hookAbi, functionName: "cosignNonce", args: [dep.vault] })) as bigint;
const deadline = (await pub.getBlock()).timestamp + 3600n;
const digest = (await pub.readContract({ address: dep.hook, abi: hookAbi, functionName: "cosignDigest", args: [dep.vault, dep.poolId, amount, nonce, deadline] })) as Hex;
const cosign = encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [deadline, await owner.sign({ hash: digest })]);

await mustFail("owner signed 8, agent sends 9", "BadCosign", () => swap([key, true, parseEther("9"), 0n, zeroHash, cosign]));

const id = await record({
  agent: process.env.AGENT_ENS ?? "alpha.leash.eth",
  observed: { note: "large rebalance" },
  reasoning: "demo: large trade approved by the owner",
  action: { pool: dep.poolId, zeroForOne: true, amountIn: amount.toString(), minOut: "0" },
  ts: Math.floor(Date.now() / 1000),
});
try {
  const { request } = await swap([key, true, amount, 0n, id, cosign]);
  const hash = await wallet("AGENT_PRIVATE_KEY").writeContract(request);
  console.log(`ALLOWED  co-signed 8-token trade -> ${(await pub.waitForTransactionReceipt({ hash })).status}`);
  await mustFail("replay the same signature", "BadCosign", () => swap([key, true, amount, 0n, id, cosign]));
} catch (e) { console.log(`co-signed trade failed: ${why(e)}`); process.exitCode = 1; }

// the Hedera client keeps the process alive; everything is awaited by now
process.exit(process.exitCode ?? 0);
