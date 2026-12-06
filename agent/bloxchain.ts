// Bloxchain governance for a Leash vault.
// Leash guards what the agent does (the v4 hook); Bloxchain guards what the humans do.
// The vault's immutable owner is an official Bloxchain BasicAccount, so every owner action
// (pause, limits, pools, withdraw) goes through role checks + a 1-day timelock enforced on-chain.
//
//   npx tsx bloxchain.ts                       # local demo chain (anvil 8545, after ./demo-up.sh)
//   BLOX_RPC=http://127.0.0.1:8546 npx tsx bloxchain.ts   # anvil --fork-url https://sepolia.base.org --port 8546
//   BLOX_RPC=$BASE_SEPOLIA_RPC npx tsx bloxchain.ts setup  # real network, keys from agent/.env
//   ... approve <txId> | cancel <txId>                     # after the 1-day timelock on a real network
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { toHex,
  createPublicClient, createWalletClient, encodeFunctionData, getAddress, getAbiItem, http, keccak256, parseAbi, toBytes,
  toFunctionSelector, toFunctionSignature, zeroAddress, type Abi, type AbiFunction, type Address, type Hex, type PrivateKeyAccount,
} from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia, foundry, sepolia } from "viem/chains";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import {
  BasicFactory, GuardController, MetaTransactionSigner, RuntimeRBAC, TxAction, GuardConfigActionType, RoleConfigActionType,
  basicFactorySendGasLimit, encodeAddFunctionToRole, encodeAddTargetToWhitelist, encodeAddWallet, encodeCreateRole,
  encodeRegisterFunction, explainError, getOfficialBasicMint, guardConfigBatchExecutionParams, resolveOfficialNetwork,
  roleConfigBatchExecutionParams, waitForTransactionAndAssertInner,
} from "@bloxchain/sdk";

const RPC = process.env.BLOX_RPC ?? "http://127.0.0.1:8545";
const local = /127\.0\.0\.1|localhost/.test(RPC);
const STATE = new URL("./bloxchain.json", import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const vaultJson = read("../contracts/out/LeashVault.sol/LeashVault.json");
const vaultAbi = vaultJson.abi as Abi;

// anvil's public test keys, ONLY against localhost; real networks read agent/.env
// derived from anvil's documented public seed phrase, so no key literal lives in the repo
const anvilKey = (addressIndex: number) =>
  toHex(mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex }).getHdKey().privateKey!);
const ANVIL: Record<string, Hex> = {
  BLOX_OWNER_KEY: anvilKey(0),
  AGENT_PRIVATE_KEY: anvilKey(1),
  BLOX_BROADCASTER_KEY: anvilKey(2),
  BLOX_RECOVERY_KEY: anvilKey(3),
  BLOX_PROPOSER_KEY: anvilKey(4),
  BLOX_REVIEWER_KEY: anvilKey(5),
};
const keyOf = (n: string) => {
  const k = local ? ANVIL[n] : (process.env[n] as Hex | undefined);
  if (!k) throw new Error(`set ${n} in agent/.env`);
  return k;
};
const [owner, agent, broadcaster, recovery, proposer, reviewer] =
  ["BLOX_OWNER_KEY", "AGENT_PRIVATE_KEY", "BLOX_BROADCASTER_KEY", "BLOX_RECOVERY_KEY", "BLOX_PROPOSER_KEY", "BLOX_REVIEWER_KEY"]
    .map((n) => privateKeyToAccount(keyOf(n)));

const transport = http(RPC);
const chainId = await createPublicClient({ transport }).getChainId();
const chain = { [base.id]: base, [baseSepolia.id]: baseSepolia, [sepolia.id]: sepolia, [foundry.id]: foundry }[chainId];
if (!chain) throw new Error(`chain ${chainId} has no Bloxchain catalog wired here`);
const pub = createPublicClient({ chain, transport });
const catalog = (official as any).catalog.contracts as Record<string, { address: Address }>;
const GCD = catalog.GuardControllerDefinitions.address;
const RBD = catalog.RuntimeRBACDefinitions.address;
const mirror = chainId === foundry.id; // the local demo chain has no official deployment: see mirrorOfficial()
const explorer = (Object.values((official as any).networks) as { chainId: number; explorer: string }[]).find((n) => n.chainId === chainId)?.explorer;
const txLink = (h: Hex) => (local ? `${h} (local)` : `${explorer}/tx/${h}`);

