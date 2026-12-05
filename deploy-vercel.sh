#!/usr/bin/env bash
# One Vercel project, two services: web (public) and api (private, reached through a binding).
# Uploads a clean copy with no .env files. The decision log is a snapshot: redeploy after new trades.
set -euo pipefail
cd "$(dirname "$0")"
out=$(mktemp -d)/leash
mkdir -p "$out/api/data/agent" "$out/api/data/contracts/out"
rsync -a --exclude node_modules --exclude .next --exclude dist --exclude '.env*' --exclude .vercel --exclude .hallmark web "$out/"
rsync -a --exclude node_modules --exclude dist --exclude '.env*' --exclude data api/ "$out/api/"
touch agent/decisions.local.jsonl
cp agent/deployments.json agent/decisions.local.jsonl "$out/api/data/agent/"
for c in LeashVault LeashHook; do
  mkdir "$out/api/data/contracts/out/$c.sol"
  cp "contracts/out/$c.sol/$c.json" "$out/api/data/contracts/out/$c.sol/"
done
cat > "$out/vercel.json" <<'JSON'
{
  "services": {
    "web": { "root": "web/", "framework": "nextjs",
      "bindings": [{ "type": "service", "service": "api", "format": "url", "env": "API_BASE" }] },
    "api": { "root": "api/", "framework": "nestjs", "entrypoint": "src/main.ts" }
  },
  "rewrites": [{ "source": "/(.*)", "destination": { "service": "web" } }]
}
JSON
vercel link --yes --scope yashvijay2711-2103s-projects --project leash --cwd "$out"
# Build locally and upload the result: Vercel's remote build left the API as CommonJS and it crashed.
s=yashvijay2711-2103s-projects
cd "$out"
vercel pull --yes --environment=production --scope $s
sed -i.bak 's/"26\.x"/"24.x"/' .vercel/project.json
vercel build --prod --yes
# the file tracer misses these, so put them in the API function by hand
cp -R api/data .vercel/output/services/api/functions/index.func/api/
vercel deploy --prebuilt --prod --yes --scope $s
