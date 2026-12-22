#!/usr/bin/env bash
# Inventory a codebase for QuickNode and Helius usage before a move to Alchemy.
# Read-only. Prints file:line hits grouped by what each one needs during the move.
# Literal secrets in matched lines (URL tokens, api-key params, header values) are
# masked, and .env files are reported by variable name only, never by value.
#
#   bash scan.sh [path]        # defaults to the current directory
#
# Uses ripgrep when installed, otherwise grep.

set -u
ROOT="${1:-.}"
if [ ! -d "$ROOT" ]; then
  echo "Not a directory: $ROOT" >&2
  exit 2
fi

EXCLUDE_DIRS="node_modules .git dist build out target vendor .next .turbo coverage .venv venv __pycache__"
EXCLUDE_FILES="*.min.js *.map package-lock.json yarn.lock pnpm-lock.yaml bun.lockb Cargo.lock go.sum poetry.lock"
KEYS="$(mktemp)"
trap 'rm -f "$KEYS"' EXIT

search() {
  # $1 = extended regex, $2 = "i" for case-insensitive. Skips .env files, handled below.
  local icase=()
  [ "${2:-}" = "i" ] && icase=(-i)
  if command -v rg >/dev/null 2>&1; then
    local globs=()
    for d in $EXCLUDE_DIRS; do globs+=(--glob "!**/$d/**"); done
    for f in $EXCLUDE_FILES; do globs+=(--glob "!$f"); done
    rg --line-number --no-heading --hidden --color never ${icase[@]+"${icase[@]}"} "${globs[@]}" \
      --glob '!.env*' --glob '!**/.env*' -e "$1" "$ROOT" 2>/dev/null
  else
    local ex=()
    for d in $EXCLUDE_DIRS; do ex+=(--exclude-dir="$d"); done
    for f in $EXCLUDE_FILES; do ex+=(--exclude="$f"); done
    grep -rInE ${icase[@]+"${icase[@]}"} "${ex[@]}" --exclude='.env*' -e "$1" "$ROOT" 2>/dev/null
  fi
}

mask() {
  # Mask literal credentials only. References such as ${process.env.KEY} stay readable.
  sed -E \
    -e 's#(quiknode\.pro/)[A-Za-z0-9_-]{8,}#\1<redacted>#g' \
    -e 's#([?&]api[-_]key=)[A-Za-z0-9_-]{8,}#\1<redacted>#g' \
    -e 's#(\.alchemy\.com/v2/)[A-Za-z0-9_-]{8,}#\1<redacted>#g' \
    -e 's#((x-token|X-Token|x-api-key|Authorization)["'"'"']?[[:space:]]*[:=,][[:space:]]*["'"'"'`]?(Bearer[[:space:]]+)?)[A-Za-z0-9_.-]{12,}#\1<redacted>#g' \
    | cut -c1-220
}

key_of() {
  # file:line: prefix of each hit, used to count unique lines and skip repeats.
  sed -E 's/^([^:]+:[0-9]+:).*/\1/'
}

section() {
  # $1 = title, $2 = what to do with these hits, $3 = regex, $4 = "i" for case-insensitive
  local hits n
  hits="$(search "$3" "${4:-}" | mask)"
  [ -z "$hits" ] && return
  printf '%s\n' "$hits" | key_of >>"$KEYS"
  n="$(printf '%s\n' "$hits" | wc -l | tr -d ' ')"
  printf '\n## %s (%s)\n%s\n\n' "$1" "$n" "$2"
  printf '%s\n' "$hits" | head -n 60
  [ "$n" -gt 60 ] && printf '... %s more\n' "$((n - 60))"
}

echo "# Provider inventory for $ROOT"

section "Endpoints" \
  "Swap for the matching Alchemy URL. If the URL comes from an env var, only the value changes." \
  'quiknode\.pro|quicknode\.com|helius-rpc\.com|helius\.xyz|atlas-mainnet|laserstream' i

section "Credentials in source" \
  "Literal keys or tokens. Move them to env vars, and tell the user to rotate them at the old provider after the move." \
  'quiknode\.pro/[A-Za-z0-9_-]{16,}|[?&]api[-_]key=[A-Za-z0-9-]{16,}|[xX]-[tT]oken["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9_-]{16,}'

section "Endpoints read from env vars" \
  "The value changes; the variable name can stay unless both providers must be configured at once. Add a fail-fast check where a missing value falls back silently (viem http())." \
  '(process\.env|import\.meta\.env|os\.environ|os\.getenv|getenv|env::var|Deno\.env\.get)[^A-Za-z0-9]{0,4}[A-Z0-9_]*(RPC|ENDPOINT|NODE_URL|WSS|WS_URL|GRPC|HELIUS|QUICKNODE|QN_)'

section "QuickNode qn_ methods" \
  "Proprietary methods. Map each one with references/quicknode.md." \
  'qn_[A-Za-z]+'

