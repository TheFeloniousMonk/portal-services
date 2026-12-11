// Smoke test. No network access and no wallet: a fake Venice on localhost plays
// back the answers captured from the real one on 2026-12-11, and the backend is
// pointed at it. Proofs here are unsigned; the backend never verifies signatures.
//
// Run with: npm test

import http from "node:http";
import assert from "node:assert/strict";

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log("  ok   " + name);
  } catch (err) {
    failures++;
    console.log("  FAIL " + name + "\n       " + (err && err.message));
  }
}

const WALLET = "0x5D38e03782dBa562db14D3Ff7ed7a9259621DbAE";
const SECRET_PROMPT = "prompt-text-that-must-never-be-logged";
const PHRASES = [
  "offchain rate limit hit by relayer proxy", "session relay limit reached", "claimable portion fully consumed",
  "missing trie node", "node is unhealthy", "block not found", "header not found", "state not available",
  "pruned state", "metadata is not found", "historical state", "state has been pruned", "block has been pruned",
  "is pruned", "height is not available", "lowest height is", "haven't been fully indexed", "not been fully indexed",
  "lite fullnode", "api is not supported", "excluded from account secondary indexes",
  "connection refused", "connection reset", "timeout", "bad gateway", "service unavailable", "gateway timeout",
];

function proofFields(over = {}) {
  return {
    domain: "api.venice.ai", address: WALLET, statement: "Sign in to Venice AI", uri: "https://api.venice.ai",
    version: "1", chainId: "eip155:8453", type: "eip191", nonce: "0123456789abcdef0123456789abcdef",
    issuedAt: new Date().toISOString(), signature: "0xabc123", ...over,
  };
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

// --- fake Venice ---------------------------------------------------------------

const ACCEPTS = {
  x402Version: 2,
  accepts: [{ scheme: "exact", network: "eip155:8453", amount: "5000000", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", payTo: "0x2670b922ef37c7df47158725c0cc407b5382293f", maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2" } }],
};
const LOW_BALANCE = { error: "Payment required", code: "PAYMENT_REQUIRED", reason: "insufficient_balance", currentBalanceUsd: 0, minimumBalanceUsd: 0.1, minimumTopUpUsd: 5, topUpInstructions: { step1: "POST /api/v1/x402/top-up" }, accepts: ACCEPTS.accepts };

