#!/usr/bin/env bash
# Deploy to an already-running local anvil (http://127.0.0.1:8545) and make some agent trades.
set -euo pipefail
cd "$(dirname "$0")"
(cd contracts && PRIVATE_KEY=$(cast wallet private-key "test test test test test test test test test test test junk" 0) \
  AGENT_ADDRESS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 \
  forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --silent)
cd agent && rm -f decisions.local.jsonl
DECIDER=${DECIDER:-rule} HCS_TOPIC_ID= INTERVAL_MS=300 npx tsx loop.ts ${TRADES:-6}
