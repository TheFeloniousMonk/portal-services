# Privacy

What Venice Incognito hides, from whom, and what it does not hide. Read this before relying on it for anything that matters.

The promise is narrow: **Venice does not learn who is asking.** It is not "nobody knows", and it is not encryption.

## Who sees what

| Party | Sees | Does not see |
|---|---|---|
| **Venice** | The supplier's network address, your wallet address, your request and its answer | Your network address; any name, email or account |
| **The supplier** serving the relay | Your wallet address, your request and its answer | Your network address |
| **The gateway** you use | Your network address, your wallet address, your request and its answer | — |
| **Anyone reading the chain** | Every transfer into and out of your wallet, including top-ups to Venice | Your requests |

What this buys you: a model provider that also holds your consumer profile cannot connect a request to that profile. Venice gets a wallet address and a data-centre address, and nothing else.

## What it does not do

### The wallet is a stable pseudonym

Venice can group everything one wallet asks, and build a picture of "the person behind this wallet" from the requests themselves. If two sets of requests must not be linked to each other, use two wallets, each funded separately.

### The funding trail

USDC transfers are public and permanent. If the USDC in your wallet came straight from an exchange account in your name, that link is visible to anyone, including the exchange and anyone it answers to. The route your requests take does not change this.

Ways to weaken the link, roughly from least to most effort: fund the wallet from another wallet you control rather than from an exchange withdrawal; fund several wallets at different times and amounts; receive the USDC from a source that is not tied to you. None of these is a guarantee.

### Relays are signed, not encrypted

The gateway and the supplier that carry a request can read it. Suppliers run a backend that logs no request, answer, proof or wallet address, but that is a rule they follow, not something you can verify from outside. Do not send anything through this service that you would not show to the gateway and to a supplier.

Your trust moves; it does not disappear. Without this service, Venice sees you. With it, the gateway sees you and Venice does not.

### The gateway knows you

The gateway sees your network address and, if you pay it, your payment details. A gateway that charges per request in USDC also sees a wallet. Paying the gateway from the same wallet you use for Venice ties the two together; use separate wallets if that matters to you.

### The content can identify you

If your prompt contains your name, your address or your writing, Venice receives it. Images you send are forwarded as they are, metadata included.

## The proof is a bearer token

A proof names your wallet, and nothing else: no route, no request, no amount. Whoever holds an unused proof, for up to five minutes, can spend it on any one request and charge it to your balance. A gateway or supplier that misbehaved could swap your cheap request for an expensive one.

Venice's design allows nothing stronger; a proof cannot be bound to a request. So limit what a proof is worth:

- **Use a dedicated wallet** that holds nothing else.
- **Keep the Venice balance small.** Top up in small amounts. The balance is the most a stolen proof can cost you.
- **Sign late and send at once.** Never store proofs.
- **Watch the ledger.** `POST /v1/transactions` shows every charge; one you do not recognise means a proof was misused.

A proof gives no access to the wallet itself. It cannot move USDC, sign a top-up, or be turned into another proof.

## Stay inside the service

One request made straight to Venice undoes the separation for that wallet: Venice records your address next to it. Everything you need has a route here.

| Do this through the service | Never do this directly |
|---|---|
| `POST /v1/topup` | Top up at `api.venice.ai` |
| `POST /v1/balance`, `POST /v1/transactions` | Check the wallet on Venice's site |
| Read images from `data.images` | Fetch a `venice.ai` link found in an answer |

When an answer contains a `venice.ai` link, the response carries a `warnings` entry saying so. Fetching that link yourself shows Venice your address.

The same goes for the wallet: do not connect it to Venice's website, and do not use it anywhere your identity is known.

## Venice's own privacy modes

Venice marks some models as private (it says prompts are not retained) and others as anonymized (sent on to a third-party provider under Venice's name). `/v1/models` shows this in each model's `model_spec.privacy`. Those are Venice's claims about its own handling and are separate from what this service does. This service hides who you are from Venice; it does not change what Venice or a model provider does with the request content.

## More suppliers, stronger promise

Each supplier is one more address Venice sees requests from, and one that sees only part of any wallet's traffic. With a single supplier, that supplier sees everything a wallet sends. The protection against any one supplier grows as more of them serve the service.

## A checklist

1. A new wallet, used for this only.
2. Funded in a way that does not point at you.
3. A small balance at Venice, topped up through `/v1/topup`.
4. A different wallet for paying the gateway.
5. No direct contact with Venice from this wallet, ever.
6. Nothing in the prompt that names you.
7. A separate wallet for each set of requests that must not be linked.