// The vault joins the Leash stack already on this chain (real hook + pool) when there is one.
const DEP = process.env.LEASH_DEPLOYMENTS ?? "./deployments.json"; // e.g. ./deployments.local.json for the local chain
const dep = existsSync(new URL(DEP, import.meta.url)) ? read(DEP) : undefined;
const stack = dep?.chainId === chainId ? dep : undefined;

const walletOf = (a: PrivateKeyAccount) => createWalletClient({ account: a, chain, transport });
const gc = (a: PrivateKeyAccount, acct: Address) => new GuardController(pub as never, walletOf(a) as never, acct, chain);
const rbac = (a: PrivateKeyAccount, acct: Address) => new RuntimeRBAC(pub as never, walletOf(a) as never, acct, chain);

// --- the vault functions the account governs (signatures read off the vault ABI) ---
const sig = (name: string) => toFunctionSignature(getAbiItem({ abi: vaultAbi, name }) as AbiFunction);
const GOVERNED = [
  { fn: "setAgent", op: "LEASH_SET_AGENT" },
  { fn: "setMandate", op: "LEASH_SET_MANDATE" },
  { fn: "setPoolAllowed", op: "LEASH_SET_POOL" },
  { fn: "withdraw", op: "LEASH_WITHDRAW" },
].map((g) => ({ ...g, sig: sig(g.fn), sel: toFunctionSelector(sig(g.fn)) as Hex }));
const gov = (fn: string) => GOVERNED.find((g) => g.fn === fn)!;
const OP = (name: string) => keccak256(toBytes(name)) as Hex;
const h4 = (s: string) => keccak256(toBytes(s)).slice(0, 10) as Hex;
const EXECUTE_WITH_TIMELOCK = h4("executeWithTimeLock(address,uint256,bytes4,bytes,uint256,bytes32)");
const APPROVE_TIMELOCK = h4("approveTimeLockExecution(uint256)");
const CANCEL_TIMELOCK = h4("cancelTimeLockExecution(uint256)");
const META = "((uint256,uint256,uint8,(address,address,uint256,uint256,bytes32,bytes4,bytes),bytes32,bytes32,(address,uint256,address,uint256)),(uint256,uint256,address,bytes4,uint8,uint256,uint256,address),bytes32,bytes,bytes)";
const GUARD_BATCH_META = h4(`guardConfigBatchRequestAndApprove(${META})`);
const GUARD_BATCH_EXEC = h4("executeGuardConfigBatch((uint8,bytes)[])");
const ROLE_BATCH_META = h4(`roleConfigBatchRequestAndApprove(${META})`);
const ROLE_BATCH_EXEC = h4("executeRoleConfigBatch((uint8,bytes)[])");
const bitmap = (acts: number[]) => acts.reduce((b, a) => b | (1 << a), 0);
const perm = (s: Hex, acts: number[]) => ({ functionSelector: s, grantedActionsBitmap: bitmap(acts), handlerForSelectors: [s] });
const PROPOSER = OP("LEASH_PROPOSER");
const REVIEWER = OP("LEASH_REVIEWER");

/**
 * Local demo chain only: copy the official catalog's bytecode from Base Sepolia to the same addresses.
 * ponytail: a lab mirror so the web app and e2e can drive a governed vault offline; the prize run is on
 * Base Sepolia itself (BLOX_RPC), which uses the real deployment and never reaches this.
 */
async function mirrorOfficial() {
  const src = createPublicClient({ chain: baseSepolia, transport: http(process.env.BLOX_MIRROR_RPC ?? "https://sepolia.base.org") });
  for (const { address } of Object.values(catalog)) {
    if (((await pub.getCode({ address })) ?? "0x") !== "0x") continue;
    const code = await src.getCode({ address });
    if (!code) throw new Error(`no code at ${address} on Base Sepolia`);
    await pub.request({ method: "anvil_setCode" as never, params: [address, code] as never });
  }
  console.log("mirrored the official Bloxchain catalog bytecode onto the local chain (lab only)");
}

