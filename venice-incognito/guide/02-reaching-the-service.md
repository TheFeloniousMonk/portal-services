# Reaching the service

Where requests go, what carries them, and what each hop adds around the answer.

## The path of a request

```text
you ── gateway ── Pocket supplier ── Venice
```

- **You** sign a proof and build the request. Your wallet key never leaves your machine.
- **A gateway** takes your request and turns it into a Pocket relay. It is the only party that sees your network address.
- **A supplier** runs the Venice Incognito backend. It moves your proof from the request body into the header Venice expects and makes one HTTPS request to Venice.
- **Venice** sees the supplier's address, your wallet address, and the request.

The backend is the same on every supplier: it holds no Venice key and no wallet, keeps nothing, and logs only the route, status codes, duration, and sizes.

## The service's own routes

Whatever carries the request, the routes are the ones in this guide: `POST /v1/chat`, `POST /v1/balance`, and so on, each with a JSON body. Nothing is read from request headers, because gateways do not forward them.

`VI_URL` in the examples is the address those routes hang from.

## Through the Pocket Agentic Portal

The portal at `agent.pocket.network` sells access to Pocket services per request. Where Venice Incognito is listed there:

- **Address.** The service's routes sit under the service ID: `https://agent.pocket.network/v1/venice-incognito/v1/chat` for `POST /v1/chat`.
- **Payment for the relay.** The portal charges for each request with x402, in USDC. This is separate from what Venice charges your wallet's balance for the model. Follow the portal's own integration guide for that payment; it is the same for every service there.
- **One more wrapper.** The portal returns the service's answer inside `data`, next to its own `portal` block:

```json
{
  "portal": { "provenance": "third-party-supplier", "serviceId": "venice-incognito", "schemaCheck": "unchecked" },
  "data": {
    "service": "venice-incognito",
    "ok": true,
    "upstream_status": 200,
    "data": { "...": "Venice's response body" }
  }
}
```

So through the portal, Venice's response is at `data.data`, and the field to check is `data.ok`.

The portal gives this service more room than its defaults: requests up to 8 MiB, responses up to 16 MiB, and 32 seconds for the answer. That covers a 2K image, which measured 8.6 MB and 18 seconds. It does not cover 4K; see [image size](05-routes.md#image-size-up-to-2k).

Two payments are in play, and they are easy to confuse:

| | Paid to | For | How |
|---|---|---|---|
| The relay | The gateway | Carrying one request through Pocket | Per request, by the gateway's own method |
| The model | Venice | The tokens or image | From your wallet's prepaid Venice balance, authorised by the proof |

A `402` HTTP status always comes from the gateway and is about the relay. Venice's own "balance too low" never arrives as a `402`; it arrives as a 200 with `reason: "balance_low"`.

## Through your own gateway or application

Anyone can stake a Pocket application for `venice-incognito` and send relays, with a gateway such as SAGE or a client such as `pocket-ap`. The service's answer then arrives with no extra wrapper. Gateway settings are in the [service's docs](../README.md#for-gateways).

## Straight to a backend

For development, run the backend yourself and point `VI_URL` at it:

```bash
cd backend && npm start     # listens on port 8080
export VI_URL=http://127.0.0.1:8080
```

This gives no privacy: Venice sees your own address. It is for testing your signing and request code.

## Check that you have reached it

These need no wallet:

```bash
curl -s $VI_URL/v1/version
curl -s -X POST $VI_URL/v1/signin-info -H 'Content-Type: application/json' -d '{}'
```

```json
{"service":"venice-incognito","schema_version":"1","version":"1.0.0"}
```
