# Helius to Alchemy mapping

Load this file when the inventory finds `helius-rpc.com`, `helius.xyz`, `helius-sdk`, LaserStream, or Helius-only methods.

"Paid plans" below means Pay As You Go or Enterprise. Where a row doesn't mention a plan, check the Alchemy docs before telling the user.

## Endpoints and auth

| Helius | Alchemy |
|---|---|
| `https://mainnet.helius-rpc.com/?api-key=<key>` | `https://solana-mainnet.g.alchemy.com/v2/<key>` |
| `https://devnet.helius-rpc.com/?api-key=<key>` | `https://solana-devnet.g.alchemy.com/v2/<key>` |
| `wss://mainnet.helius-rpc.com/?api-key=<key>` (also legacy `atlas-mainnet` hosts) | `wss://solana-mainnet.g.alchemy.com/v2/<key>` |
| LaserStream `https://laserstream-mainnet-<region>.helius-rpc.com`, key as token | Yellowstone gRPC `https://solana-mainnet.streaming.alchemy.com`, or a regional host such as `https://solana-mainnet-fra.streaming.alchemy.com` (`ewr`, `slc`, `fra`, `tyo`). Key in the `X-Token` header. Needs a Pay As You Go or Enterprise plan. |
| Sender (`/fast` endpoints) | `sendTransaction` on the Solana endpoint with a priority fee, or Jito `sendBundle` |
| REST APIs on `api.helius.xyz` or `api-mainnet.helius-rpc.com` (`/v0/...`, `/v1/...`) | No REST equivalent. See the sections below. |

Alchemy also accepts the key as `Authorization: Bearer <key>` against `https://solana-mainnet.g.alchemy.com/v2`, which keeps it out of URLs and logs.

## RPC methods

Standard Solana JSON-RPC and WebSocket methods move with the URL change.

| Helius | Alchemy | Notes for the rewrite |
|---|---|---|
| `getPriorityFeeEstimate` | Same method | Same body and response. `priorityLevel` values are case-sensitive: `Min`, `Low`, `Medium`, `High`, `VeryHigh`, `UnsafeMax`. Lowercase is rejected. |
| `getTransactionsForAddress` | Same method | Up to 1,000 signatures or 100 full transactions per call. |
| `getProgramAccountsV2`, `getTokenAccountsByOwnerV2` | Same methods | Same `limit` and `paginationKey` paging. |
| `getTransfersByAddress` | Not supported | Use `getTransactionsForAddress` with full transactions and read token balance changes from `meta.preTokenBalances` and `meta.postTokenBalances`. |
| `getHistoricalAccountInfo` | `getAccountInfo` with a `slot` parameter (Account Archive) | Paid plans. Check the Account Archive docs for how far back data goes. |
| DAS methods: `getAsset`, `getAssetsByOwner`, `getAssetsByGroup`, `getAssetsByCreator`, `getAssetsByAuthority`, `searchAssets`, `getAssetProof`, `getTokenAccounts`, `getNftEditions` | Same names with `_v2` added, for example `getAssetsByOwner_v2` | The v2 methods take Helius request bodies as they are, including `displayOptions`, `tokenType`, and `owner` / `mint` on `getTokenAccounts`. Responses add `last_indexed_slot`. The v1 methods (no suffix) use different field names in places, such as `ownerAddress` on `getTokenAccounts`, so use v2. |
| `getAssetBatch`, `getAssetProofBatch`, `getSignaturesForAsset` | `getAssetBatch_v2`, `getAssetProofBatch_v2`, `getSignaturesForAsset_v2` | Required. The names without `_v2` return "Unsupported method". |

DAS needs a Pay As You Go or Enterprise plan. Put that in the plan table, and if a DAS call fails with a plan error, tell the user before going further.

## WebSocket subscriptions

`accountSubscribe`, `logsSubscribe`, `programSubscribe`, `signatureSubscribe` and `slotSubscribe` move with the URL change.

`transactionSubscribe` takes a different filter shape. Helius puts the account lists at the top level of the filter; Alchemy nests them under `accounts`:

```jsonc
// Helius
{ "vote": false, "failed": false, "accountInclude": ["<pubkey>"], "accountExclude": [], "accountRequired": [] }
// Alchemy
{ "vote": false, "failed": false, "accounts": { "include": ["<pubkey>"], "exclude": [], "required": [] } }
```

The second parameter (`commitment`, `encoding`, `transactionDetails`, `maxSupportedTransactionVersion`) stays the same. Subscribe with the user's exact filter and confirm notifications arrive before cutover. If they don't, move the stream to Yellowstone gRPC.

## Webhooks

Helius webhooks (enhanced, raw, discord) move to Alchemy Address Activity webhooks on `SOLANA_MAINNET` or `SOLANA_DEVNET`.

- Create them with MCP `create_webhook` or `alchemy webhook create`, one per Helius webhook, with the same address list.
- There is no `transactionTypes` filter. Filter by program ID or instruction in the receiver.
- Enhanced webhooks deliver parsed events (`SWAP`, `NFT_SALE`, and so on). Alchemy delivers the transaction, so decoding moves into the receiver. See "Parsed transactions" below.
- There is no Discord webhook type. Post to Discord from the receiver.
- Verify `X-Alchemy-Signature`: HMAC-SHA256 of the raw request body with the webhook's signing key. Read the key from an environment variable and never write it into a file.
- Address limits per webhook and the payload format differ from Helius. Run the old and new webhooks side by side and compare what the receiver gets before turning off the old ones.

### Webhook management API

Code that creates or edits webhooks through the Helius API (`/v0/webhooks`, or `createWebhook`, `editWebhook`, `getAllWebhooks` and `deleteWebhook` in `helius-sdk`) moves to Alchemy's webhook API. Every call takes the team's auth token in an `X-Alchemy-Token` header; the user copies it from the Webhooks page of the dashboard into a secret.

| Task | Alchemy |
|---|---|
| List webhooks | `GET https://dashboard.alchemy.com/api/team-webhooks` (MCP `list_webhooks`) |
| Create | `POST https://dashboard.alchemy.com/api/create-webhook` (MCP `create_webhook`) |
| Add or remove addresses | `PATCH https://dashboard.alchemy.com/api/update-webhook-addresses` |
| Turn on or off, rename, or change the URL | `PUT https://dashboard.alchemy.com/api/update-webhook` |
| Delete | `DELETE https://dashboard.alchemy.com/api/delete-webhook` |

## Parsed transactions

Helius Enhanced Transactions (`/v0/transactions`, `/v0/addresses/<address>/transactions`) and Parsed Events have no Alchemy equivalent. Replace them with:

1. `getTransaction` (or `getTransactionsForAddress` with full transactions) using `"encoding": "jsonParsed"`, which decodes System, SPL Token, and other common program instructions.
2. Your own decoding for program-specific events (swaps, NFT sales). Use the program's IDL with an Anchor or Codama client.

Flag this item to the user as the largest piece of work in the migration.

## gRPC (LaserStream to Yellowstone)

LaserStream speaks the Yellowstone gRPC protocol. Yellowstone gRPC on Alchemy needs a Pay As You Go or Enterprise plan. Keep the subscribe requests and change:

- the endpoint, to the Alchemy streaming host;
- the auth, to the `X-Token` metadata header with the Alchemy key;
- the client, from `helius-laserstream` to a standard Yellowstone client such as `@triton-one/yellowstone-grpc`, if the code uses the LaserStream SDK.

Replay after a disconnect uses `from_slot`, up to about 48 hours back.

## SDK

`helius-sdk` wraps Helius REST and RPC APIs. Replace its RPC calls with plain JSON-RPC `fetch` or `@solana/kit` against the Alchemy URL, and its REST calls with the sections above. Do not add `alchemy-sdk`.

## Access control

Helius allowed domains, IPs and CIDRs map to Alchemy app allowlists (origin, IP including CIDR, address, network). MCP `update_allowlist` replaces the whole list, so read `get_app` first and merge.
