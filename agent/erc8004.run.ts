// Register each deployed agent in the ERC-8004 Identity Registry, ask an independent validator to score it,
// and post the Leash score to the Validation Registry. Run once per deployment: npx tsx erc8004.run.ts
// Registries (Base Sepolia, ERC-8004 reference deployment; checked on chain: the validation registry points at this identity registry).
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createWalletClient, decodeEventLog, encodeAbiParameters, keccak256, parseAbi, parseAbiItem, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chainFor } from "./chains.ts";
import { account, dep, pub, readLog } from "./common.ts";
import { buildReport } from "./erc8004.ts";

const IDENTITY: Address = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
const VALIDATION: Address = "0x8004Cb1BF31DAf7788923b405b754f57acEB4272";
const SITE = "https://leash-murex.vercel.app";
const NAMES = ["Balanced", "Cautious", "Active", "Strict"];
if (dep.chainId !== 84532) throw new Error("these registry addresses are for Base Sepolia");

const identityAbi = parseAbi(["function register(string agentURI) returns (uint256)", "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]);
const validationAbi = parseAbi([
  "function validationRequest(address validatorAddress, uint256 agentId, string requestURI, bytes32 requestHash)",
  "function validationResponse(bytes32 requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag)",
]);
const transport = (await import("viem")).http(process.env.RPC_URL);
const chain = chainFor(dep.chainId);
const owner = createWalletClient({ account: account("OWNER_PRIVATE_KEY"), chain, transport });
const validator = createWalletClient({ account: privateKeyToAccount(process.env.VALIDATOR_PRIVATE_KEY as Hex), chain, transport });
const done = async (hash: Hex) => { const rc = await pub.waitForTransactionReceipt({ hash }); if (rc.status !== "success") throw new Error(`reverted ${hash}`); return rc; };

const SWAPPED = parseAbiItem("event Swapped(bytes32 indexed decisionId, bool zeroForOne, uint256 amountIn, uint256 amountOut)");
async function swaps(vault: Address) {
  const latest = await pub.getBlockNumber(); const out = [];
  for (let b = BigInt(dep.fromBlock); b <= latest; b += 50_000n) {
    out.push(...await pub.getLogs({ address: vault, event: SWAPPED, fromBlock: b, toBlock: b + 49_999n < latest ? b + 49_999n : latest }));
  }
  return Promise.all(out.map(async (e) => ({
    decisionId: e.args.decisionId!, txHash: e.transactionHash,
    blockTime: Number((await pub.getBlock({ blockNumber: e.blockNumber })).timestamp),
  })));
}

const log = await readLog();
mkdirSync(new URL("../web/public/validation/", import.meta.url), { recursive: true });
const results = [];
for (const [i, vault] of (dep as unknown as { vaults: Address[] }).vaults.entries()) {
  const name = NAMES[i] ?? `Agent ${i + 1}`;
  const agentURI = `${SITE}/agents/${vault}`;
  const reg = await done(await owner.writeContract({ address: IDENTITY, abi: identityAbi, functionName: "register", args: [agentURI] }));
  const agentId = reg.logs.map((l) => { try { return decodeEventLog({ abi: identityAbi, ...l }); } catch { return null; } })
    .find((e) => e?.eventName === "Transfer")!.args.tokenId as bigint;

  const report = buildReport(agentId, vault, await swaps(vault), log);
  const file = `${vault}.json`;
  writeFileSync(new URL(`../web/public/validation/${file}`, import.meta.url), report.json);
  const responseURI = `${SITE}/validation/${file}`;
  const requestHash = keccak256(toHex(`${agentId}:${vault}:${reg.blockNumber}`));

  const req = await done(await owner.writeContract({ address: VALIDATION, abi: validationAbi, functionName: "validationRequest",
    args: [validator.account.address, agentId, agentURI, requestHash] }));
  const res = await done(await validator.writeContract({ address: VALIDATION, abi: validationAbi, functionName: "validationResponse",
    args: [requestHash, report.score, responseURI, report.hash, "leash-committed-reasoning"] }));
  console.log(`${name} agentId=${agentId} score=${report.score} register=${reg.transactionHash} response=${res.transactionHash}`);
  results.push({ name, vault, agentId: agentId.toString(), score: report.score, reportHash: report.hash, responseURI,
    registerTx: reg.transactionHash, requestTx: req.transactionHash, responseTx: res.transactionHash });
}
writeFileSync(new URL("../web/public/validation/index.json", import.meta.url), JSON.stringify({ identityRegistry: IDENTITY, validationRegistry: VALIDATION, validator: validator.account.address, agents: results }, null, 2));
process.exit(0);
