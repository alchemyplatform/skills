# QuickNode to Alchemy mapping

Load this file when the inventory finds `quiknode.pro`, `qn_` methods, `@quicknode/sdk`, or QuickNode platform APIs.

"Paid plans" below means Pay As You Go or Enterprise. Where a row doesn't mention a plan, check the Alchemy docs before telling the user.

## Endpoints and auth

QuickNode gives one endpoint per chain with the token in the path. Alchemy uses one API key for every chain, with the network in the hostname.

| QuickNode | Alchemy |
|---|---|
| `https://<name>.quiknode.pro/<token>/` (EVM chain) | `https://<network>.g.alchemy.com/v2/<key>`, for example `eth-mainnet`, `base-mainnet`, `arb-mainnet`, `opt-mainnet`, `polygon-mainnet` |
| `wss://<name>.quiknode.pro/<token>/` | `wss://<network>.g.alchemy.com/v2/<key>` |
| `https://<name>.solana-mainnet.quiknode.pro/<token>/` | `https://solana-mainnet.g.alchemy.com/v2/<key>` (devnet: `solana-devnet`) |
| Token in an `x-token` header | `Authorization: Bearer <key>` header against `https://<network>.g.alchemy.com/v2` (no key in the URL) |
| JWT auth | JWT in the `Authorization: Bearer <jwt>` header. See [JWTs for API requests](https://www.alchemy.com/docs/how-to-use-jwts-for-api-requests). |
| Yellowstone gRPC add-on, port 443, `x-token` | `https://solana-mainnet.streaming.alchemy.com`, or a regional host such as `https://solana-mainnet-fra.streaming.alchemy.com` (`ewr`, `slc`, `fra`, `tyo`). Key in the `X-Token` header. Needs a Pay As You Go or Enterprise plan. |

Find network slugs with the MCP `list_chains` tool or `alchemy app chains`. The network must be enabled on the app (`create_app` `chain_networks`, or `update_allowlist` type `network`).

## Methods

Standard JSON-RPC methods (`eth_*`, `net_*`, `web3_*`, `debug_*`, `trace_*`, Solana RPC) move with the URL change. `debug_*` and `trace_*` need a paid plan on some networks; check the method page if a call fails with a plan error.

| QuickNode | Alchemy | Notes for the rewrite |
|---|---|---|
| `qn_getWalletTokenBalance` | `alchemy_getTokenBalances` plus `eth_getBalance` for the native balance | Balances are raw hex. Get decimals, symbol and logo from `alchemy_getTokenMetadata`. For USD values across chains, use the Portfolio API. |
| `qn_getTokenMetadataByContractAddress` | `alchemy_getTokenMetadata` | Response fields differ: `name`, `symbol`, `decimals`, `logo`. |
| `qn_getTokenMetadataBySymbol` | No direct lookup by symbol | Symbols are not unique. Resolve to a contract address first. |
| `qn_fetchNFTs` | NFT API `getNFTsForOwner` (REST: `GET https://<network>.g.alchemy.com/nft/v3/<key>/getNFTsForOwner?owner=...`) | REST instead of JSON-RPC. Paging uses `pageKey`. |
| `qn_fetchNFTsByCollection` | `getNFTsForContract` | REST. |
| `qn_fetchNFTCollectionDetails` | `getContractMetadata` | REST. |
| `qn_verifyNFTsOwner` | `getNFTsForOwner` with `contractAddresses[]` | One call answers ownership for a set of collections. |
| `qn_getTransfersByNFT` | `alchemy_getAssetTransfers` with `contractAddresses` and `category: ["erc721","erc1155"]` | Filter by token ID in your code. |
| `qn_getAssetTransfers`, `qn_getTransactionsByAddress`, `qn_getWalletTokenTransactions` | `alchemy_getAssetTransfers` | `fromAddress` plus `toAddress` together mean "from X to Y". For every transfer touching an address, run one query with `fromAddress` and one with `toAddress`, then merge. Paging uses `pageKey`. |
| `qn_getBlockWithReceipts` | `eth_getBlockByNumber` plus `alchemy_getTransactionReceipts` (or `eth_getBlockReceipts`) | Two calls. |
| `qn_getReceipts` | `eth_getBlockReceipts` or `alchemy_getTransactionReceipts` | |
| `qn_getBlockFromTimestamp` | No direct equivalent | Binary-search `eth_getBlockByNumber` timestamps, or keep a block-time index. |
| `qn_resolveENS` | ENS through `eth_call` (`getEnsAddress` / `getEnsName` in viem) | Works on any Ethereum mainnet endpoint. |
| `qn_sendRawTransactionWithWebhook` | `eth_sendRawTransaction` plus an Address Activity webhook on the sender | Create the webhook once, not per transaction. |
| `qn_estimatePriorityFees` (Solana) | `getPriorityFeeEstimate` | Different body. Alchemy takes `[{ "accountKeys": [...], "options": { "priorityLevel": "High" } }]` or a serialized `transaction`. Levels are case-sensitive: `Min`, `Low`, `Medium`, `High`, `VeryHigh`, `UnsafeMax`. Use `"includeAllPriorityFeeLevels": true` to get all levels at once. |
| Metaplex DAS add-on (Solana) | Solana DAS API | v1 names match QuickNode: `getAsset`, `getAssets`, `getAssetsByOwner`, `getAssetsByGroup`, `getAssetsByCreator`, `getAssetsByAuthority`, `searchAssets`, `getAssetProof`, `getAssetProofs`, `getAssetSignatures`, `getTokenAccounts`, `getNftEditions`. Needs a Pay As You Go or Enterprise plan. |
| Lil' JIT (Solana) | Jito methods: `sendBundle`, `getBundleStatuses`, `getInflightBundleStatuses`, `getTipAccounts`, `simulateBundle` | Mainnet, paid plans, up to 5 transactions per bundle. |

If a `qn_` method is not in this table, look it up in the QuickNode Marketplace docs to learn what it returns, then find the Alchemy API that returns the same data. If nothing matches, list it under "no equivalent" in the plan.

## Platform products

| QuickNode | Alchemy | Notes |
|---|---|---|
| Webhooks | Webhooks: Address Activity, NFT Activity, Custom (GraphQL filter) | Create with MCP `create_webhook`, `alchemy webhook create`, or the webhook management API below. Verify `X-Alchemy-Signature` (HMAC-SHA256 of the raw body with the webhook's signing key, read from an environment variable and never written into a file). Make the receiver idempotent. |
| Streams | Webhooks for push delivery; Solana gRPC for Solana streams | Streams can write to S3, Postgres or Kafka. Alchemy webhooks deliver to an HTTPS receiver, so the receiver writes to the sink. Backfills run as `alchemy_getAssetTransfers` or `eth_getLogs` jobs. |
| Functions | Your own serverless function, triggered by a webhook | |
| Key-Value Store | Your own datastore | No hosted equivalent. |
| IPFS | No equivalent | Keep the current IPFS pinning service. |
| Endpoint security: token, JWT, referrer, IP | App allowlists: origin (domain), IP (including CIDR), address, network. JWT auth. | MCP `update_allowlist` replaces the whole list, so read `get_app` first and merge. There are no per-method restrictions on a key; enforce those in your own proxy if you rely on them. |
| Method rate limits per endpoint | Plan throughput limits per app | Split traffic across apps if you need separate budgets. |

## Webhook management API

Code that creates or edits webhooks through the provider's API moves to Alchemy's webhook API. Every call takes the team's auth token in an `X-Alchemy-Token` header; the user copies it from the Webhooks page of the dashboard into a secret.

| Task | Alchemy |
|---|---|
| List webhooks | `GET https://dashboard.alchemy.com/api/team-webhooks` (MCP `list_webhooks`) |
| Create | `POST https://dashboard.alchemy.com/api/create-webhook` (MCP `create_webhook`) |
| Add or remove addresses | `PATCH https://dashboard.alchemy.com/api/update-webhook-addresses` |
| Turn on or off, rename, or change the URL | `PUT https://dashboard.alchemy.com/api/update-webhook` |
| Delete | `DELETE https://dashboard.alchemy.com/api/delete-webhook` |

QuickNode's Streams and Webhooks REST APIs (`api.quicknode.com/streams/rest`, `/webhooks/rest`) map to the same calls.

## SDKs

`@quicknode/sdk` comes in two forms:

- The current SDK wraps QuickNode's platform APIs (Admin, Streams, Webhooks, KV Store, SQL) and sends RPC through QuickNode's own gateway. Map platform calls with the tables above.
- The legacy JavaScript SDK's `Core` class is a `viem` client extended with `qn_` methods. Swap its transport for the Alchemy URL and replace the `qn_` calls.

Either way, plain RPC moves to `viem`, `ethers`, or `@solana/kit` pointed at the Alchemy URL. Do not add `alchemy-sdk`; use plain JSON-RPC or REST calls instead.

viem treats an `undefined` URL as "use the chain's public RPC", which hides a missing env var. Guard it:

```ts
const url = process.env.ALCHEMY_RPC_URL;
if (!url) throw new Error("ALCHEMY_RPC_URL is not set");
const client = createPublicClient({ chain: mainnet, transport: http(url) });
```
