# Errors and retries

Every outcome a request can have, how to tell them apart, and what to do next. The one question that matters after a failure is whether your proof was spent and whether Venice charged you.

## Three kinds of answer

| What you see | Meaning | Proof | Charged |
|---|---|---|---|
| HTTP 200 with `ok: true` | Venice succeeded | spent | yes, for paid routes |
| HTTP 200 with `ok: false` | Venice answered with a refusal or failure, or did not answer in time | spent, or possibly spent | see `reason` |
| HTTP 4xx or 503 with an `error` object | The service refused the request, or could not reach Venice. Venice never saw it | **not spent** | no |

Every response body is a JSON object, whatever the status.

Why a refusal from Venice comes back as HTTP 200: Venice spends your proof on every answer, so sending the same request again cannot succeed. Gateways retry requests that fail with an error status, sometimes on another supplier. A 200 stops those pointless retries and gets Venice's actual answer to you.

## When Venice answers: `reason`

HTTP 200, `ok: false`. Venice's own error body is in `data`. Sign a new proof before the next request in every case.

| `reason` | Venice's status | Meaning | What to do |
|---|---|---|---|
| `bad_request` | 400, 404, 413, 415, 422 | Venice rejected `request`: unknown model, bad parameter, input too large | Read `data.error`, fix the request |
| `proof_rejected` | 401 | The proof failed Venice's checks; `data.code` says which | Fix your signing; see [Signing proofs](03-signing-proofs.md#proof-errors) |
| `proof_already_used` | 401 | The nonce was used before | Sign a new proof. If you sent this request only once, a gateway retried it and the first attempt reached Venice: check [`/v1/transactions`](05-routes.md#post-v1transactions) |
| `balance_low` | 402 | Not enough balance for a paid request | [Top up](04-topping-up.md) |
| `forbidden` | 403 | Venice refused this wallet or this request | Read `data` |
| `rate_limited` | 429 | Too many requests in Venice's window | Wait until `rate_limit.resets_at`, then send fewer at once |
| `upstream_failed` | 5xx | Venice failed to process the request | Try again later with a new proof; check `/v1/transactions` if the charge matters |
| `upstream_error` | anything else | An unexpected status from Venice | Read `data` |
| `upstream_unknown` | `null` | Venice did not answer in time | See [below](#when-nothing-comes-back) |

A refusal looks like this:

```json
{
  "service": "venice-incognito",
  "ok": false,
  "upstream_status": 404,
  "reason": "bad_request",
  "data": { "error": "Specified model not found: no-such-model. Did you mean: ...", "venice_request_id": "01a266dc-ca7d-767e-99a9-cc5c94c94074" }
}
```

And a low balance:

```json
{
  "service": "venice-incognito",
  "ok": false,
  "upstream_status": 402,
  "reason": "balance_low",
  "data": { "error": "Payment required", "code": "PAYMENT_REQUIRED", "reason": "insufficient_balance", "currentBalanceUsd": 0, "minimumBalanceUsd": 0.1, "minimumTopUpUsd": 5, "suggestedTopUpUsd": 10 }
}
```

Venice's low-balance body also carries its own top-up instructions and a link to `api.venice.ai`. Ignore them and use `/v1/topup`: following them would take you to Venice directly.

## When the service refuses: `error.code`

The HTTP status is the error status. Venice was not contacted, so the proof is unspent and can be sent again within its five minutes.

```json
{ "service": "venice-incognito", "schema_version": "1", "error": { "code": "proof_expired", "message": "This proof was signed more than 300 seconds ago. Sign a new one." } }
```

| HTTP | `error.code` | Meaning |
|---|---|---|
| 400 | `invalid_json` | The body is not a JSON object |
| 400 | `missing_proof`, `proof_malformed`, `proof_wrong_domain`, `proof_expired`, `proof_from_the_future` | See [Signing proofs](03-signing-proofs.md#proof-errors) |
| 400 | `missing_request` | No `request` object beside `siwx` |
| 400 | `invalid_request` | A field of the service's own is wrong, such as `limit` or `type` |
| 400 | `missing_payment`, `payment_malformed` | See [Topping up](04-topping-up.md#top-up-errors) |
| 404 | `not_found` | No such route |
| 405 | `method_not_allowed` | The route exists but needs the other method |
| 413 | `body_too_large` | The request body is over 8 MiB |
| 422 | `stream_not_supported` | `"stream": true` was sent |
| 500 | `internal` | The backend itself failed. Try again |
| 503 | `upstream_unreachable` | The backend could not connect to Venice. Nothing was sent, so the same request, with the same proof, can be sent again |

## When nothing comes back

Two cases look alike to a caller, and both mean the request may have reached Venice.

**`reason: "upstream_unknown"`.** The backend sent your request and Venice did not answer within about 25 seconds. The request may still complete at Venice.

**No response at all, or a gateway error.** The relay itself failed or ran out of time somewhere between you and Venice.

In both, treat the proof as spent and the charge as unknown:

1. Sign a new proof and read `POST /v1/transactions`.
2. A `CHARGE` at the time of your request means Venice processed it; you paid, and the answer is lost.
3. No charge means it did not go through. Send it again with a new proof.
4. If this happens with one model, ask for a shorter answer. Long outputs are the usual cause.

After a top-up, read `/v1/balance` instead, and follow [Topping up](04-topping-up.md#if-the-answer-does-not-come).

## Retrying safely

| Situation | Safe to repeat? |
|---|---|
| HTTP 4xx with `error` | Yes, after fixing the request. Same proof is fine |
| HTTP 503 `upstream_unreachable` | Yes, same request and proof |
| `rate_limited` | Yes, after the reset, with a new proof |
| `upstream_failed` | Yes, with a new proof |
| `bad_request`, `proof_rejected`, `balance_low` | Only after fixing the cause, with a new proof |
| `upstream_unknown`, or no response | Check `/v1/transactions` first |
| The same signed top-up payment | Yes; it can settle only once |

Do not build a loop that resends a paid request on any failure. Each attempt that reaches Venice can be charged.

## Gateway errors

An HTTP error whose body has no `service: "venice-incognito"` did not come from this service. It came from the gateway: its own payment step, its rate limit, or a relay it could not complete. See the gateway's documentation. In particular, an HTTP `402` is the gateway asking to be paid for the relay; it is never about your Venice balance.

## A handler

```js
async function call(path, body) {
  const res = await fetch(SERVICE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const reply = await res.json();

  if (reply.error) {
    // Refused before Venice: the proof is unspent.
    throw Object.assign(new Error(reply.error.message), { code: reply.error.code, proofSpent: false });
  }
  if (reply.ok) return reply.data;

  // Venice answered, or may have: the proof is gone.
  throw Object.assign(new Error(`Venice: ${reply.reason}`), {
    code: reply.reason,
    proofSpent: true,
    chargeUnknown: reply.reason === "upstream_unknown" || reply.reason === "upstream_failed",
    detail: reply.data,
  });
}
```
