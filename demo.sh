#!/usr/bin/env bash
# Full local demo: fresh anvil, deploy, agent trades, rogue attacks, score. No keys needed.
set -euo pipefail
cd "$(dirname "$0")"
RPC=http://127.0.0.1:8545
if cast block-number --rpc-url $RPC >/dev/null 2>&1; then echo "port 8545 is busy: stop that node first"; exit 1; fi
anvil --silent & ANVIL=$!
trap 'kill $ANVIL' EXIT
cast block-number --rpc-url $RPC --rpc-timeout 20 >/dev/null 2>&1 || { sleep 2; cast block-number --rpc-url $RPC >/dev/null; }
(cd contracts && PRIVATE_KEY=$(cast wallet private-key "test test test test test test test test test test test junk" 0) \
  AGENT_ADDRESS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 \
  forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --silent)
cd agent
rm -f decisions.local.jsonl
DECIDER=${DECIDER:-rule} HCS_TOPIC_ID= INTERVAL_MS=500 npx tsx loop.ts 5
HCS_TOPIC_ID= npx tsx demo.ts
HCS_TOPIC_ID= npx tsx verify.ts