const seen = [];
let mode = "ok";
const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    const json = (status, payload, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "x-request-id": "req-123", ...headers });
      res.end(JSON.stringify(payload));
    };
    if (mode === "slow") return void setTimeout(() => json(200, { late: true }), 1500);
    if (mode === "html502") {
      res.writeHead(502, { "Content-Type": "text/html" });
      return void res.end("<html>502 Bad Gateway</html>");
    }
    if (mode === "low") return json(402, LOW_BALANCE);
    if (mode === "reused") return json(401, { error: "This nonce has already been used", code: "X402_SIGN_IN_NONCE_REUSED", invalidReason: "invalid_siwx_nonce" });
    if (mode === "badsig") return json(401, { error: "Invalid signature", code: "X402_SIGN_IN_INVALID_SIGNATURE" });
    if (mode === "limited") return json(429, { error: "Rate limit exceeded" });
    if (mode === "boom") return json(500, { error: "An unknown error occurred" });
    if (mode === "redirect") {
      res.writeHead(302, { Location: "http://127.0.0.1:1/elsewhere" });
      return void res.end();
    }
    if (mode === "link") return json(200, { images: ["https://cdn.venice.ai/files/abc.png"], note: "see https://example.com/page" });
    if (mode === "phrases") return json(200, { choices: [{ message: { role: "assistant", content: PHRASES.join(" | ") + " | TIMEOUT Timeout" } }] });

    const path = req.url.split("?")[0];
    if (path === "/chat/completions") return json(200, { id: "chatcmpl-1", choices: [{ message: { role: "assistant", content: "hi" } }] }, { "x-ratelimit-remaining": "49", "x-ratelimit-resets": "1797017344582" });
    if (path === "/responses") return json(200, { id: "resp-1", output: [] }, { "x-venice-balance-usd": "4.87" });
    if (path === "/embeddings") return json(200, { data: [{ embedding: [0.1, 0.2] }] });
    if (path === "/image/generate") return json(200, { images: ["aGVsbG8="] }, { "x-venice-balance-usd": "4.5", "x-ratelimit-remaining-requests": "19" });
    if (path === "/models") return json(200, { object: "list", data: [{ id: "m-" + (req.url.split("type=")[1] || "default") }] });
    if (path.startsWith("/x402/balance/")) return json(200, { success: true, data: { walletAddress: path.split("/").pop(), balanceUsd: 4.87, canConsume: true } });
    if (path.startsWith("/x402/transactions/")) return json(200, { success: true, data: { transactions: [], pagination: { limit: 5, offset: 10 } } });
    if (path === "/x402/top-up") {
      if (!req.headers["payment-signature"]) return json(402, ACCEPTS);
      if (req.headers["payment-signature"] === "cmVwZWF0") return json(400, { error: "PAYMENT_VERIFICATION_FAILED", message: "Payment verification failed" });
      const settle = b64({ success: true, network: "eip155:8453", payer: WALLET.toLowerCase(), transaction: "0xec85" });
      return json(200, { success: true, data: { walletAddress: WALLET.toLowerCase(), amountCredited: 5, newBalance: 5, paymentId: "x402-1" } }, { "payment-response": settle });
    }
    json(404, { error: "Not found" });
  });
});

await new Promise((r) => mock.listen(0, "127.0.0.1", r));
process.env.VI_UPSTREAM_BASE = "http://127.0.0.1:" + mock.address().port;
process.env.VI_UPSTREAM_DEADLINE_MS = "600";
process.env.VI_TOPUP_DEADLINE_MS = "600";

// Capture the backend's log lines to prove nothing private reaches them.
const logs = [];
const realLog = console.log;
const realErr = console.error;
const capture = (...a) => {
  const line = a.join(" ");
  if (line.startsWith("{")) logs.push(line);
  else realLog(...a);
};
console.log = capture;
console.error = (...a) => logs.push(a.join(" "));

const { createServer } = await import("../server.js");
const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = "http://127.0.0.1:" + server.address().port;

async function call(method, path, body, raw) {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined && raw === undefined ? {} : { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.9", "Pocket-Application": "pokt1caller" },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, text, json, type: res.headers.get("content-type") };
}
const post = (path, body) => call("POST", path, body);
const chat = (over = {}) => ({ siwx: b64(proofFields()), request: { model: "m", messages: [{ role: "user", content: SECRET_PROMPT }] }, ...over });
const reset = (m = "ok") => { mode = m; seen.length = 0; };

console.log("venice-incognito smoke test");

// --- probes -----------------------------------------------------------------------

await test("GET / and HEAD / answer 2xx", async () => {
  const r = await call("GET", "/");
  assert.equal(r.status, 200);
  assert.equal(r.json.service, "venice-incognito");
  const h = await fetch(BASE + "/", { method: "HEAD" });
  assert.equal(h.status, 200);
});

await test("version, health (with a clock), healthz, openapi", async () => {
  assert.equal((await call("GET", "/v1/version")).json.version, "1.0.0");
  const h = (await call("GET", "/v1/health")).json;
  assert.equal(h.status, "ok");
  assert.ok(Math.abs(Date.parse(h.server_time) - Date.now()) < 5000);
  assert.equal((await call("GET", "/healthz")).json.status, "ok");
  const o = await call("GET", "/v1/openapi.json");
  assert.equal(o.status, 200);
  assert.ok(o.json.paths["/v1/chat"]);
});

await test("signin-info is local and identical every time", async () => {
  reset();
  const a = await post("/v1/signin-info", {});
  const b = await call("GET", "/v1/signin-info");
  assert.equal(a.status, 200);
  assert.equal(a.text, b.text);
  assert.equal(a.json.sign.domain, "api.venice.ai");
  assert.equal(seen.length, 0);
});

// --- forwarding and privacy -------------------------------------------------------

await test("chat forwards the proof as a header and the request untouched", async () => {
  reset();
  const body = chat();
  const r = await post("/v1/chat", body);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.upstream_status, 200);
  assert.equal(r.json.reason, null);
  assert.equal(r.json.data.choices[0].message.content, "hi");
  assert.equal(r.json.venice_request_id, "req-123");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].url, "/chat/completions");
  assert.equal(seen[0].headers["sign-in-with-x"], body.siwx);
  assert.deepEqual(JSON.parse(seen[0].body), body.request);
});