section "QuickNode SDK and platform APIs" \
  "@quicknode/sdk and calls to QuickNode's Admin, Streams, Webhooks, KV Store or SQL APIs. See references/quicknode.md." \
  '@quicknode/sdk|quicknode-sdk|QN_SDK__|api\.quicknode\.com|/streams/rest|/webhooks/rest|/kv/rest|/sql/rest'

section "Helius RPC extensions" \
  "Same names on Alchemy except getTransfersByAddress and getHistoricalAccountInfo. See references/helius.md." \
  'getTransactionsForAddress|getTransfersByAddress|getProgramAccountsV2|getTokenAccountsByOwnerV2|getHistoricalAccountInfo|getPriorityFeeEstimate'

section "Solana DAS methods" \
  "From Helius code, use the _v2 names (getAssetBatch, getAssetProofBatch and getSignaturesForAsset exist only as _v2). From QuickNode DAS add-on code, the v1 names match." \
  'getAsset([^A-Za-z_]|$)|getAssets([^A-Za-z_]|$)|getAssetBatch|getAssetsBy(Owner|Group|Creator|Authority)|searchAssets|getAssetProof([^A-Za-z_]|$)|getAssetProofs|getAssetProofBatch|getAssetSignatures|getSignaturesForAsset|getTokenAccounts([^A-Za-z_]|$)|getNftEditions'

section "Webhook and stream management at the provider" \
  "Code that creates or edits webhooks or streams at the old provider. Rebuild with Alchemy's webhook API or MCP create_webhook, and ask the user to export the live config from the provider dashboard." \
  '/v0/webhooks|/webhooks/rest|/streams/rest|createWebhook|editWebhook|deleteWebhook|getAllWebhooks|webhookURL|webhookType'

section "Webhook receivers and parsed events" \
  "Code that consumes Helius enhanced or parsed payloads. Alchemy webhooks deliver a different payload, so decoding moves into this code. Usually the largest item." \
  'tokenTransfers|nativeTransfers|accountData|transactionTypes|["'"'"']SWAP["'"'"']|NFT_SALE|NFT_MINT|/v0/transactions|/v0/addresses|parsed-events|[Ee]nhanced[ _-]?([Tt]ransaction|[Ww]ebhook)'

section "WebSocket subscriptions with Helius filters" \
  "transactionSubscribe filters change shape on Alchemy. See references/helius.md." \
  'transactionSubscribe|accountInclude|accountExclude|accountRequired'

section "Helius and gRPC SDKs" \
  "helius-sdk wraps Helius-only APIs. Yellowstone gRPC clients keep working with a new endpoint and X-Token." \
  'helius-sdk|helius-laserstream|@helius-labs|yellowstone|@triton-one|geyser' i

section "Jito and transaction sending" \
  "Jito bundles map to Alchemy Jito methods (mainnet, paid plans). Helius Sender maps to sendTransaction with a priority fee." \
  'sendBundle|getBundleStatuses|getTipAccounts|lil-jit|jito|/fast([^A-Za-z]|$)'

# Anything else that names a provider: comments, docs, config, log labels.
OTHER="$(search 'helius|quicknode|quiknode' i | mask | grep -v -F -f "$KEYS")"
if [ -n "$OTHER" ]; then
  printf '%s\n' "$OTHER" | key_of >>"$KEYS"
  n="$(printf '%s\n' "$OTHER" | wc -l | tr -d ' ')"
  printf '\n## Other mentions (%s)\n%s\n\n' "$n" "Comments, docs and config that name a provider. Update the ones users or operators read."
  printf '%s\n' "$OTHER" | head -n 40
fi

# .env files: report the variable names that point at a provider, never their values.
ENV_HITS="$(find "$ROOT" -name '.env*' -type f \
  -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null | while read -r f; do
    grep -niE 'quiknode|quicknode|helius|QN_' "$f" 2>/dev/null \
      | sed -E 's/^([0-9]+):[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=.*/\1: \3=<value hidden>/' \
      | grep -E ': [A-Za-z_][A-Za-z0-9_]*=<value hidden>$' \
      | sed "s#^#$f:#"
  done)"
if [ -n "$ENV_HITS" ]; then
  printf '%s\n' "$ENV_HITS" | key_of >>"$KEYS"
  n="$(printf '%s\n' "$ENV_HITS" | wc -l | tr -d ' ')"
  printf '\n## Env files that point at a provider (%s)\n%s\n\n%s\n' "$n" \
    "Values are hidden. The user sets the Alchemy value for each one." "$ENV_HITS"
fi

TOTAL="$(sort -u "$KEYS" | grep -c . || true)"
printf '\n%s lines reference a provider (a line can appear in more than one section).\n' "$TOTAL"
echo "Not covered: env vars set in hosting dashboards (Vercel, AWS, CI), and webhooks or streams configured in the provider's dashboard. Ask the user."
[ "$TOTAL" -eq 0 ] && echo "Nothing provider-specific found. If the app reads a generic RPC_URL, the move may be an env change only."
exit 0
