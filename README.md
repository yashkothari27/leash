# Leash — verifiable guardrails for AI agent traders

**Live demo:** https://leash-murex.vercel.app (Base Sepolia)

> Don't trust the agent. Verify its rules, and verify its record.

## Real problems (evidence, Nov 2026)

**1. Agents get talked into moving money.** On May 4, 2026 an attacker posted a Morse-code prompt on X aimed at
Grok and Bankrbot. The agent moved 3B DRB tokens out of a verified wallet (about $155K–204K depending on the source).
No contract bug was involved: the model was tricked, after a gifted NFT had unlocked more tool permissions for it.
AIXBT lost about $330K earlier to social engineering.
→ **Leash:** the agent key can't withdraw or change its own permissions; only the owner key can. Every swap is
capped by the pool hook, whatever the model believes.

**2. Defenses inside the model don't hold.** *Real AI Agents with Fake Memories* (Patlan et al., Princeton, 2025)
built CrAIBench: 150+ blockchain tasks and 500+ attacks. It shows memory injection beats prompt injection on every
model tested. Prompt-level defenses and detectors "only provide limited protection when stored context is corrupted";
the best detector tested missed about half of malicious memory updates. *TradeTrap* (Shanghai AI Lab, Dec 2025):
tampering with a trading agent's stored state turned a +0.91% return into −61% with a 92% max drawdown. No
built-in risk control fired, because the risk logic read the same corrupted state.
→ **Leash:** the limits live outside the model, in the Uniswap v4 pool. The owner sets the price-impact limit, so a
poisoned agent that sets `minOut = 0` still can't dump into a bad price.

**3. "All or nothing" control.** Today an owner either approves every trade or trusts the agent fully.
→ **Leash:** small trades run on their own. Above a threshold the owner sets, the pool requires an owner signature
bound to that vault, pool, size and nonce, so it can't be replayed or reused for a bigger trade.

**4. Fake and cherry-picked track records.** Fake bot dashboards stream invented PnL. Existing fixes (wallet PnL
readers, exchange-API sync, ZK PnL proofs) prove a record is *authentic*, but not *complete*: an agent can trade from
many wallets and show only the winners. The *SoK: AI Agents for Blockchain* (BCCA 2025) says "current systems lack
standardized frameworks for recording decision rationales" and calls for blockchain-native audit logs as **open
research**. The *SoK on Agentic Commerce* (Apr 2026) asks for "tamper-evident audit trails" that include the LLM's
reasoning, and notes over $3M of agent-to-agent payments on Virtuals/ACP "without any escrow or verification".
→ **Leash:** one ENS name binds to one vault, and its funds can only trade through that vault. Every swap carries a
`decisionId` whose reasoning was logged on Hedera **before** the trade ran (HCS consensus time < block time).
The record is complete for that capital, written before the outcome was known, and can't be edited.

**Fits Devcon 8.** Vitalik's opening keynote (Nov 3, 2026) argued for technology people can *verify* rather than
*trust*, and warned that AI security is drifting toward "safety through domination" by a few providers. Hosted
agent-wallet policy engines are exactly that kind of trusted provider. Leash's rules are public in ENS, enforced by
the pool, and audited on a public log.

**5. Agent reputation can be gamed, and Devcon 8 said so.** ERC-8004 (agent identity, reputation and validation;
contracts on mainnet since Jan 2026) came up in almost every agent talk at Devcon 8. The consensus from those talks:
*registration works, reputation is the hard part.* The ERC-8004 spec itself warns "Sybil attacks are possible,
inflating the reputation of fake agents," because its reputation is opinions anyone can post.
→ **Leash is an ERC-8004 validator built on facts, not opinions.** Its 0–100 score is the share of the agent's
on-chain swaps whose reasoning was on Hedera, hash-valid, *before* the swap's block. Anyone can recompute it from
public data (Swapped events plus the HCS mirror node), so fake reviewers can't inflate it. The report hash is posted
with `validationResponse`, so any ERC-8004 marketplace can read it. An idle agent scores 0, not 100.