await test("Venice sees fixed headers only: nothing of the caller or the relay", async () => {
  reset();
  await post("/v1/chat", chat());
  const h = seen[0].headers;
  assert.equal(h["user-agent"], "venice-incognito");
  for (const name of Object.keys(h)) {
    assert.ok(!/^(x-forwarded|forwarded|via|pocket-|x-real-ip|cookie|authorization|origin|referer)/i.test(name), "unexpected header sent to Venice: " + name);
  }
  assert.ok(!JSON.stringify(h).includes("203.0.113.9"));
  assert.ok(!JSON.stringify(h).includes("pokt1caller"));
});

await test("a proof sent as a JSON object is encoded for Venice", async () => {
  reset();
  const fields = proofFields();
  const r = await post("/v1/chat", chat({ siwx: fields }));
  assert.equal(r.json.ok, true);
  assert.deepEqual(JSON.parse(Buffer.from(seen[0].headers["sign-in-with-x"], "base64").toString()), fields);
});

await test("a legacy proof (signed message, no fields) passes through", async () => {
  reset();
  const r = await post("/v1/chat", chat({ siwx: b64({ address: WALLET, message: "api.venice.ai wants you to sign in...", signature: "0xabc", chainId: 8453 }) }));
  assert.equal(r.json.ok, true);
  assert.equal(seen.length, 1);
});

await test("rate limit and balance headers are copied when Venice sends them", async () => {
  reset();
  const c = (await post("/v1/chat", chat())).json;
  assert.equal(c.balance_remaining_usd, null);
  assert.equal(c.rate_limit.remaining, 49);
  assert.equal(c.rate_limit.resets_at, new Date(1797017344582).toISOString());
  const i = (await post("/v1/image/generate", chat({ request: { model: "z", prompt: "x" } }))).json;
  assert.equal(i.balance_remaining_usd, 4.5);
  assert.equal(i.rate_limit.remaining, 19);
  const e = (await post("/v1/embeddings", chat({ request: { model: "e", input: "x" } }))).json;
  assert.equal(e.rate_limit, null);
});

await test("image/generate forces return_binary off; responses and embeddings forward", async () => {
  reset();
  await post("/v1/image/generate", chat({ request: { model: "z", prompt: "x", return_binary: true } }));
  assert.equal(JSON.parse(seen[0].body).return_binary, false);
  assert.equal(seen[0].url, "/image/generate");
  await post("/v1/responses", chat({ request: { model: "m", input: "x" } }));
  assert.equal(seen[1].url, "/responses");
  await post("/v1/embeddings", chat({ request: { model: "e", input: "x" } }));
  assert.equal(seen[2].url, "/embeddings");
});

await test("no log line holds a prompt, a proof, an address, or a caller header", async () => {
  await post("/v1/chat", chat());
  await post("/v1/balance", { siwx: b64(proofFields()) });
  await call("GET", "/v1/" + WALLET);
  assert.ok(logs.length > 5);
  const all = logs.join("\n");
  for (const secret of [SECRET_PROMPT, WALLET, WALLET.toLowerCase(), b64(proofFields()).slice(0, 40), "0xabc123", "203.0.113.9", "pokt1caller"]) {
    assert.ok(!all.includes(secret), "log contains " + secret.slice(0, 16));
  }
});

