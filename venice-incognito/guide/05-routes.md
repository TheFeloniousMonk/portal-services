# Routes

Every route, with what to send and what comes back. Venice's own request and response bodies pass through unchanged, so Venice's API reference stays the authority on model parameters.

## The common shape

Every route is `POST` with a JSON body. Routes that call a model take two fields:

```json
{
  "siwx": "<the proof: a JSON object, or its base64>",
  "request": { "...": "exactly the body you would send Venice" }
}
```

Every answer from Venice comes back in the same envelope:

```json
{
  "service": "venice-incognito",
  "schema_version": "1",
  "ok": true,
  "upstream_status": 200,
  "reason": null,
  "balance_remaining_usd": 4.84074479,
  "rate_limit": { "remaining": 50, "resets_at": "2026-12-11T20:48:20.115Z" },
  "venice_request_id": "01a266dc-b562-75e0-82cd-c3a847d4f829",
  "data": { "...": "Venice's response body" }
}
```

| Field | Meaning |
|---|---|
| `ok` | `true` when Venice succeeded. **This is the field to check** |
| `upstream_status` | The HTTP status Venice returned. `null` when Venice did not answer in time |
| `reason` | `null` on success, otherwise one of the codes in [Errors and retries](06-errors-and-retries.md) |
| `balance_remaining_usd` | Your balance after this call, when Venice reports it. Venice sends it on image, embeddings and responses replies and not on chat, so it is often `null`. `/v1/balance` is the figure to rely on |
| `rate_limit` | Requests left in Venice's current window and when the window resets, when Venice reports them |
| `venice_request_id` | Venice's id for the request, useful if you ever raise a problem with Venice |
| `warnings` | Present only when there is something to flag, such as a `venice.ai` link in the answer |
| `hint` | Present on `upstream_unknown`: what to check before trying again |
| `data` | Venice's response body, unchanged. On a refusal it holds Venice's error |

Summary of routes:

| Route | Needs a proof | Charged by Venice | Venice route |
|---|---|---|---|
| [`/v1/chat`](#post-v1chat) | yes | yes | `POST /chat/completions` |
| [`/v1/responses`](#post-v1responses) | yes | yes | `POST /responses` |
| [`/v1/embeddings`](#post-v1embeddings) | yes | yes | `POST /embeddings` |
| [`/v1/image/generate`](#post-v1imagegenerate) | yes | yes | `POST /image/generate` |
| [`/v1/models`](#post-v1models) | no | no | `GET /models` |
| [`/v1/balance`](#post-v1balance) | yes | no | `GET /x402/balance/{wallet}` |
| [`/v1/transactions`](#post-v1transactions) | yes | no | `GET /x402/transactions/{wallet}` |
| [`/v1/topup/terms`](#post-v1topupterms-and-post-v1topup) | no | no | `POST /x402/top-up`, no payment |
| [`/v1/topup`](#post-v1topupterms-and-post-v1topup) | no (the payment names the wallet) | moves USDC | `POST /x402/top-up` |
| [`/v1/signin-info`](#post-v1signin-info) | no | no | answered by the service |

A proof is spent even on routes Venice does not charge for.

## POST /v1/chat

Chat completions, in the OpenAI-compatible format.

```json
{
  "siwx": "...",
  "request": {
    "model": "grok-4-3",
    "messages": [
      { "role": "system", "content": "Answer in one sentence." },
      { "role": "user", "content": "What is a lighthouse for?" }
    ],
    "max_completion_tokens": 600,
    "venice_parameters": { "include_venice_system_prompt": false }
  }
}
```

`data` is Venice's chat completion:

```json
{
  "id": "b5bc4ef9-812f-955a-ba1b-e9d9e07c32ce",
  "object": "chat.completion",
  "model": "grok-4-3",
  "choices": [
    {
      "index": 0,
      "message": { "role": "assistant", "content": "A lighthouse is a tall structure topped with a powerful light..." },
      "finish_reason": "stop"
    }
  ],
  "usage": { "prompt_tokens": 202, "completion_tokens": 176, "total_tokens": 378 },
  "cost": { "usd": 0.0006326 }
}
```

What differs from calling Venice directly:

- **No streaming.** `"stream": true` is refused with HTTP 422 `stream_not_supported`, before Venice is contacted. Gateways deliver whole responses only.
- **Cap the output.** The backend waits about 25 seconds for Venice, then gives up with `upstream_unknown`. Set `max_completion_tokens`. Reasoning models spend output tokens on thinking before they answer: a five-word reply from one used 570 reasoning tokens when measured.
- **Tools, JSON mode, vision and `venice_parameters`** all pass through, since `request` is forwarded as it is. Images sent as base64 count toward the 8 MiB request limit.
- **Web search** (`venice_parameters.enable_web_search`) works, but adds time and may put links in the answer.

Response times measured through the service, as a guide to what fits:

| Request | Time |
|---|---|
| A short answer | 1 to 4 s |
| About 700 output tokens, fast model | 6 s |
| About 700 output tokens, large models | 11 to 15 s |

## POST /v1/responses

Venice's Responses API (the newer OpenAI-compatible format). Same rules as chat: no streaming, cap `max_output_tokens`.

```json
{
  "siwx": "...",
  "request": { "model": "grok-4-3", "input": "Say hello in five words.", "max_output_tokens": 800 }
}
```

`data`:

```json
{
  "id": "resp_101ccafd-27a7-904f-8f73-b9e7bf39dd9d",
  "object": "response",
  "model": "grok-4-3",
  "status": "completed",
  "output": [
    { "type": "reasoning", "id": "rs_npRxuYjVW0VFbvMQ", "summary": ["..."] },
    {
      "type": "message",
      "role": "assistant",
      "status": "completed",
      "content": [{ "type": "output_text", "text": "Hello nice to meet you.", "annotations": [] }]
    }
  ],
  "usage": { "input_tokens": 1641, "output_tokens": 576, "total_tokens": 2217 }
}
```

The answer text is in the `output` item whose `type` is `message`.

## POST /v1/embeddings

```json
{
  "siwx": "...",
  "request": { "model": "text-embedding-bge-m3", "input": "a lighthouse at dusk" }
}
```

`data`:

```json
{
  "object": "list",
  "model": "text-embedding-bge-m3",
  "data": [{ "object": "embedding", "index": 0, "embedding": [0.00309, 0.03076, "... 1024 numbers"] }],
  "usage": { "prompt_tokens": 8, "total_tokens": 8 }
}
```

`input` may be an array of strings. Ask for a shorter vector with `dimensions` only on models that list `supportsCustomDimensions` in `/v1/models`; on others Venice fails the request.

## POST /v1/image/generate

```json
{
  "siwx": "...",
  "request": { "model": "z-image-turbo", "prompt": "a lighthouse at dusk", "width": 1024, "height": 1024, "format": "webp" }
}
```

`data`:

```json
{
  "id": "NEEHhwQPLMMdcTv2E9OgGam9TkKY2D4D",
  "images": ["UklGRnIuAABXRUJQVlA4IGYuAAAw..."],
  "request": { "model": "z-image-turbo", "width": 1024, "height": 1024, "format": "webp", "seed": -299068250, "steps": 8, "safe_mode": true },
  "timing": { "inferenceDuration": 441, "total": 1781 }
}
```

- **Images are base64 strings in `data.images`.** Decode to get the file: `Buffer.from(images[0], "base64")`.
- The backend sets `return_binary` to `false` whatever you send, because every response must be JSON.
- A 1024 × 1024 WebP is around 110 KB, or about 145 KB as base64.
- Measured times: 4 s for `z-image-turbo`, 10 s for `flux-2-pro`.
- Venice's `safe_mode` and other image parameters pass through; see Venice's reference for what each model accepts.

### Image size: up to 2K

2K is the largest size this service supports. How you ask for a size depends on the model:

- **Exact-canvas models** such as `z-image-turbo` take `width` and `height`, at most 1280 each. Venice refuses a larger canvas with a 400.
- **Resolution-tier models** take `resolution` (`"1K"` or `"2K"`) and `aspect_ratio` instead. `/v1/models` with `type: "image"` lists which models offer which tiers, with Venice's price for each.

```json
{
  "siwx": "...",
  "request": { "model": "grok-imagine-image", "prompt": "a lighthouse at dusk", "resolution": "2K", "aspect_ratio": "1:1", "format": "png" }
}
```

Measured through the Pocket Agentic Portal: a 2K PNG was 8.6 MB as base64 and took 18 seconds, 14 of them at Venice. Allow for that when you set your own client timeout.

**4K is not supported.** A 4K PNG is larger than the response the path carries, and it fails after Venice has made and charged for the image. Models that offer a `4K` tier will accept the request, so the limit is yours to keep: ask for `2K` at most. If you need a smaller answer, `webp` or `jpeg` is several times smaller than `png` at the same size.

## POST /v1/models

Venice's model catalogue. No proof, no charge.

```json
{ "type": "text" }
```

`type` is optional. Venice's types include `text`, `image`, `embedding`, `tts`, `asr`, `upscale`, `inpaint`, `video`, `music`, `decision` and `all`; leaving it out returns text models. `GET /v1/models` does the same as an empty body.

`data.data` is the list. Each entry has an `id` (the value for `model`), and a `model_spec` with pricing, context size, capabilities and Venice's `privacy` label.

Each supplier caches this list for five minutes, since it is the same for every caller. It lists everything Venice offers, including models for routes this service does not carry.

## POST /v1/balance

```json
{ "siwx": "..." }
```

`data`:

```json
{
  "success": true,
  "data": { "walletAddress": "0x5d38e03782dba562db14d3ff7ed7a9259621dbae", "balanceUsd": 4.85522084, "canConsume": true, "minimumTopUpUsd": 5, "suggestedTopUpUsd": 10 }
}
```

The wallet is taken from the proof; you cannot read another wallet's balance. `canConsume` is `false` when the balance is too low for a paid request. This call is free and works on a wallet that has never been funded, which makes it the right first test of your signing code.

## POST /v1/transactions

```json
{ "siwx": "...", "limit": 20, "offset": 0 }
```

`limit` is 1 to 100 (default 20); `offset` starts at 0.

`data`:

```json
{
  "success": true,
  "data": {
    "walletAddress": "0x5d38e03782dba562db14d3ff7ed7a9259621dbae",
    "currentBalance": 4.83693681,
    "transactions": [
      { "id": "773bc121-...", "amount": -0.00380798, "balanceAfter": 4.83693681, "type": "CHARGE", "createdAt": "2026-12-11T20:47:54.741Z", "requestId": "101ccafd-...", "modelId": "grok-4-3" }
    ],
    "pagination": { "limit": 20, "offset": 0, "hasMore": true }
  }
}
```

`type` is `TOP_UP`, `CHARGE` or `REFUND`. This is how to find out whether a request that never answered was charged.

## POST /v1/topup/terms and POST /v1/topup

See [Topping up](04-topping-up.md).

## POST /v1/signin-info

What to sign and the rules a proof must meet, answered by the service itself. No proof, no call to Venice, and the same answer from every supplier. `GET /v1/signin-info` works too.

```json
{
  "sign": {
    "domain": "api.venice.ai",
    "uri": "https://api.venice.ai",
    "version": "1",
    "statement": "Sign in to Venice AI",
    "chains": [
      { "chainId": "eip155:8453", "type": "eip191", "message": "EIP-4361 (Sign-In with Ethereum), Chain ID line 8453" },
      { "chainId": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "type": "ed25519", "message": "Solana sign-in message" }
    ]
  },
  "rules": { "single_use": true, "max_age_seconds": 300, "spent_by_any_answer": true, "covers_request_body": false }
}
```

## Service routes

`GET`, no body, no proof.

| Route | Returns |
|---|---|
| `/v1/version` | `service`, `schema_version`, `version` |
| `/v1/health` | `status` and `server_time`, the supplier's clock |
| `/healthz` | `status`; says the backend is up, not that Venice is |
| `/v1/openapi.json` | The OpenAPI description of these routes |

## Limits

| Limit | Value |
|---|---|
| Request body | 8 MiB |
| Response body | 16 MiB through the Pocket Agentic Portal; other gateways set their own |
| Image size | 2K. 4K is not supported |
| Wait for Venice | About 25 s, then `upstream_unknown` |
| Proof age | 5 minutes |
| Streaming | Not available |
| Venice's rate limit | Reported in `rate_limit`. Bursts are throttled: eight requests at once drew three refusals when tested, four at once drew none |

## What is not offered

Venice has more routes than this service carries. Version 1 leaves these out:

- **Video and voice changer.** Venice requires an account API key for them; a wallet proof is refused.
- **Image editing, upscaling and background removal.**
- **Speech, transcription and other audio routes.**
- **Venice's search, scrape and document tools.**
- **Venice's blockchain RPC.** Pocket serves that directly.
- **Characters and other account features.**

A request for an unknown route gets HTTP 404 `not_found`.