async function warp(sec: number) {
  await pub.request({ method: "evm_increaseTime" as never, params: [sec] as never });
  await pub.request({ method: "evm_mine" as never, params: [] as never });
}

/** Owner signs a config batch, broadcaster submits it; asserts the inner status, not just the receipt. */
async function configBatch(acct: Address, kind: "guard" | "role", actions: { actionType: number; data: Hex }[]) {
  const signer = new MetaTransactionSigner(pub, undefined, acct, chain);
  const [metaSel, execSel, op, params] = kind === "guard"
    ? [GUARD_BATCH_META, GUARD_BATCH_EXEC, OP("CONTROLLER_CONFIG_BATCH"), guardConfigBatchExecutionParams(pub, GCD, actions as never)]
    : [ROLE_BATCH_META, ROLE_BATCH_EXEC, OP("ROLE_CONFIG_BATCH"), roleConfigBatchExecutionParams(pub, RBD, actions as never)];
  const mp = await gc(owner, acct).createMetaTxParams(acct, metaSel, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, owner.address);
  const unsigned = await signer.createUnsignedMetaTransactionForNew(
    { requester: owner.address, target: acct, value: 0n, gasLimit: kind === "guard" ? 6_000_000n : 0n, operationType: op, executionSelector: execSel, executionParams: params },
    mp,
  );
  const signed = await signer.signMetaTransaction(unsigned, owner.address, keyOf("BLOX_OWNER_KEY"));
  const opts = { from: broadcaster.address, gas: 10_000_000n };
  const r = kind === "guard"
    ? await gc(broadcaster, acct).guardConfigBatchRequestAndApprove(signed, opts)
    : await rbac(broadcaster, acct).roleConfigBatchRequestAndApprove(signed, opts);
  await waitForTransactionAndAssertInner(pub, r.hash);
  return r.hash;
}