// --- refused before Venice is contacted -------------------------------------------

const refused = async (name, body, status, code, path = "/v1/chat") => test(name, async () => {
  reset();
  const r = await post(path, body);
  assert.equal(r.status, status);
  assert.equal(r.json.error.code, code);
  assert.equal(r.json.ok, undefined);
  assert.equal(seen.length, 0, "Venice was contacted, which spends the proof");
});

await refused("missing proof", { request: { model: "m" } }, 400, "missing_proof");
await refused("proof that is not base64", chat({ siwx: "not base64!" }), 400, "proof_malformed");
await refused("proof that does not decode to JSON", chat({ siwx: "aGVsbG8=" }), 400, "proof_malformed");
await refused("proof without an address", chat({ siwx: b64(proofFields({ address: "nope" })) }), 400, "proof_malformed");
await refused("proof without a signature", chat({ siwx: b64(proofFields({ signature: "" })) }), 400, "proof_malformed");
await refused("proof for another domain", chat({ siwx: b64(proofFields({ domain: "example.com" })) }), 400, "proof_wrong_domain");
await refused("proof signed 6 minutes ago", chat({ siwx: b64(proofFields({ issuedAt: new Date(Date.now() - 6 * 60_000).toISOString() })) }), 400, "proof_expired");
await refused("proof dated 3 minutes ahead", chat({ siwx: b64(proofFields({ issuedAt: new Date(Date.now() + 3 * 60_000).toISOString() })) }), 400, "proof_from_the_future");
await refused("missing request", { siwx: b64(proofFields()) }, 400, "missing_request");
await refused("stream: true", chat({ request: { model: "m", stream: true } }), 422, "stream_not_supported");
await refused("stream: true on responses", chat({ request: { model: "m", stream: true } }), 422, "stream_not_supported", "/v1/responses");
await refused("top-up without a payment", {}, 400, "missing_payment", "/v1/topup");
await refused("balance without a proof", {}, 400, "missing_proof", "/v1/balance");
await refused("transactions with a bad limit", { siwx: b64(proofFields()), limit: 5000 }, 400, "invalid_request", "/v1/transactions");

await test("a proof 4 minutes old, or 1 minute ahead, is still sent", async () => {
  reset();
  await post("/v1/chat", chat({ siwx: b64(proofFields({ issuedAt: new Date(Date.now() - 4 * 60_000).toISOString() })) }));
  await post("/v1/chat", chat({ siwx: b64(proofFields({ issuedAt: new Date(Date.now() + 60_000).toISOString() })) }));
  assert.equal(seen.length, 2);
});

await test("invalid JSON, a non-object body, an unknown route, a wrong method", async () => {
  reset();
  assert.equal((await call("POST", "/v1/chat", undefined, "{nope")).json.error.code, "invalid_json");
  assert.equal((await call("POST", "/v1/chat", undefined, "[1]")).json.error.code, "invalid_json");
  const nf = await call("GET", "/v1/nope");
  assert.equal(nf.status, 404);
  assert.equal(nf.json.error.code, "not_found");
  const wm = await call("GET", "/v1/chat");
  assert.equal(wm.status, 405);
  assert.ok(wm.type.includes("application/json"));
  assert.equal(seen.length, 0);
});

await test("a body over the limit is a 413 JSON error", async () => {
  reset();
  const r = await call("POST", "/v1/chat", undefined, JSON.stringify({ pad: "x".repeat(9 * 1024 * 1024) }));
  assert.equal(r.status, 413);
  assert.equal(r.json.error.code, "body_too_large");
  assert.equal(seen.length, 0);
});

