# Venice Incognito (`venice-incognito`)

Incognito mode for [Venice AI](https://venice.ai), as a Pocket Network REST service. A caller reaches Venice's models through Pocket, so Venice sees a Pocket supplier's address and never the caller's. The caller pays Venice from their own wallet. The supplier holds no Venice key and no wallet, and stores nothing.

Service ID: `venice-incognito` · `rpc_type: REST` · `compute_units_per_relay: 50000` · `results: variable`

Not affiliated with Venice.

## Guide

The step-by-step guide, published at [agentdata.network/venice-incognito/guide/](https://agentdata.network/venice-incognito/guide/):

1. [Quickstart](guide/01-quickstart.md): a wallet, a balance, a proof, a first answer
2. [Reaching the service](guide/02-reaching-the-service.md): gateways, the portal, and the two payments
3. [Signing proofs](guide/03-signing-proofs.md): the exact text to sign on Base and Solana
4. [Topping up](guide/04-topping-up.md): adding USDC to the Venice balance through the service
5. [Routes](guide/05-routes.md): every route, with requests and responses
6. [Errors and retries](guide/06-errors-and-retries.md): every outcome and what to do next
7. [Privacy](guide/07-privacy.md): what is hidden, from whom, and what is not

The rest of this page is the short reference.

## What the promise covers

**Venice does not learn who the caller is.** It is not "nobody knows".

| Party | Sees | Does not see |
|---|---|---|
| Venice | The supplier's address, the caller's wallet address, the request and the answer | The caller's address; any account or email |
| Supplier | The wallet address, the request and the answer | The caller's address |
| Gateway | The caller's address, the wallet address, the request and the answer | — |

Know these limits before relying on it:

1. **The wallet is a stable pseudonym.** Venice can group everything one wallet asks. Use more than one wallet for requests that must not be linked.
2. **The wallet's funding trail is public.** USDC that reached the wallet from an exchange account in your name links the wallet to you by chain analysis.
3. **Relays are signed, not encrypted.** The gateway and the supplier serving a relay can read it.
4. **A proof is a one-request bearer token.** Whoever carries a proof can spend it once, on any request, up to the wallet's Venice balance. Use a dedicated wallet with a small balance.
5. **Stay inside the service.** Topping up, checking the balance, or fetching a file from `api.venice.ai` directly shows Venice your address next to your wallet. Every one of those has a route here.

## How a call works

1. **Top up once.** Venice keeps a prepaid USDC balance per wallet (Base or Solana). `POST /v1/topup/terms` returns what Venice accepts; sign the payment locally with an x402 library and send it to `POST /v1/topup`.
2. **Sign a proof for each request.** A Sign-In-With-X message (EIP-4361 on Base, or the Solana sign-in message), signed locally. `POST /v1/signin-info` returns the fields to sign. Signing is free and makes no chain transaction.
3. **Send the proof in the body** as `siwx`, beside Venice's own request body as `request`.
4. **Venice charges the model's cost** to the wallet's balance. The relay itself is paid for separately, through the gateway.

A proof works once and expires 5 minutes after it was signed. Venice spends it on every answer it gives, a refusal included, so sign a new one after any reply that has an `upstream_status`. Your clock must be right: a proof dated in the future is refused. `GET /v1/health` returns the supplier's clock.

## Endpoints

Every endpoint is `POST` with a JSON body. Gateways forward no client headers, so nothing is read from them.

| Path | Body | Venice route |
|---|---|---|
| `/v1/chat` | `siwx`, `request` | `POST /chat/completions` |
| `/v1/responses` | `siwx`, `request` | `POST /responses` |
| `/v1/embeddings` | `siwx`, `request` | `POST /embeddings` |
| `/v1/image/generate` | `siwx`, `request` | `POST /image/generate`; images arrive as base64 in `data.images` |
| `/v1/models` | `type` (optional: `text`, `image`, `embedding`, `all`, ...) | `GET /models`; no proof |
| `/v1/balance` | `siwx` | `GET /x402/balance/{wallet}` |
| `/v1/transactions` | `siwx`, `limit`, `offset` | `GET /x402/transactions/{wallet}` |
| `/v1/topup/terms` | — | Venice's payment options; no proof |
| `/v1/topup` | `payment` (the signed `PAYMENT-SIGNATURE` value) | `POST /x402/top-up` |
| `/v1/signin-info` | — | answered locally: what to sign, and the rules |

Plus `GET /` (RelayMiner ping), `GET /healthz`, `GET /v1/health`, `GET /v1/version`, `GET /v1/openapi.json`.

`request` is Venice's own body, passed through untouched; see [Venice's API reference](https://docs.venice.ai). Two things differ from calling Venice directly:

- **No streaming.** `"stream": true` is refused with a 422, because gateways buffer whole responses.
- **Cap long answers.** A relay has a time limit. Set `max_completion_tokens`; a 700-token answer from a large model took 11 to 15 seconds when measured, and an uncapped one can outlast the relay.
- **Images up to 2K.** A 2K PNG measured 8.6 MB and 18 seconds through the Pocket Agentic Portal, which allows this service 16 MiB responses and 32 seconds. 4K is not supported: it does not fit, and it fails after Venice has charged. The [routes page](guide/05-routes.md#image-size-up-to-2k) has the request for each kind of model.

Video and voice changer are not offered: Venice requires an account API key for them.

```json
POST /v1/chat
{
  "siwx": "<base64 proof, or the proof as a JSON object>",
  "request": {
    "model": "grok-4-3",
    "messages": [{ "role": "user", "content": "In one sentence, what is a lighthouse for?" }],
    "max_completion_tokens": 600
  }
}
```

## Responses

Every response is a JSON object.

```json
{
  "service": "venice-incognito",
  "schema_version": "1",
  "ok": true,
  "upstream_status": 200,
  "reason": null,
  "balance_remaining_usd": null,
  "rate_limit": { "remaining": 49, "resets_at": "2026-12-11T19:38:33.674Z" },
  "venice_request_id": "01a26694-64fc-70d1-977b-e272e22b7ddc",
  "data": { "...": "Venice's response body, unmodified" }
}
```

**Once Venice has answered, the HTTP status is 200** and Venice's own status is in `upstream_status`. Check `ok`, not the HTTP status.

| `reason` | Venice said | What to do |
|---|---|---|
| `null` | success | — |
| `bad_request` | 400, 404, 413, 415, 422 | Fix `request`; Venice's message is in `data`. Sign a new proof |
| `proof_rejected` | 401 | The proof failed Venice's checks; `data.code` names which |
| `proof_already_used` | 401, nonce reused | Sign a new proof. Also what a gateway retry returns after the first attempt reached Venice |
| `balance_low` | 402 | Top up; `data` carries Venice's instructions |
| `rate_limited` | 429 | Slow down; Venice limits bursts |
| `upstream_failed` | 5xx | Venice failed; sign a new proof and try again |
| `upstream_unknown` | nothing in time | The proof may be spent and the call may have been charged. Read `/v1/transactions` (or `/v1/balance` after a top-up) before repeating |

`balance_remaining_usd` and `rate_limit` are copied from Venice's response headers and are `null` when Venice sends none. Venice sends a balance on image, embeddings and responses replies but not on chat; `/v1/balance` is the figure to rely on.

Requests refused before Venice is contacted return a 4xx with `{"error": {"code", "message"}}`, and the proof is unspent: `missing_proof`, `proof_malformed`, `proof_wrong_domain`, `proof_expired`, `proof_from_the_future`, `missing_request`, `stream_not_supported`, `missing_payment`, `invalid_json`, `body_too_large`. A 503 `upstream_unreachable` means Venice was never reached and the same request can be sent again.

## Caller example

[`examples/call.mjs`](examples/call.mjs) signs with a Base wallet on your machine and talks only to the service. Shorter programs: [`quickstart.mjs`](examples/quickstart.mjs) and [`quickstart.py`](examples/quickstart.py) for Base, [`solana.mjs`](examples/solana.mjs) for a Solana wallet.

```bash
cd examples && npm install
export VI_URL=http://127.0.0.1:8080          # where the service answers
export VI_WALLET_KEY_FILE=/path/to/key.hex    # a dedicated wallet

node call.mjs info
node call.mjs topup-terms
node call.mjs topup 5 --confirm               # spends USDC
node call.mjs balance
node call.mjs chat grok-4-3 "In one sentence, what is a lighthouse for?"
node call.mjs image z-image-turbo "a lighthouse at dusk" out.webp
node call.mjs transactions
```

## Running the backend

Node 24, standard library only. There is no secret to configure and none must be added.

```bash
cd backend
npm test          # 48 tests against a fake Venice; no network, no wallet
npm start         # listens on PORT (8080)
```

| Variable | Default | Meaning |
|---|---|---|
| `VI_UPSTREAM_DEADLINE_MS` | `25000` | How long to wait for Venice. Keep it below the relayer's request limit and the gateway's relay limit |
| `VI_TOPUP_DEADLINE_MS` | `25000` | The same, for a top-up |
| `VI_MODELS_TTL_MS` | `300000` | How long Venice's public model catalog is cached. Nothing else is cached |
| `VI_MAX_BODY_BYTES` | `8388608` | Largest request body |
| `VI_PROOF_MAX_AGE_MS`, `VI_PROOF_MAX_AHEAD_MS` | `300000`, `120000` | Proofs outside this window are refused locally, before Venice can spend them |
| `VI_UPSTREAM_BASE` | `https://api.venice.ai/api/v1` | Venice's API |

## For suppliers

The backend is one container on the supplier's `pocket-supplier` network, behind the HA RelayMiner. Files are in [`deploy/`](deploy/): `docker-compose.yaml` starts the backend, `relayer-service.yaml` is the entry for the relayer's `services:`, and `add-to-relayer.sh` inserts it.

What a supplier takes on:

- **Outbound HTTPS to `api.venice.ai`.** Venice sees your address for every call you serve.
- **No logging of bodies.** The backend logs one line per request: route, statuses, duration, sizes. It never logs a request, an answer, a proof, or a wallet address. Do not add a proxy or a log shipper that does.
- **`forward_pocket_headers` off** for this service, so the backend learns nothing about the caller.
- **No state.** There is no volume. Nothing a caller sends or receives is kept.

More suppliers make the promise stronger: Venice sees more addresses, and no one supplier sees all of a wallet's traffic.

## For gateways

Gateways do not read the card. A SAGE operator adds the service by hand: type `generic`, `rpc_types: ["rest"]`, `relay_timeout: 30s`. `deploy/rendered/sage-service.yaml` has the entry and its health checks.

Results are `variable` and a proof is single use, so answers cannot be cross-checked across suppliers, and a relay retried after reaching Venice returns `proof_already_used`.