async function setup() {
  if (mirror) await mirrorOfficial();
  // 1. Mint a governed account through BasicFactory (self-owner mint, pinned gas).
  const [factoryAddr, gas] = mirror
    ? [catalog.BasicFactory.address, 16_777_216n]
    : (() => { const net = resolveOfficialNetwork(official as never, chainId); return [getOfficialBasicMint(net).factory, basicFactorySendGasLimit(net)] as const; })();
  const factory = new BasicFactory(pub, walletOf(owner), factoryAddr, chain, gas);
  const mint = await factory.cloneBlox(
    { initialOwner: owner.address, broadcaster: broadcaster.address, recovery: recovery.address, timeLockPeriodSec: 86_400n },
    { from: owner.address },
  );
  const account = factory.cloneAddressFromReceipt(await mint.wait()) as Address;
  console.log(`governed account ${account}  mint ${txLink(mint.hash)}`);

  // 2. A Leash vault whose immutable owner is that account. On a chain with the Leash stack it uses the
  //    real PoolManager + hook, so limits and trading work; elsewhere it is governance-only.
  const [manager, hook] = stack ? [stack.manager, stack.hook] : ["0x0000000000000000000000000000000000000001", "0x0000000000000000000000000000000000000002"];
  const deploy = await walletOf(owner).deployContract({
    abi: vaultAbi, bytecode: vaultJson.bytecode.object as Hex, args: [manager, hook, account, agent.address],
  });
  const vault = (await pub.waitForTransactionReceipt({ hash: deploy })).contractAddress!;
  console.log(`LeashVault ${vault} (owner = account)  ${txLink(deploy)}`);
  if (stack && local) {
    // demo tokens are solmate MockERC20s: anyone can mint, which is the point of a demo token
    const mintAbi = parseAbi(["function mint(address to, uint256 value)"]);
    for (const t of [stack.currency0, stack.currency1]) {
      await pub.waitForTransactionReceipt({ hash: await walletOf(owner).writeContract({ address: t, abi: mintAbi, functionName: "mint", args: [vault, 100n * 10n ** 18n] }) });
    }
  }

  // 3. Register the vault functions and whitelist the vault for them (the guard sees (target, selector) only).
  const acts = [TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL];
  const G = GuardConfigActionType;
  const g = await configBatch(account, "guard", GOVERNED.flatMap((f) => [
    { actionType: G.REGISTER_FUNCTION, data: encodeRegisterFunction(pub, GCD, f.sig, f.op, acts) },
    { actionType: G.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GCD, f.sel, vault) },
  ]));
  console.log(`registered ${GOVERNED.map((f) => f.fn).join("/")}, whitelisted vault  ${txLink(g)}`);

  // 4. Roles: PROPOSER may only request; REVIEWER may only approve or cancel. The agent holds neither.
  const R = RoleConfigActionType;
  const add = (role: Hex, s: Hex, a: number[]) => ({ actionType: R.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(pub, RBD, role, perm(s, a)) });
  const req = [TxAction.EXECUTE_TIME_DELAY_REQUEST];
  const rev = [TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL];
  const r = await configBatch(account, "role", [
    { actionType: R.CREATE_ROLE, data: encodeCreateRole(pub, RBD, "LEASH_PROPOSER", 3n) },
    { actionType: R.CREATE_ROLE, data: encodeCreateRole(pub, RBD, "LEASH_REVIEWER", 3n) },
    { actionType: R.ADD_WALLET, data: encodeAddWallet(pub, RBD, PROPOSER, proposer.address) },
    { actionType: R.ADD_WALLET, data: encodeAddWallet(pub, RBD, REVIEWER, reviewer.address) },
    ...GOVERNED.flatMap((f) => [add(PROPOSER, f.sel, req), add(REVIEWER, f.sel, rev)]),
    add(PROPOSER, EXECUTE_WITH_TIMELOCK, req),
    add(REVIEWER, APPROVE_TIMELOCK, [TxAction.EXECUTE_TIME_DELAY_APPROVE]),
    add(REVIEWER, CANCEL_TIMELOCK, [TxAction.EXECUTE_TIME_DELAY_CANCEL]),
  ]);
  console.log(`roles LEASH_PROPOSER / LEASH_REVIEWER configured  ${txLink(r)}`);
  const state = { chainId, stack: stack ? getAddress(stack.hook) : null, account, vault, proposer: proposer.address, reviewer: reviewer.address };
  writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");
  return state;
}

/** Expect a revert; print the decoded reason. Throws if the call went through. */
async function rejected(label: string, f: () => Promise<unknown>) {
  try { await f(); } catch (e) {
    const viemName = (e as { walk?: (f: (x: unknown) => boolean) => { data?: { errorName?: string } } | null }).walk?.((x) => !!(x as { data?: { errorName?: string } })?.data?.errorName)?.data?.errorName;
    const why = explainError(e);
    console.log(`  REJECTED  ${label}: ${viemName ?? why.errorName ?? why.message.split("\n")[0]}`);
    return;
  }
  throw new Error(`expected a revert: ${label}`);
}

async function request(account: Address, vault: Address, fn: string, args: unknown[]) {
  const g = gov(fn);
  const data = encodeFunctionData({ abi: vaultAbi, functionName: fn, args });
  const r = await gc(proposer, account).executeWithTimeLock(vault, 0n, g.sel, `0x${data.slice(10)}`, 300_000n, OP(g.op), { from: proposer.address });
  const rc = await waitForTransactionAndAssertInner(pub, r.hash);
  const ev = keccak256(toBytes("TransactionEvent(uint256,bytes4,uint8,address,address,bytes32,bytes32)"));
  const txId = BigInt(rc.logs.find((l) => l.topics[0] === ev)!.topics[1]!);
  console.log(`  requested ${fn} → txId ${txId}  ${txLink(r.hash)}`);
  return txId;
}