// --- Venice's refusals ride inside a 200 ---------------------------------------------

const mapped = async (name, m, upstreamStatus, reason) => test(name, async () => {
  reset(m);
  const r = await post("/v1/chat", chat());
  assert.equal(r.status, 200, "must be 200 so the gateway does not retry a spent proof");
  assert.equal(r.json.ok, false);
  assert.equal(r.json.upstream_status, upstreamStatus);
  assert.equal(r.json.reason, reason);
  assert.equal(r.json.error, undefined, "a 2xx body must not have a top-level error key");
  assert.equal(r.json.result, undefined);
});

await mapped("Venice 402 -> balance_low", "low", 402, "balance_low");
await mapped("Venice 401 nonce reuse -> proof_already_used", "reused", 401, "proof_already_used");
await mapped("Venice 401 other -> proof_rejected", "badsig", 401, "proof_rejected");
await mapped("Venice 429 -> rate_limited", "limited", 429, "rate_limited");
await mapped("Venice 500 -> upstream_failed", "boom", 500, "upstream_failed");
await mapped("Venice redirect is not followed -> upstream_error", "redirect", 302, "upstream_error");

await test("the low-balance answer carries Venice's instructions unchanged", async () => {
  reset("low");
  const r = await post("/v1/chat", chat());
  assert.deepEqual(r.json.data, LOW_BALANCE);
});

await test("an HTML error page from Venice still arrives as JSON", async () => {
  reset("html502");
  const r = await post("/v1/chat", chat());
  assert.equal(r.status, 200);
  assert.equal(r.json.reason, "upstream_failed");
  assert.equal(r.json.upstream_status, 502);
  assert.ok(r.json.data.text.includes("<html>"));
  assert.ok(r.text.startsWith("{"));
});

// --- gateway phrase scan (design rule 6) --------------------------------------------

const scanHits = (raw) => PHRASES.filter((p) => raw.toLowerCase().includes(p));

await test("no gateway phrase survives in the raw bytes; decoded text is identical", async () => {
  reset("phrases");
  const r = await post("/v1/chat", chat());
  assert.deepEqual(scanHits(r.text), []);
  assert.equal(r.json.data.choices[0].message.content, PHRASES.join(" | ") + " | TIMEOUT Timeout");
});

await test("Venice's own maxTimeoutSeconds key is escaped and still decodes", async () => {
  reset();
  const r = await post("/v1/topup/terms", {});
  assert.deepEqual(scanHits(r.text), []);
  assert.equal(r.json.data.accepts[0].maxTimeoutSeconds, 300);
  reset("low");
  const low = await post("/v1/chat", chat());
  assert.deepEqual(scanHits(low.text), []);
  assert.equal(low.json.data.accepts[0].maxTimeoutSeconds, 300);
});

await test("the unknown-outcome and signin-info bodies hold no phrase", async () => {
  reset("slow");
  assert.deepEqual(scanHits((await post("/v1/chat", chat())).text), []);
  reset();
  assert.deepEqual(scanHits((await post("/v1/signin-info", {})).text), []);
});

// --- Venice unreachable, or silent ----------------------------------------------------

await test("no answer before the deadline -> 200 upstream_unknown, with a hint", async () => {
  reset("slow");
  const r = await post("/v1/chat", chat());
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.reason, "upstream_unknown");
  assert.equal(r.json.upstream_status, null);
  assert.ok(r.json.hint.includes("/v1/transactions"));
});

await test("models and top-up terms carry no credential, so silence is a retryable 503", async () => {
  reset("slow");
  const m = await post("/v1/models", { type: "video" });
  assert.equal(m.status, 503);
  assert.equal(m.json.error.code, "upstream_unreachable");
  assert.equal((await post("/v1/topup/terms", {})).status, 503);
  await new Promise((r) => setTimeout(r, 1600));
});

// --- wallet routes ------------------------------------------------------------------------

