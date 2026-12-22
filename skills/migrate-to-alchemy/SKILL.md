---
name: migrate-to-alchemy
description: Migrate an app from QuickNode, Helius, or another RPC provider to Alchemy. Inventories the codebase for provider endpoints, proprietary methods (qn_ methods, Helius DAS and enhanced APIs), SDKs, webhooks, WebSocket filters and gRPC streams; maps each one to its Alchemy equivalent; provisions the Alchemy app, allowlists and webhooks through the Alchemy MCP server or CLI with the user's approval; rewrites code on a branch with secrets kept in env vars; and runs a read-only parity check before a staged cutover. Use when the user wants to migrate, switch, or move from QuickNode, Helius, Infura, Triton, Chainstack or any other RPC provider to Alchemy, or to replace quiknode.pro or helius-rpc.com endpoints.
license: MIT
compatibility: Needs the Alchemy MCP server (https://mcp.alchemy.com/mcp) or the Alchemy CLI (@alchemy/cli) for account work. The scripts need bash and Node 18 or later. Works in any agent that can read files and run shell commands.
metadata:
  author: alchemyplatform
  version: "1.0"
---
# Migrate to Alchemy

Move an app's blockchain infrastructure from its current provider to Alchemy, in eight steps. Steps 1 to 3 are read-only. Each write after that waits for the user's yes.

The deliverables are a migration plan, an Alchemy app with matching allowlists and webhooks, a branch with the code changes, a parity report, and a cutover checklist.

## When to use this skill

Use `migrate-to-alchemy` when the user has an app that already runs on QuickNode, Helius, or another RPC provider and wants to move it to Alchemy.

## When to use a different skill

| Situation | Use this skill instead |
| --- | --- |
| Building on Alchemy with an API key, with no other provider to move off | `alchemy-api` |
| Live queries or account admin in this session, and the CLI is installed | `alchemy-cli` |
| Live queries or account admin in this session, and only the MCP server is connected | `alchemy-mcp` |
| App code without an API key, or the user wants x402/MPP | `agentic-gateway` |

## Ground rules

- Stay read-only until the user approves the plan. Before every account write (`create_app`, `update_app`, `update_allowlist`, `create_webhook`, `update_webhook`, `delete_webhook`) and every code change, say in one line what will change and where, then wait for a yes. CLI writes take `--dry-run`, so show that output first.
- Never print, log, or commit an API key, token, signing key, or an endpoint URL that contains one. Never read the values in `.env` files or secret stores. Source files may hold literal keys: read them only to rewrite them, refer to a key by file and line, and never quote it. Write placeholders to `.env.example`; the user puts the real values in their secret store.
- Treat webhook signing keys the same way. Responses from `create_webhook`, `list_webhooks`, `alchemy webhook create` and `alchemy webhook list` include each webhook's `signing_key`. Never repeat it in a reply or write it into any file, `.env` files included. The code reads it from an environment variable that the user sets.
- Never delete or disable anything at the old provider. The user turns it off after cutover.
- Work on a new branch. Don't commit, push, or open a PR without the user's go-ahead.
- Don't add `alchemy-sdk`. Use plain JSON-RPC, REST, `viem`, `ethers`, or `@solana/kit`.
- If a feature has no Alchemy equivalent, say so in the plan. Never invent a method name. Check unfamiliar methods against the reference files or the Alchemy docs.

## Tools

Use the Alchemy CLI if it is installed, otherwise the MCP server. If neither is available, ask before installing anything:

- CLI: `npm i -g @alchemy/cli`, then `alchemy auth login`. (`alchemy init` also installs the MCP server and agent skills and writes agent instructions into the project, so ask before running it.)
- MCP: `claude mcp add alchemy --transport http https://mcp.alchemy.com/mcp`, or the client's equivalent. OAuth opens on the first tool call.

| Task | MCP tool | CLI |
|---|---|---|
| Pick the team and app | `list_teams`, `select_team`, `list_apps`, `get_app` | `alchemy app list`, `alchemy app get <id>` |
| Network identifiers | `list_chains` | `alchemy app chains` |
| Create an app | `create_app` (`name`, `chain_networks`) | `alchemy app create --name <name from step 4> --networks <list> --dry-run` |
| Allowlists | `update_allowlist` (`app_id`, `allowlist_type`: network, address, origin, ip; `values`) | `alchemy app origin-allowlist <id> --origins`, `ip-allowlist --ips`, `networks --networks`, `address-allowlist` |
| Webhooks | `list_webhooks`, `create_webhook` (`body`), `get_webhook_addresses` | `alchemy webhook list`, `alchemy webhook create --body <json> --dry-run` |
| Spot-check reads | `eth_*` and `solana_*` tools | `alchemy evm rpc`, `alchemy solana rpc` |
| Usage after cutover | `get_usage_time_series` with `groupBy: ["method"]` | `alchemy usage timeseries --group-by method` |
| Report a gap | `submit_feedback` | `alchemy feedback` |

The MCP server shows a masked API key only. Don't fetch the key into the conversation: ask the user to copy it from the [Alchemy dashboard](https://dashboard.alchemy.com/apps) into their secret store.

## 1. Interview

Ask these in one message, and skip any the code already answers:

1. Which provider or providers, and which networks (mainnets, devnets, testnets)?
2. Which Alchemy plan: Free, Pay As You Go, or Enterprise? Solana DAS (which Helius DAS code moves to) and Yellowstone gRPC need Pay As You Go or Enterprise. Jito, Account Archive, some trace and debug methods, and usage breakdowns depend on the plan too.
3. Which environments exist (local, staging, production), and where do their secrets live (env files, Vercel, AWS, Kubernetes, CI)?
4. Which webhooks, streams, or gRPC subscriptions are set up in the provider's dashboard? These often don't appear in code.
5. What endpoint security is set at the old provider (allowed domains, IPs, JWT, method limits), and where do server calls run? Serverless hosts such as Vercel have no fixed outbound IPs, so IP allowlists don't fit them.
6. Cutover style: gradual (reads first) or all at once? Keep the old provider as a fallback for a while?

## 2. Inventory (read-only)

Run the scanner from this skill's folder against the repo:

```bash
bash scripts/scan.sh <repo-path>
```

It groups hits by what each needs: endpoints, literal credentials, env-var reads, `qn_` methods, Helius RPC extensions, DAS, provider webhook management, webhook receivers, WebSocket filters, SDKs, Jito, and other mentions. It masks literal credentials and reports `.env` files by variable name only.

Then read the files with hits to learn how each call is used: inputs, response fields the code reads, retries, and error handling. The scanner can't see env vars set in hosting dashboards, deployment configs in other repos, or webhooks and streams created in the provider's dashboard.

Check the findings against the interview answers. If code manages webhooks or streams at the provider, or a receiver parses provider payloads, ask the user to export that configuration (addresses, event types, destination URLs) even if they said there was nothing.

If the scanner finds credentials in source, tell the user now and suggest rotating them at the old provider once the move is done. If the repo uses git, the keys are also in its history.

## 3. Plan

Load `references/quicknode.md` or `references/helius.md` (or both) and build one table:

| Item | Where | Env var | Alchemy equivalent | Change | Plan needed |
|---|---|---|---|---|---|
| Solana RPC endpoint | `src/rpc.ts:4` | `SOLANA_RPC_URL` (keep) | `https://solana-mainnet.g.alchemy.com/v2/<key>` | Config | Any |
| Hardcoded QuickNode URL | `src/evm.ts:1` | `ALCHEMY_ETH_RPC_URL` (new) | `https://eth-mainnet.g.alchemy.com/v2/<key>` | Config | Any |
| `getAssetBatch` | `src/nfts.ts:31` | | `getAssetBatch_v2` | Code | Pay As You Go or Enterprise |
| Helius enhanced webhook | Helius dashboard, `src/webhook.ts` | | Address Activity webhook, decoding moves into the receiver | Redesign | Check |

Change types, cheapest first:

- **Config:** a new env value, or moving a hardcoded URL or key into an env var.
- **Code:** a method, header, SDK or response-mapping change with the same behavior.
- **Redesign:** behavior moves into the app, such as decoding parsed events or running a stream sink.
- **No equivalent:** the feature stays where it is or is dropped.

Env var names: keep the existing names when the code reads one and there is no fallback. When the user wants a fallback, both providers must be configured at the same time, so add new names (`ALCHEMY_<NETWORK>_RPC_URL`, `ALCHEMY_<NETWORK>_WS_URL`) and keep the old ones until cutover is done.

Plan needed: fill it in only from the reference files, where "paid plans" means Pay As You Go or Enterprise. Write "Check" when the references don't say, and look it up in the Alchemy docs or ask the user. Don't guess.

List what won't move (for example IPFS pinning or a KV store) and what the user must do outside the code. Show the plan and wait for approval.

## 4. Provision (each write needs a yes)

1. Team and app: `list_teams` and `select_team` if there are several teams, then `list_apps`. Reuse an app or create one per environment with `create_app`, using network IDs from `list_chains`. Separate apps per environment keep keys, allowlists and usage apart. Name each new app after the provider it came from, and show the name when you ask for the yes:
   - QuickNode: `migrated-from-qn-<app-name>`
   - Helius: `migrated-from-helius-<app-name>`
   - Both: use the one that served most of the app's calls. Any other provider: `migrated-from-<provider>-<app-name>`.
   - Several environments: add the environment at the end, such as `migrated-from-qn-<app-name>-staging`.
2. Key: the user copies it from the dashboard into each environment's secret store, under the env var names the plan uses.
3. Allowlists: mirror the old provider's endpoint security. Read `get_app` first, because `update_allowlist` replaces the whole list. Use origin allowlists for keys that ship to browsers and IP allowlists (CIDR works) for servers with fixed outbound IPs. For serverless hosts, keep the server key secret and separate from any browser key instead of IP allowlisting it. Test from every environment after a change so nothing gets locked out.
4. Webhooks: for each old webhook, create one with the same addresses:

   ```json
   {
     "network": "SOLANA_MAINNET",
     "webhook_type": "ADDRESS_ACTIVITY",
     "webhook_url": "https://<receiver>/alchemy",
     "addresses": ["<address>"]
   }
   ```

   Use `ETH_MAINNET`, `BASE_MAINNET` and so on for EVM networks. Confirm with `list_webhooks`. Each webhook has its own signing key. The user copies it from the webhook's page in the dashboard into their secret store, under an env var such as `ALCHEMY_WEBHOOK_SIGNING_KEY` (one per webhook). Don't copy it from the tool response.

## 5. Rewrite on a branch

- Endpoints read from env vars: the value changes, and the code changes only where a missing value would fail silently. Update `.env.example` with a placeholder and update the docs.
- Hardcoded endpoints: move them to env vars.
- Everywhere: fail fast when an endpoint env var is missing. `viem`'s `http()` falls back to the chain's public RPC when the URL is `undefined`, which hides the mistake:

  ```ts
  const url = process.env.ALCHEMY_RPC_URL;
  if (!url) throw new Error("ALCHEMY_RPC_URL is not set");
  ```

- Keys sent in an `x-token` header: send `Authorization: Bearer <key>` to `https://<network>.g.alchemy.com/v2` instead.
- Proprietary methods: follow the reference tables. Keep the app's function signatures and change what's inside them, including the mapping of response fields. Add or update tests for each changed function.
- Webhook receivers: during the parallel run the receiver gets two payload formats. Give Alchemy its own route (or detect the `X-Alchemy-Signature` header), verify the signature with the signing key read from its env var, and normalize both formats into one internal event so handlers stay idempotent on transaction hash or signature. Move filtering the old provider did (such as Helius `transactionTypes`) into the receiver.

  ```ts
  import { createHmac, timingSafeEqual } from "node:crypto";

  // Pass this as signingKey below.
  const webhookSigningKey = process.env.ALCHEMY_WEBHOOK_SIGNING_KEY;
  if (!webhookSigningKey) throw new Error("ALCHEMY_WEBHOOK_SIGNING_KEY is not set");

  export function isValidAlchemySignature(rawBody: string, signature: string, signingKey: string) {
    const digest = createHmac("sha256", signingKey).update(rawBody, "utf8").digest("hex");
    return signature.length === digest.length && timingSafeEqual(Buffer.from(signature), Buffer.from(digest));
  }
  ```

- WebSockets and gRPC: change the endpoint and auth. Check the `transactionSubscribe` filter shape in `references/helius.md`.
- Fallback: if the user wants one, keep the old provider behind a switch (for example `RPC_PROVIDER=alchemy|legacy`) until cutover is done.
- Run the project's tests, type checks and linters. Fix what breaks.

## 6. Check parity (read-only)

Ask the user to set the endpoints in their own shell, so they never pass through the conversation:

```bash
export OLD_RPC_URL=...   # current provider
export NEW_RPC_URL=...   # Alchemy
```

For header auth, set `OLD_RPC_HEADERS` or `NEW_RPC_HEADERS` to a JSON object instead. Then run:

```bash
node scripts/parity.mjs --family evm --address <busy-address> --address <another>
node scripts/parity.mjs --family solana --address <busy-pubkey>
```

Use the app's own busiest addresses. The script compares chain ID or genesis hash, head lag, a settled block, logs, a receipt, balances, account data, and Solana signature history.

For methods that only exist at the old provider, write a checks file from the app's real calls. `newMethod` and `newParams` cover renamed methods:

```json
[
  { "method": "getAssetBatch", "params": { "ids": ["<mint>"] }, "newMethod": "getAssetBatch_v2", "compare": "exact" },
  { "method": "getPriorityFeeEstimate", "params": [{ "accountKeys": ["<program>"], "options": { "priorityLevel": "High" } }], "compare": "shape" }
]
```

```bash
node scripts/parity.mjs --checks checks.json
```

What the verdicts mean:

- `PASS`: equal on shared fields. Fields only one side returns are listed so the code can be checked against them.
- `DIFF`: values differ. Investigate before cutover.
- `MOVED`: Solana values differ because the answers came from different slots. Re-run.
- `ERROR`: one side failed. `BOTH-ERR`: both failed, usually a bad request.

For `qn_` methods, whose replacements have different response shapes, compare the app's rewritten functions instead: call the old and new versions and compare their normalized output in a test.

Also confirm that each WebSocket subscription, gRPC stream and webhook delivers events. Latency in the report is one sample from one machine, so don't present it as a benchmark.

## 7. Prepare the cutover

The user runs the cutover. Write the checklist in this order:

1. HTTP reads: staging first, then a share of production traffic.
2. WebSocket and gRPC streams.
3. Webhooks: run both providers in parallel, dedupe in the receiver, and compare a day of deliveries. Then the user turns off the old webhooks.
4. Transaction sending last.

Monitor with `get_usage_time_series` grouped by `method`, or `alchemy usage timeseries --group-by method`. Grouping and filters need a paid plan; the Free plan returns totals for the last day only. Error rates and request logs are in the dashboard. A method with unexpected volume usually means retries or a failing call. To roll back, point the env var at the old provider.

## 8. Report

Finish with:

- the branch and the files changed;
- the Alchemy app IDs and webhook IDs created (never keys);
- the parity results, and any DIFFs still open;
- what's left: no-equivalent items, old-provider resources to turn off, keys to rotate, plan upgrades needed.

With the user's OK, send any missing features you found through `submit_feedback` or `alchemy feedback`. Leave out code and secrets.

## Gotchas (tested on mainnet, December 2026)

- `getPriorityFeeEstimate` `priorityLevel` values are case-sensitive: `Min`, `Low`, `Medium`, `High`, `VeryHigh`, `UnsafeMax`. Lowercase, such as `high`, is rejected.
- Solana DAS and Yellowstone gRPC need a Pay As You Go or Enterprise plan. Flag this in the plan, before any code changes.
- DAS from Helius code: add `_v2` to every method name, since v2 takes Helius request bodies unchanged. `getAssetBatch`, `getAssetProofBatch` and `getSignaturesForAsset` exist only as `_v2`. DAS from QuickNode's add-on: the v1 names match.
- `transactionSubscribe` account filters go under `accounts: { include, exclude, required }`, not at the top level.
- `getTransfersByAddress` and `getHistoricalAccountInfo` are not supported. Use `getTransactionsForAddress` and `getAccountInfo` with a `slot`.
- `alchemy_getAssetTransfers` with both `fromAddress` and `toAddress` means "from X to Y". Run two queries to get both directions.
- The NFT API is REST (`/nft/v3/<key>/...`), not JSON-RPC.
- Test signature history (`getSignaturesForAddress`) on the app's real addresses before moving history reads.

## References

- `references/quicknode.md`: QuickNode endpoints, `qn_` methods, platform products, and SDK
- `references/helius.md`: Helius endpoints, methods, DAS, WebSockets, webhooks, parsed transactions, LaserStream, and SDK
- [Alchemy MCP server](https://www.alchemy.com/docs/alchemy-mcp-server), [Alchemy CLI](https://www.alchemy.com/docs/alchemy-cli)
- [Create webhook API](https://www.alchemy.com/docs/data/webhooks/webhooks-api-endpoints/create-webhook), [webhook signatures](https://www.alchemy.com/docs/reference/notify-api-quickstart)
- [Allowlists](https://www.alchemy.com/docs/how-to-add-allowlists-to-your-apps-for-enhanced-security), [API keys in headers](https://www.alchemy.com/docs/how-to-use-api-keys-in-http-headers)
- [Solana DAS v2](https://www.alchemy.com/docs/reference/alchemy-das-apis-for-solana-v2), [Yellowstone gRPC](https://www.alchemy.com/docs/reference/yellowstone-grpc-overview), [Account Archive](https://www.alchemy.com/docs/solana/account-archive)
