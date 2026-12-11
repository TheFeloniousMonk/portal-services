# Signing proofs

The proof is what tells Venice which wallet's balance to charge. This page has the exact text to sign for Base and for Solana, and the rules a proof must meet.

A proof is a Sign-In-With-X message: a few lines of text naming Venice, your wallet, a random nonce and the time, signed with the wallet's key. Signing happens on your machine, costs nothing, and makes no chain transaction.

## The fields

| Field | Value |
|---|---|
| `domain` | `api.venice.ai` |
| `address` | Your wallet address. Base: the checksummed `0x...` form. Solana: base58 |
| `statement` | `Sign in to Venice AI` |
| `uri` | `https://api.venice.ai` |
| `version` | `"1"` |
| `chainId` | Base: `eip155:8453`. Solana: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` |
| `type` | Base: `eip191`. Solana: `ed25519` |
| `nonce` | 32 random hex characters, new for every proof |
| `issuedAt` | The current time in ISO 8601, UTC, for example `2026-12-11T20:18:17.249Z` |
| `expirationTime` | Optional. If you send it, add the matching line to the signed text |
| `signature` | The signature over the text below |

`POST /v1/signin-info` returns the constant values, so a client need not hard-code them.

## The text to sign: Base

This is an EIP-4361 ("Sign-In with Ethereum") message. Sign it as a personal message (EIP-191), which is what `signMessage` does in every wallet library.

```text
api.venice.ai wants you to sign in with your Ethereum account:
0x5D38e03782dBa562db14D3Ff7ed7a9259621DbAE

Sign in to Venice AI

URI: https://api.venice.ai
Version: 1
Chain ID: 8453
Nonce: b68914df643e939e33459825c23cced8
Issued At: 2026-12-11T20:18:17.249Z
```

Details that break a signature if you get them wrong:

- Lines end with a single `\n`. There is no newline after the last line.
- There is one blank line before the statement and one after it.
- The `Chain ID` line carries the bare number `8453`, while the `chainId` field carries `eip155:8453`.
- The address in the text must be written exactly as in the `address` field.
- With `expirationTime`, add a final line `Expiration Time: <value>`.

JavaScript, with `ethers`:

```js
const message =
  `api.venice.ai wants you to sign in with your Ethereum account:\n${wallet.address}\n\n` +
  `Sign in to Venice AI\n\n` +
  `URI: https://api.venice.ai\nVersion: 1\nChain ID: 8453\nNonce: ${nonce}\nIssued At: ${issuedAt}`;
const signature = await wallet.signMessage(message);
```

Python, with `eth-account`:

```python
message = (
    f"api.venice.ai wants you to sign in with your Ethereum account:\n{wallet.address}\n\n"
    "Sign in to Venice AI\n\n"
    f"URI: https://api.venice.ai\nVersion: 1\nChain ID: 8453\nNonce: {nonce}\nIssued At: {issued_at}"
)
signature = wallet.sign_message(encode_defunct(text=message)).signature.hex()
```

In Python, make sure the signature starts with `0x`, and write the time with milliseconds and a trailing `Z`: `datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")`.

Full programs: [`examples/quickstart.mjs`](../examples/quickstart.mjs) and [`examples/quickstart.py`](../examples/quickstart.py).

## The text to sign: Solana

The same layout, with "Solana account" in the first line. Sign the UTF-8 bytes with the wallet's Ed25519 key.

```text
api.venice.ai wants you to sign in with your Solana account:
4YQ9UdXAuTBxNe1mwy1PcHeN5uNHPiNUz48CLgmDHgeB

Sign in to Venice AI

URI: https://api.venice.ai
Version: 1
Chain ID: 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp
Nonce: 10ea2bf701ee1bafa25fc4afbec0013b
Issued At: 2026-12-11T20:20:03.564Z
```

- The `Chain ID` line carries the genesis hash alone. Writing `solana:5eykt4...` or `mainnet` there fails with `X402_SIGN_IN_INVALID_SIGNATURE`.
- Send the signature as base58 or base64; Venice accepts both.

```js
const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, "utf8"), keypair.secretKey));
```

Full program: [`examples/solana.mjs`](../examples/solana.mjs).

## Sending the proof

Put the proof in the request body as `siwx`, in either form:

```json
{ "siwx": { "domain": "api.venice.ai", "address": "0x...", "...": "...", "signature": "0x..." } }
```

```json
{ "siwx": "eyJkb21haW4iOiJhcGkudmVuaWNlLmFpIiwi..." }
```

The second is the base64 of the JSON above, which is the form Venice's own clients produce for its `SIGN-IN-WITH-X` header. If you already build that header, send its value as `siwx`.

## The rules

**One proof, one request.** Venice records each nonce and refuses it a second time. It spends the nonce on every answer it gives, including a refusal such as "model not found" or "balance too low". After any reply that has an `upstream_status`, sign a new proof.

**Five minutes.** A proof is refused once `issuedAt` is more than 5 minutes old. The backend checks this itself and answers `proof_expired` without contacting Venice, so the nonce is not wasted.

**Your clock must be right.** A proof dated in the future is refused. `GET /v1/health` returns the supplier's clock as `server_time`; keep yours within a minute of it.

**A proof does not cover the request.** It names no route and no body. Whoever holds an unused proof can spend it once on any request, up to the wallet's whole Venice balance. That is why the wallet should be dedicated and its balance small. See [Privacy](07-privacy.md#the-proof-is-a-bearer-token).

**Sign late.** Build the request first and sign the proof just before sending, so a proof never sits unused.

## Proof errors

Refused by the backend, before Venice sees anything. The HTTP status is 400 and the proof is unspent.

| `error.code` | Meaning |
|---|---|
| `missing_proof` | No `siwx` in the body |
| `proof_malformed` | Not base64 or JSON, or `address`, `signature`, `domain`, `nonce`, `issuedAt` or `chainId` is missing or wrong in shape |
| `proof_wrong_domain` | `domain` is not `api.venice.ai` |
| `proof_expired` | `issuedAt` is more than 5 minutes ago |
| `proof_from_the_future` | `issuedAt` is ahead of the supplier's clock |

Refused by Venice. The HTTP status is 200, `ok` is `false`, and the nonce is spent.

| `reason` | `data.code` | Meaning |
|---|---|---|
| `proof_already_used` | `X402_SIGN_IN_NONCE_REUSED` | This nonce was used before |
| `proof_rejected` | `X402_SIGN_IN_INVALID_SIGNATURE` | The signed text does not match the fields, or the wrong key signed it |
| `proof_rejected` | `X402_SIGN_IN_EXPIRED` | Too old by Venice's clock |
| `proof_rejected` | `X402_SIGN_IN_FUTURE_TIMESTAMP` | Dated in the future by Venice's clock |

If you get `X402_SIGN_IN_INVALID_SIGNATURE`, compare your signed text with the samples above character by character. The usual causes are a trailing newline, a missing blank line, or `eip155:8453` written on the `Chain ID` line.