await test("balance and transactions use the proof's own address", async () => {
  reset();
  const b = await post("/v1/balance", { siwx: b64(proofFields()) });
  assert.equal(b.json.ok, true);
  assert.equal(b.json.data.data.balanceUsd, 4.87);
  assert.equal(seen[0].method, "GET");
  assert.equal(seen[0].url, "/x402/balance/" + WALLET);
  assert.equal(seen[0].body, "");
  const t = await post("/v1/transactions", { siwx: b64(proofFields()), limit: 5, offset: 10 });
  assert.equal(t.json.ok, true);
  assert.equal(seen[1].url, "/x402/transactions/" + WALLET + "?limit=5&offset=10");
});

await test("top-up terms: Venice's 402 listing is the answer", async () => {
  reset();
  const r = await post("/v1/topup/terms", {});
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.upstream_status, 402);
  assert.equal(r.json.data.accepts[0].amount, "5000000");
  assert.equal(seen[0].headers["payment-signature"], undefined);
  assert.equal(seen[0].headers["sign-in-with-x"], undefined);
});

await test("top-up forwards the signed payment and decodes the settlement", async () => {
  reset();
  const r = await post("/v1/topup", { payment: "c2lnbmVkLXBheW1lbnQ=" });
  assert.equal(r.json.ok, true);
  assert.equal(seen[0].headers["payment-signature"], "c2lnbmVkLXBheW1lbnQ=");
  assert.equal(seen[0].url, "/x402/top-up");
  assert.equal(r.json.data.data.newBalance, 5);
  assert.equal(r.json.settlement.transaction, "0xec85");
});

await test("a repeated payment is Venice's refusal inside a 200", async () => {
  reset();
  const r = await post("/v1/topup", { payment: "cmVwZWF0" });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.reason, "bad_request");
  assert.equal(r.json.settlement, null);
});

await test("a silent top-up says to check the balance first", async () => {
  reset("slow");
  const r = await post("/v1/topup", { payment: "c2lnbmVkLXBheW1lbnQ=" });
  assert.equal(r.json.reason, "upstream_unknown");
  assert.ok(r.json.hint.includes("/v1/balance"));
  await new Promise((res) => setTimeout(res, 1000));
});

// --- models ---------------------------------------------------------------------------------

await test("models: cached per type, no proof sent, bad type refused", async () => {
  reset();
  const a = await post("/v1/models", { type: "image" });
  const b = await post("/v1/models", { type: "image" });
  assert.equal(a.json.data.data[0].id, "m-image");
  assert.equal(b.text, a.text);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/models?type=image");
  assert.equal(seen[0].headers["sign-in-with-x"], undefined);
  const d = await call("GET", "/v1/models");
  assert.equal(d.json.data.data[0].id, "m-default");
  assert.equal(seen[1].url, "/models");
  assert.equal((await post("/v1/models", { type: "../x402" })).status, 400);
});

// --- privacy rule 4 --------------------------------------------------------------------------

await test("a Venice-hosted link in a response is flagged; other links are not", async () => {
  reset("link");
  const r = await post("/v1/chat", chat());
  assert.equal(r.json.warnings.length, 1);
  assert.ok(r.json.warnings[0].startsWith("venice_hosted_link"));
  reset();
  assert.equal((await post("/v1/chat", chat())).json.warnings, undefined);
});

// --- Venice down entirely -------------------------------------------------------------------

await test("Venice unreachable -> 503 JSON; the proof was never sent", async () => {
  await new Promise((r) => mock.close(r));
  mock.closeAllConnections?.();
  const r = await post("/v1/chat", chat());
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, "upstream_unreachable");
  assert.ok(r.type.includes("application/json"));
});

console.log = realLog;
console.error = realErr;
server.close();
server.closeAllConnections?.();
console.log(failures ? "\n" + failures + " failed" : "\nall passed");
process.exit(failures ? 1 : 0);
