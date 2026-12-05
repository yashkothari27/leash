// Publish the vault's on-chain mandate to the agent's ENS name. ENS is on Ethereum L1 even when
// the vault trades on Base: ENS_CHAIN=sepolia (default) for testnets, mainnet for a Base mainnet agent.
// usage: npx tsx publish.ts alpha.yourname.eth
import "dotenv/config";
import { dep, hookAbi, isLocal, pub } from "./common.ts";
import { publicClient as ens, publishMandate, readMandate } from "./ens.ts";

const name = process.argv[2] ?? process.env.AGENT_ENS;
if (!name || isLocal) throw new Error("needs an ENS name and a testnet or mainnet deployment");
if (dep.chainId === 8453 && process.env.ENS_CHAIN !== "mainnet") {
  throw new Error("Base mainnet agent: set ENS_CHAIN=mainnet so the rules go on mainnet ENS");
}
const [, maxPerDay, , expiry] = (await pub.readContract({ address: dep.hook, abi: hookAbi, functionName: "mandates", args: [dep.vault] })) as readonly [string, bigint, bigint, bigint];
const hash = await publishMandate(name, {
  vault: dep.vault, maxInPerDay: maxPerDay.toString(), pools: [dep.poolId],
  expiry: Number(expiry), hcsTopic: process.env.HCS_TOPIC_ID ?? "",
});
await ens.waitForTransactionReceipt({ hash });
console.log(name, await readMandate(name));
