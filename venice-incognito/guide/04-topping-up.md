# Topping up

Venice charges a prepaid USDC balance held against your wallet address. This page covers adding to it through the service, so that Venice never sees your address next to your wallet.

## How the balance works

- The balance is in US dollars, funded with USDC on Base or Solana.
- Venice sets a minimum top-up (5 USDC when this was written) and suggests 10. A wallet needs at least $0.10 of balance for a paid request to be accepted.
- Each paid request deducts the model's cost. `POST /v1/transactions` lists every top-up and charge.
- The balance belongs to the wallet address. Nothing links it to an email or an account.

Always read the current figures from `POST /v1/topup/terms`; they are Venice's to change.

## Why top up through the service

You could send the top-up to `api.venice.ai` yourself. That one request would show Venice your network address together with your wallet address, and every later request from that wallet could be tied back to it. `POST /v1/topup` carries the payment through Pocket like any other request.

The service cannot redirect or enlarge the payment. You sign it on your machine, and the signature covers the recipient, the token and the amount. The backend only passes the signed payment on.

## Step 1: read Venice's terms

`POST /v1/topup/terms` with an empty body. No proof is needed.

```json
{
  "service": "venice-incognito",
  "ok": true,
  "upstream_status": 402,
  "data": {
    "x402Version": 2,
    "accepts": [
      {
        "scheme": "exact",
        "network": "eip155:8453",
        "amount": "5000000",
        "asset": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        "payTo": "0x2670b922ef37c7df47158725c0cc407b5382293f",
        "maxTimeoutSeconds": 300,
        "extra": { "name": "USD Coin", "version": "2" }
      },
      {
        "scheme": "exact",
        "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
        "amount": "5000000",
        "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "payTo": "8qUL23aSj7mDWdoLMXGHFvnVCT9wd7jXcysiekroADEL",
        "maxTimeoutSeconds": 300,
        "extra": { "name": "USD Coin", "version": "2", "feePayer": "BFK9TLC3edb13K6v4YyH3DwPb5DSUpkWvb7XnqCL9b4F" }
      }
    ]
  }
}
```

`upstream_status` is 402 here and `ok` is `true`: a 402 is how Venice presents its payment terms, so for this route it is the expected answer.

- `amount` is the minimum, in the token's smallest unit. USDC has 6 decimals, so `5000000` is 5 USDC.
- `asset` is the USDC contract (Base) or mint (Solana). `payTo` is Venice's receiving address.
- Use the values from this response when you build the payment. Do not copy them from this page.

## Step 2: sign the payment

The payment is an x402 "exact" payment. On Base that is a signed USDC transfer authorisation (EIP-3009): you sign typed data, and Venice's side submits the transfer. Your wallet sends no transaction and needs no ETH.

With the `x402` package:

```js
import { createPaymentHeader } from "x402/client";
import { createSigner } from "x402/types";

const rail = terms.accepts.find((a) => a.network === "eip155:8453");
const payment = await createPaymentHeader(await createSigner("base", privateKey), terms.x402Version, {
  scheme: "exact",
  network: "base",
  maxAmountRequired: String(5 * 1e6),          // 5 USDC; at least rail.amount
  resource: "https://api.venice.ai/api/v1/x402/top-up",
  description: "Venice x402 top-up",
  mimeType: "application/json",
  payTo: rail.payTo,
  maxTimeoutSeconds: rail.maxTimeoutSeconds,
  asset: rail.asset,
  extra: rail.extra,
});
```

`payment` is a base64 string. It is what a direct caller would put in Venice's `PAYMENT-SIGNATURE` header.

On Solana, build the payment from the Solana entry in `accepts` with an x402 client that supports Solana. The entry names a `feePayer`, which pays the transaction fee. This guide has no tested Solana top-up example.

## Step 3: send it

```json
POST /v1/topup
{ "payment": "<the base64 payment>" }
```

No proof is needed: the payment itself names the paying wallet, and Venice credits that wallet.

```json
{
  "service": "venice-incognito",
  "ok": true,
  "upstream_status": 200,
  "reason": null,
  "settlement": { "success": true, "network": "eip155:8453", "payer": "0x...", "transaction": "0x..." },
  "data": { "success": true, "data": { "walletAddress": "0x...", "amountCredited": 5, "newBalance": 5, "paymentId": "..." } }
}
```

`settlement` is Venice's settlement receipt, decoded from its response header; `transaction` is the on-chain transfer. `data` is Venice's response body.

## Step 4: confirm

```bash
node call.mjs balance
```

## Doing all of it with the example caller

```bash
node call.mjs topup-terms
node call.mjs topup 5             # prints what it would pay; nothing is signed
node call.mjs topup 5 --confirm   # signs and sends
```

## If the answer does not come

A top-up can outlast a relay. If you get `reason: "upstream_unknown"`, or no answer at all:

1. **Do not sign a second payment yet.** The first may have settled.
2. Read `POST /v1/balance`. If the balance has gone up, the top-up worked.
3. If it has not, wait a minute and read it again before deciding.
4. Sending the **same** signed payment again is safe: a payment can settle only once, and Venice answers a repeat with `PAYMENT_VERIFICATION_FAILED`. A **new** signed payment is a second charge.

## Top-up errors

| Where | Code | Meaning |
|---|---|---|
| HTTP 400, `error.code` | `missing_payment` | No `payment` in the body |
| HTTP 400, `error.code` | `payment_malformed` | `payment` is not base64 text |
| 200, `reason: "bad_request"` | `data.error: PAYMENT_VERIFICATION_FAILED` | Venice could not verify the payment: wrong recipient or token, amount below the minimum, not enough USDC in the wallet, or a payment already used |
| 200, `reason: "upstream_unknown"` | — | No answer in time; follow the steps above |
| HTTP 503, `error.code` | `upstream_unreachable` | Only for `/v1/topup/terms`: Venice was not reached, ask again |

## Getting USDC into the wallet

How the USDC reached your wallet is public, permanently. If it came straight from an exchange account in your name, the wallet can be linked to you by anyone who looks, whatever route your requests take. [Privacy](07-privacy.md#the-funding-trail) covers this.

Sending USDC directly to Venice's `payTo` address does **not** credit your balance. Only a signed payment through the top-up route does. USDC on any chain other than Base or Solana is not credited either.
