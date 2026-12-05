// Browser test of the Bloxchain-governed owner view against the local chain.
// Needs: anvil + ./demo-up.sh, then `LEASH_DEPLOYMENTS=./deployments.local.json npx tsx bloxchain.ts` in agent/,
// the API on :4000 (LEASH_DEPLOYMENTS=agent/deployments.local.json) and the web app on :3417. Run: npm run e2e:governed

import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const blox = JSON.parse(readFileSync(new URL("../../agent/bloxchain.json", import.meta.url), "utf8"));
const PAGE = `http://localhost:3417/agents/${blox.vault}`;
const AGENT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // no role on the account
const rpc = (method, params = []) => fetch("http://127.0.0.1:8545", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());

// Minimal EIP-1193 wallet that forwards to anvil (which signs for its unlocked test accounts)
const wallet = (account) => {
  let id = 0;
  window.ethereum = {
    isMetaMask: true,
    on() {}, removeListener() {},
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [account];
      if (method === "wallet_requestPermissions" || method === "wallet_revokePermissions") return [];
      const r = await fetch("http://127.0.0.1:8545", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }).then((x) => x.json());
      if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code, data: r.error.data });
      return r.result;
    },
  };
};

const b = await chromium.launch();
const step = (s) => console.log("✓", s);
async function as(account) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1800 } });
  await ctx.addInitScript(wallet, account);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
  await p.goto(PAGE);
  await p.getByText("Connect the owner's wallet").waitFor(); // streamed panel hydrated before connecting
  await p.getByRole("button", { name: "Connect wallet" }).click();
  await p.getByText("This vault's owner is a Bloxchain account").waitFor();
  return p;
}
const requestId = async (p) => {
  const t = await p.getByText(/Request ID \d+/).innerText();
  return t.match(/Request ID (\d+)/)[1];
};

// --- proposer: request new limits and a withdrawal ---
const prop = await as(blox.proposer);
step("proposer: governed view shown, no direct owner controls");
if (await prop.getByRole("button", { name: "Pause agent now" }).count()) throw new Error("direct owner controls shown");

await prop.getByRole("textbox", { name: "Daily cap", exact: true }).fill("30");
await prop.getByRole("textbox", { name: "Co-sign above", exact: true }).fill("3");
await prop.getByRole("button", { name: "Request new limits" }).click();
await prop.getByText(/Requested\. Request ID \d+/).waitFor({ timeout: 15000 });
const limitsId = await requestId(prop); step(`proposer: limits requested (request ${limitsId})`);

await prop.getByRole("textbox", { name: "Amount", exact: true }).fill("2");
await prop.getByRole("button", { name: "Request withdrawal" }).click();
await prop.getByText(new RegExp(`Request ID (?!${limitsId}\\b)\\d+`)).waitFor({ timeout: 15000 });
const withdrawId = await requestId(prop); step(`proposer: withdrawal requested (request ${withdrawId})`);

// --- reviewer: too early, then cancel the withdrawal, then approve the limits after the wait ---
const rev = await as(blox.reviewer);
await rev.getByRole("textbox", { name: "Request ID" }).fill(limitsId);
await rev.getByRole("button", { name: "Approve" }).click();
const refused = rev.getByText(/Review: refused on chain/);
await refused.waitFor({ timeout: 15000 });
step(`reviewer: approve before the 1-day wait rejected (${(await refused.innerText()).slice(0, 120)})`);

await rev.getByRole("textbox", { name: "Request ID" }).fill(withdrawId);
await rev.getByRole("button", { name: "Cancel" }).click();
await rev.getByText("Review: done.").waitFor({ timeout: 15000 }); step("reviewer: withdrawal cancelled");

await rpc("evm_increaseTime", [86_401]); await rpc("evm_mine");
const rev2 = await as(blox.reviewer); // fresh session after the time jump
await rev2.getByRole("textbox", { name: "Request ID" }).fill(limitsId);
await rev2.getByRole("button", { name: "Approve" }).click();
await rev2.getByText("Review: done.").waitFor({ timeout: 15000 });
await rev2.getByText(/\/ 30 tokens/).first().waitFor({ timeout: 15000 }); step("reviewer: limits approved after the wait, page shows cap 30");

// --- agent key: holds no role, its request is refused on chain ---
const ag = await as(AGENT);
await ag.getByRole("button", { name: "Request pause" }).click();
const s = ag.getByText(/Requested\.|refused on chain|reverted/).first();
await s.waitFor({ timeout: 15000 });
if (/Requested\./.test(await s.innerText())) throw new Error("agent could request a pause");
step("agent: pause request refused on chain");

await b.close();