async function approve(account: Address, vault: Address, txId: bigint) {
  const a = await gc(reviewer, account).approveTimeLockExecution(txId, { from: reviewer.address });
  await waitForTransactionAndAssertInner(pub, a.hash);
  const now = await pub.readContract({ address: vault, abi: vaultAbi, functionName: "agent" });
  console.log(`  ALLOWED   reviewer approved txId ${txId} after the timelock (vault.agent = ${now})  ${txLink(a.hash)}`);
}

/** Initial limits + pool, set the governed way. Local only (it skips the day by warping). */
async function initialRules(account: Address, vault: Address) {
  const key = { currency0: stack.currency0, currency1: stack.currency1, fee: stack.fee, tickSpacing: stack.tickSpacing, hooks: stack.hook };
  const now = BigInt((await pub.getBlock()).timestamp);
  const mandate = { owner: owner.address, maxInPerDay: 50n * 10n ** 18n, cosignAbove: 5n * 10n ** 18n, expiry: now + 60n * 86_400n, maxImpactBps: 100, active: true };
  console.log("\n-- initial rules, through the account --");
  const ids = [await request(account, vault, "setMandate", [mandate]), await request(account, vault, "setPoolAllowed", [key, true])];
  await warp(86_401);
  for (const id of ids) await approve(account, vault, id);
}

async function demo({ account, vault }: { account: Address; vault: Address }) {
  const agentNow = () => pub.readContract({ address: vault, abi: vaultAbi, functionName: "agent" }) as Promise<Address>;
  console.log(`\nagent before: ${await agentNow()}`);

  console.log("\n-- rejected on-chain --");
  await rejected("agent calls vault.withdraw directly (Leash onlyOwner)", () =>
    walletOf(agent).writeContract({ address: vault, abi: vaultAbi, functionName: "withdraw", args: [zeroAddress, 1n] }));
  await rejected("account owner key calls vault.setAgent directly (owner is the account, not a key)", () =>
    walletOf(owner).writeContract({ address: vault, abi: vaultAbi, functionName: "setAgent", args: [owner.address] }));
  await rejected("agent asks the account to withdraw (no LEASH_PROPOSER role)", () =>
    gc(agent, account).executeWithTimeLock(vault, 0n, gov("withdraw").sel, "0x", 200_000n, OP("LEASH_WITHDRAW"), { from: agent.address }));

  console.log("\n-- proposals --");
  const pause = await request(account, vault, "setAgent", [zeroAddress]);
  const drain = await request(account, vault, "withdraw", [stack?.currency0 ?? zeroAddress, 10n ** 18n]);
  await rejected("reviewer approves before the 1-day timelock", () => gc(reviewer, account).approveTimeLockExecution(pause, { from: reviewer.address }));
  await rejected("proposer approves its own request (no LEASH_REVIEWER role)", () => gc(proposer, account).approveTimeLockExecution(pause, { from: proposer.address }));

  const c = await gc(reviewer, account).cancelTimeLockExecution(drain, { from: reviewer.address });
  await waitForTransactionAndAssertInner(pub, c.hash);
  console.log(`  CANCELLED withdraw txId ${drain} by reviewer  ${txLink(c.hash)}`);

  if (!local) return console.log(`\nwait 24h, then: npx tsx bloxchain.ts approve ${pause}`);
  await warp(86_401);
  await approve(account, vault, pause);
  if (stack) {
    // put the agent back (through the account again) so the web app shows a live, governed agent
    const resume = await request(account, vault, "setAgent", [agent.address]);
    await warp(86_401);
    await approve(account, vault, resume);
  }
}

const [cmd, arg] = process.argv.slice(2);
const saved = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : undefined;
if (cmd === "approve" || cmd === "cancel") {
  if (!saved) throw new Error("run setup first");
  if (cmd === "approve") await approve(saved.account, saved.vault, BigInt(arg));
  else await waitForTransactionAndAssertInner(pub, (await gc(reviewer, saved.account).cancelTimeLockExecution(BigInt(arg), { from: reviewer.address })).hash);
} else {
  const s = await setup();
  if (stack && local) await initialRules(s.account, s.vault);
  if (cmd !== "setup") await demo(s);
}
