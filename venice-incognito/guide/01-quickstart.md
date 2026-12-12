# Quickstart

From nothing to a first answer: a wallet, a balance at Venice, a signed proof, one request.

Venice Incognito lets you use [Venice AI](https://venice.ai)'s models without Venice learning who you are. Your request travels through Pocket Network, so Venice sees a Pocket supplier's address and never yours. You pay Venice from your own crypto wallet; there is no Venice account and no API key.

## What you need

- **A dedicated wallet** on Base or Solana, made for this and nothing else. Do not use a wallet that holds other funds. [Privacy](07-privacy.md) explains why.
- **USDC in that wallet**, on the same chain: at least Venice's minimum top-up (5 USDC when this was written; `POST /v1/topup/terms` returns the current figure). The wallet needs no ETH for the top-up on Base: you sign an authorisation and Venice's side submits it.
- **The service's address.** Every example reads it from `VI_URL`. [Reaching the service](02-reaching-the-service.md) lists the options.

## The four steps

1. **Top up once.** Sign a USDC payment on your machine and send it to `POST /v1/topup`. Venice adds it to a prepaid balance held against your wallet address. See [Topping up](04-topping-up.md).
2. **Sign a proof.** For every request, sign a short sign-in message with the wallet. Signing is free and makes no chain transaction. See [Signing proofs](03-signing-proofs.md).
3. **Send the request.** Put the proof in the JSON body as `siwx`, and Venice's own request body beside it as `request`.
4. **Read the answer.** Check `ok`. Venice's response is in `data`, unchanged.

## A complete example

This reads the wallet's balance and asks one question. It is [`examples/quickstart.mjs`](../examples/quickstart.mjs); the same program in Python is [`examples/quickstart.py`](../examples/quickstart.py), and [`examples/solana.mjs`](../examples/solana.mjs) signs with a Solana wallet.

```bash
npm install ethers
export VI_URL=...            # where the service answers
export VI_WALLET_KEY=0x...   # the dedicated wallet's private key
node quickstart.mjs
```

```js
import crypto from "node:crypto";
import { Wallet } from "ethers";

const SERVICE = process.env.VI_URL.replace(/\/+$/, "");
const wallet = new Wallet(process.env.VI_WALLET_KEY);

// One proof per request. The text signed here must match these fields exactly.
async function proof() {
  const nonce = crypto.randomBytes(16).toString("hex");
  const issuedAt = new Date().toISOString();
  const message =
    `api.venice.ai wants you to sign in with your Ethereum account:\n${wallet.address}\n\n` +
    `Sign in to Venice AI\n\n` +
    `URI: https://api.venice.ai\nVersion: 1\nChain ID: 8453\nNonce: ${nonce}\nIssued At: ${issuedAt}`;
  return {
    domain: "api.venice.ai", address: wallet.address, statement: "Sign in to Venice AI",
    uri: "https://api.venice.ai", version: "1", chainId: "eip155:8453", type: "eip191",
    nonce, issuedAt, signature: await wallet.signMessage(message),
  };
}

async function call(path, body) {
  const res = await fetch(SERVICE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const reply = await res.json();
  if (reply.error) throw new Error(`refused before Venice (proof unspent): ${reply.error.code}: ${reply.error.message}`);
  if (!reply.ok) throw new Error(`Venice said no: ${reply.reason} (status ${reply.upstream_status})`);
  return reply.data;
}

const balance = await call("/v1/balance", { siwx: await proof() });
console.log("balance:", balance.data.balanceUsd, "USD");

const chat = await call("/v1/chat", {
  siwx: await proof(),
  request: {
    model: "grok-4-3",
    messages: [{ role: "user", content: "In one sentence, what is a lighthouse for?" }],
    max_completion_tokens: 600,
  },
});
console.log(chat.choices[0].message.content);
```

```text
balance: 4.84458824 USD
A lighthouse is a tall structure with a powerful light at the top that serves as a navigational aid to warn ships of dangerous coastlines, rocks, or shallow waters and help them steer safely.
```

A wallet that has never been topped up gets `reason: "balance_low"` on the chat call. The balance call works with no balance at all, so it is a free way to check that your signing is right.

## The command-line caller

[`examples/call.mjs`](../examples/call.mjs) wraps every route, including the top-up:

```bash
cd examples && npm install
export VI_URL=...
export VI_WALLET_KEY_FILE=/path/to/key.hex

node call.mjs info                  # what to sign, and the supplier's clock
node call.mjs topup-terms           # what Venice accepts
node call.mjs topup 5               # shows the payment; add --confirm to send it
node call.mjs balance
node call.mjs models text
node call.mjs chat grok-4-3 "In one sentence, what is a lighthouse for?"
node call.mjs image z-image-turbo "a lighthouse at dusk" out.webp
node call.mjs transactions
```

## Four rules to remember

1. **A proof works once.** Sign a new one for every request, and after any reply that has an `upstream_status`, a refusal included.
2. **Check `ok`, not the HTTP status.** Once Venice has answered, the HTTP status is 200 even when Venice refused. [Errors and retries](06-errors-and-retries.md) has every case.
3. **Cap the answer length.** A relay has a time limit of about 25 seconds. Set `max_completion_tokens`, and there is no streaming.
4. **Keep images to 2K.** Larger ones do not fit in a response and fail after Venice has charged for them. See [image size](05-routes.md#image-size-up-to-2k).
