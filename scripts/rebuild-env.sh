#!/bin/bash
# Rebuilds .env from .env.vercel + seals fresh keys (Groq/OpenRouter) using the
# project's enc:v1 scheme. Safe to re-run after any sandbox recycle.
# Requires VERCEL_TOKEN in the environment (never committed).
set -e
cd /home/z/my-project
: "${VERCEL_TOKEN:?export VERCEL_TOKEN=<vercel personal access token>}"

# 1) Pull from Vercel when the link is missing or the pull file is gone
if [ ! -f .env.vercel ]; then
  npx vercel@latest link --yes --project android-agent --token "$VERCEL_TOKEN" >/dev/null 2>&1 || true
  npx vercel@latest env pull .env.vercel --token "$VERCEL_TOKEN" >/dev/null 2>&1
fi

# 2) Seal deployment keys into enc:v1 blobs (keys come from the environment —
#    never hardcoded here, GitHub push protection blocks literal secrets)
bun scripts/seal-env.ts \
  "OPENROUTER_API_KEY=${OPENROUTER_KEY:?export OPENROUTER_KEY=<openrouter key>}" \
  "GROQ_API_KEY=${GROQ_KEY:?export GROQ_KEY=<groq key>}" \
  > /tmp/sealed.env

# 3) Merge: vercel vars (minus OIDC noise + openrouter dupe) + sealed + db url
grep -v "^#" .env.vercel | grep -v "VERCEL_OIDC_TOKEN" | grep -v "^OPENROUTER_API_KEY" > /tmp/env.body
cat /tmp/sealed.env >> /tmp/env.body
echo 'DATABASE_URL=file:/home/z/my-project/db/custom.db' >> /tmp/env.body
cp /tmp/env.body .env
chmod 600 .env .env.vercel .env.local
echo ".env rebuilt with $(wc -l < .env) vars"
