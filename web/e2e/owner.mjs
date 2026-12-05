// Browser test of wallet connect + owner controls against the local chain.
// Needs: anvil, ../demo-up.sh, the API on :4000 and the web app on :3417. Run: npm run e2e

import { chromium } from "playwright";
const URL = "http://localhost:3417/agents/0xB7f8BC63BbcaD18155201308C8f3540b07f84F5e";
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const AGENT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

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

// --- owner ---
const ctx = await b.newContext({ viewport: { width: 1280, height: 1600 } });
await ctx.addInitScript(wallet, OWNER);
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
await p.goto(URL);
await p.getByText("Connect the owner's wallet").waitFor(); step("disconnected: shows owner hint");
await p.getByRole("button", { name: "Connect wallet" }).click();
await p.getByRole("button", { name: "Pause agent now" }).waitFor(); step("connected as owner: controls shown");

await p.getByRole("button", { name: "Pause agent now" }).click();
await p.getByText("Agent key: done.").waitFor();
await p.getByText("Paused: the owner switched this agent off").waitFor({ timeout: 15000 }); step("paused, page refreshed");

await p.getByRole("button", { name: "Resume agent" }).click();
await p.getByText("Enter a valid 0x address").waitFor(); step("resume: invalid address rejected inline");
await p.getByLabel("Agent address to resume with").fill(AGENT);
await p.getByRole("button", { name: "Resume agent" }).click();
await p.getByText("Active, rules enforced on chain").waitFor({ timeout: 15000 }); step("resumed");

await p.getByRole("textbox", { name: "Daily cap", exact: true }).fill("40");
await p.getByRole("textbox", { name: "Co-sign above", exact: true }).fill("80");
await p.getByRole("button", { name: "Save limits" }).click();
await p.getByText("Can't be above the daily cap.").waitFor(); step("limits: co-sign > cap rejected inline");
await p.getByRole("textbox", { name: "Co-sign above", exact: true }).fill("4");
await p.getByRole("button", { name: "Save limits" }).click();
await p.getByText("Limits: done.").waitFor();
await p.getByText(/\/ 40 tokens/).waitFor({ timeout: 15000 }); step("limits saved on chain: cap 40, co-sign 4");

const before = await p.getByText("Vault balance:").innerText();
await p.getByRole("textbox", { name: "Amount", exact: true }).fill("1.5");
await p.getByRole("button", { name: "Review withdrawal" }).click();
await p.getByText(/Send 1\.5 token 0 to your owner wallet/).waitFor(); step("withdraw: confirmation step shown");
await p.getByRole("button", { name: "Confirm" }).click();
await p.getByText("Withdrawal: done.").waitFor();
await p.waitForFunction((b) => !document.body.innerText.includes(b), before, { timeout: 15000 });
step(`withdrew 1.5 (${before} -> ${await p.getByText("Vault balance:").innerText()})`);
await p.getByRole("heading", { name: /owner controls/i }).scrollIntoViewIfNeeded();
if (process.argv[2]) await p.screenshot({ path: process.argv[2] });

// --- someone else ---
const ctx2 = await b.newContext();
await ctx2.addInitScript(wallet, AGENT);
const q = await ctx2.newPage();
await q.goto(URL);
await q.getByRole("button", { name: "Connect wallet" }).click();
await q.getByText(/Only the owner, .* can change this agent/).waitFor();
if (await q.getByRole("button", { name: "Pause agent now" }).count()) throw new Error("non-owner sees controls");
step("non-owner: read-only notice, no controls");
await b.close();