## What exists already, and the gap
Session keys (ERC-4337 / ERC-7715), Coinbase Agentic Wallets, Biconomy and ZeroDev cap **wallet spending**.
Safe announced a Policy Engine at Devcon 8 that puts bounds on signers and agents, again at the **wallet**.
ERC-8004 gives identity and a validation slot but no validator that measures behaviour. None of these enforce rules
**in the trading venue**, publish them **for outsiders to read**, or link each trade to **reasoning committed before
the result**. Leash adds those on top of existing wallets, so it complements them rather than competing.

| Rule | Where enforced | Who sets it |
|---|---|---|
| Daily cap, expiry, pool allowlist | Uniswap v4 `beforeSwap` | Owner |
| Max price impact | Uniswap v4 `afterSwap` | Owner (the agent can't loosen it) |
| Co-sign above threshold | `beforeSwap`, ECDSA over hookData | Owner signs per trade |
| No withdraw, kill switch | LeashVault | Owner |
| Reasoning logged before the trade | Hedera HCS + `decisionId` | Agent, checked by anyone |
| Reputation that can't be Sybil'd | ERC-8004 `validationResponse` | Recomputable by anyone |

**One protocol, four layers, one sponsor each:** ENS = public rules · Uniswap v4 = enforcement ·
Hedera = record written before the outcome · ERC-8004 = portable reputation.

## What is live today
- **Demo:** https://leash-murex.vercel.app, four agents (Balanced, Cautious, Active, Strict) on Base Sepolia, each with its own limits.
- **Decisions:** `openai/gpt-oss-120b` on Groq. For this testnet demo the prompt asks for small probe trades when the price is flat.
- **Log:** Hedera testnet topic `0.0.11749256`.
- **Live on Base Sepolia:** ERC-8004. All four agents are registered in the Identity Registry, and Leash posts each one's score with `validationResponse` (see the ERC-8004 card on each agent page, or `web/public/validation/index.json`).
- **Live on Sepolia ENS:** each agent's mandate is the `xyz.leash.mandate` text record on its own name: `balancedleash.eth`, `cautiousleash.eth`, `activeleash.eth`, `strictleash.eth` (ENSv2 names on a PermissionedResolver at `0x0CDC5C05cc5cb797921cdcC7399803731014D333`). Read with `getEnsText({ name: "strictleash.eth", key: "xyz.leash.mandate" })`.
- **Deploy:** `./deploy-vercel.sh` (pushing to GitHub does not deploy).

## Layout
- `contracts/src/LeashHook.sol`: v4 hook (all the rules above)
- `contracts/src/LeashVault.sol`: holds funds; the agent can only `swap` through hooked pools
- `agent/hcs.ts`: decision hashing, HCS logging, mirror-node verifier (returns consensus time)
- `agent/ens.ts`: publishes and reads the mandate as ENS text record `xyz.leash.mandate`
- `agent/loop.ts` / `decide.ts`: agent loop (a model on Groq, or an offline rule); `demo.ts` attacks; `verify.ts` score
- `contracts/script/Deploy.s.sol`: mines the hook address, creates tokens, pool, liquidity and vault
- `agent/erc8004.ts`: ERC-8004 validator; score from Swapped events + HCS log, posted via `validationResponse`

## Run the full demo locally (no keys needed)
```
cd contracts && forge install uniswap/v4-periphery --no-git && forge build && cd ../agent && npm i && cd .. && ./demo.sh
```
Deploys to a fresh anvil chain, runs the agent loop, runs the rogue-agent attacks (each refused on chain), co-signs
one large trade and recomputes the score. Offline mode uses a **simple rule** instead of an LLM and a **local file**
instead of Hedera, so it proves the guardrails, not the tamper-proof log.

Checks: `cd contracts && forge test` (13) · `cd agent && npx tsx hcs.check.ts && npx tsx erc8004.check.ts`

## Run the app (Next.js + NestJS)
```
anvil                                  # terminal 1: local chain
./demo-up.sh                           # deploy + 6 agent trades
cd api && npm i && npm run build && PORT=4000 node dist/main.js      # terminal 2: API on :4000
cd web && npm i && npm run build && API_URL=http://localhost:4000/api npx next start -p 3417   # terminal 3
```
- `api/` (NestJS 12): `GET /api/agents`, `GET /api/agents/:vault` (rules, balances, trade record, score),
  `POST /api/agents/:vault/attacks` (simulates 4 rogue-agent attacks; read-only, needs no keys). Tests: `npm test`, `npm run test:e2e` (needs the chain).
- `web/` (Next.js 16, Cache Components): agent directory, agent page with the rules the pool enforces, a
  "Try to break it" red-team panel, and the trade record with verified/hindsight/missing status per trade.
- **Wallet + owner controls**: "Connect wallet" in the header (any browser wallet; WalletConnect when
  `NEXT_PUBLIC_WC_PROJECT_ID` is set in `web/.env`). When the connected address is the vault owner, the agent page shows
  pause/resume, edit limits and withdraw. Everyone else sees a read-only notice. Locally, import anvil account #0 into
  MetaMask (public test key, owner) and add network `http://127.0.0.1:8545`, chain 31337.
  Browser test: `cd web && npm run e2e` (it changes on-chain state: sets the cap to 40 and withdraws 1.5).
- If `npm i` fails on a missing `@babel/*` version, install with `--before=2026-12-02T17:00:00Z` (a half-published Babel release on Dec 2, 2026).

## Run on testnets
```
cp agent/.env.example agent/.env        # fill in keys
cd agent && npx tsx topic.ts            # once: creates the HCS topic, copy the id into .env
cd ../contracts && set -a && source ../agent/.env && set +a
PRIVATE_KEY=$OWNER_PRIVATE_KEY \
  AGENT_ADDRESS=$(cast wallet address --private-key $AGENT_PRIVATE_KEY) \
  forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC --broadcast
cd ../agent && npx tsx publish.ts $AGENT_ENS && npx tsx loop.ts 10 && npx tsx demo.ts && npx tsx verify.ts
```

## Run on Base
Same steps as above. The deploy script picks the Uniswap v4 PoolManager for the chain itself
(Sepolia, Base Sepolia 84532, Base 8453), so you don't set `POOL_MANAGER`.
```
# Base Sepolia: set RPC_URL=https://sepolia.base.org (or your own) in agent/.env
cd contracts && PRIVATE_KEY=$OWNER_PRIVATE_KEY AGENT_ADDRESS=$(cast wallet address --private-key $AGENT_PRIVATE_KEY) \
  forge script script/Deploy.s.sol --rpc-url $RPC_URL --broadcast
# Base mainnet (real money): the script refuses unless ALLOW_MAINNET=true
```
- ENS stays on Ethereum L1: `publish.ts` writes the rules to Sepolia ENS (default) or mainnet ENS
  (`ENS_CHAIN=mainnet`, required for a Base mainnet agent). The text record points at the Base vault.
- The API and web app read `chainId` from `agent/deployments.json`; set `RPC_URL` for the API and optionally
  `NEXT_PUBLIC_BASE_RPC` / `NEXT_PUBLIC_BASE_SEPOLIA_RPC` for the wallet. Tx and vault links go to Basescan.

## Bloxchain: governing the owner

Leash guards what the agent does; [Bloxchain](https://github.com/PracticalParticle/Bloxchain-Protocol) guards what the humans do. A governed vault's immutable `owner` is a `BasicAccount` minted from the official `BasicFactory` (`@bloxchain/sdk` 2.0.2, `@bloxchain/contracts` 2.0.0, CreateX catalog `createx-v1.1.0`). Every owner action goes through that account:

| Role | Can do |
|---|---|
| `LEASH_PROPOSER` | request `setAgent`, `setMandate`, `setPoolAllowed`, `withdraw` (`executeWithTimeLock`) |
| `LEASH_REVIEWER` | approve after the 1-day timelock, or cancel |
| agent key | trade only; no role on the account |

The guard whitelists only the vault for those four selectors. A whitelist is not a spend limit; the hook mandate stays the spend limit. The mandate's co-signer stays an EOA, because the hook verifies ECDSA, not ERC-1271.

**Locally, next to the normal demo** (after `./demo-up.sh`). The local chain has no official deployment, so the script copies the official catalog bytecode from Base Sepolia onto the same addresses. This is a lab mirror for the UI and e2e only. It then adds a second, governed vault on the same hook and pool, with its first limits set through the account.

```bash
cd agent && LEASH_DEPLOYMENTS=./deployments.local.json npx tsx bloxchain.ts
cd api   && LEASH_DEPLOYMENTS=agent/deployments.local.json PORT=4000 node dist/main.js   # lists both vaults
cd web   && npm run e2e:governed     # proposer / reviewer / agent in a browser, 7 checks
```

Every line below is an on-chain result, with the inner Bloxchain status checked by `waitForTransactionAndAssertInner`:

```
REJECTED  agent calls vault.withdraw directly (Leash onlyOwner): NotOwner
REJECTED  account owner key calls vault.setAgent directly: NotOwner
REJECTED  agent asks the account to withdraw (no LEASH_PROPOSER role): NoPermission
REJECTED  reviewer approves before the 1-day timelock: BeforeReleaseTime
REJECTED  proposer approves its own request (no LEASH_REVIEWER role): NoPermission
CANCELLED withdraw by reviewer
ALLOWED   reviewer approved setAgent(0) after the timelock -> agent paused
```

In the app, a governed vault's owner panel shows **Limits** (request), **Request a pause**, **Request a withdrawal** and **Review a request** (approve or cancel by ID). Refusals are named, for example "BeforeReleaseTime: the 1-day wait hasn't passed yet."

**On Base Sepolia (official deployment, for the prize run):** set `BLOX_OWNER_KEY`, `BLOX_BROADCASTER_KEY`, `BLOX_RECOVERY_KEY`, `BLOX_PROPOSER_KEY` and `BLOX_REVIEWER_KEY` (five distinct funded keys) in `agent/.env`, then run `BLOX_RPC=$RPC_URL npx tsx bloxchain.ts setup`. With `agent/deployments.json` on 84532, the governed vault joins that stack's hook and pool. The script prints basescan links. Request with the app or the script; after 24h, run `npx tsx bloxchain.ts approve <txId>`.

## Next (hackathon week)
- [x] Deploy script, agent loop, attack demo and verifier (tested on anvil)
- [x] Run on Base Sepolia + Hedera testnet with a model deciding trades
- [ ] Post the score to a live ERC-8004 Validation Registry (need its address)
- [ ] Marketplace page: ENS name → mandate + verified, complete record
- [ ] Known ceiling: price impact is measured against the pre-swap spot price; add a TWAP or Chainlink reference

## Sources
- Bankr/Grok drain: https://oecd.ai/en/incidents/2026-05-04-4a73 · https://cointelegraph.com/magazine/grok-bankr-wallet-free-nft-prompt-injection · https://metamask.io/news/crypto-security-report-may-2026
- Fake Memories / CrAIBench: https://arxiv.org/abs/2503.16248
- TradeTrap: https://arxiv.org/abs/2512.02261
- SoK AI Agents for Blockchain: https://arxiv.org/abs/2509.07131
- SoK Agentic Commerce: https://arxiv.org/abs/2604.15367
- Fake bot PnL: https://threesigma.xyz/blog/opsec/ai-trading-scams-defi-fraud-forensics-part-4
- Vitalik at Devcon 8: https://cryptobriefing.com/vitalik-buterin-trustworthy-hardware-devcon-8/ · https://www.cryptotimes.io/2026/11/03/vitalik-warns-ai-security-is-tilting-toward-domination-as-deceleration-stalls/
- Wallet spending controls today: https://coincub.com/?p=14039 · https://docs.biconomy.io/agents-automation
- Devcon 8 recap (EF): https://blog.ethereum.org/en/2026/11/25/devcon-mumbai-wrap
- ERC-8004 at Devcon ("reputation is the hard part"): https://dev.to/etherspot/ethereum-races-toward-quantum-safety-ai-agents-go-on-trial-circuit-breakers-and-wallet-data-leaks-jea
- Safe Policy Engine: https://safe.global/blog/defending-ethereum-safe-at-devcon-8-in-mumbai
- ERC-8004 spec: https://eips.ethereum.org/EIPS/eip-8004
