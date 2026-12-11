// venice-incognito backend for Pocket Network: incognito mode for Venice AI.
//
// A caller reaches Venice through Pocket, so Venice sees this supplier and never
// the caller. The caller pays Venice from their own wallet: they sign a wallet
// proof locally and send it in the JSON body, and this backend moves it into the
// header Venice expects. The backend holds no key and no wallet, stores nothing,
// and logs no body, proof, or address.
//
// HTTP contract (every response is a JSON object, including errors; see the
// Skill's references/design-rules.md):
//   GET|HEAD /              -> {service, status}             RelayMiner reachability ping
//   GET  /healthz           -> {status}                      container readiness
//   GET  /v1/health         -> {status, server_time}         readiness, and a clock for callers
//   GET  /v1/version        -> {service, version}            identity probe
//   GET  /v1/openapi.json   -> the OpenAPI document
//   POST /v1/signin-info    -> what to sign                  answered locally, deterministic
//   POST /v1/models         -> Venice's model catalog        no proof
//   POST /v1/chat | /v1/responses | /v1/embeddings | /v1/image/generate
//                           -> {siwx, request}               request is Venice's own body
//   POST /v1/balance | /v1/transactions -> {siwx}            the proof's own wallet
//   POST /v1/topup/terms    -> Venice's payment options      no proof
//   POST /v1/topup          -> {payment}                     a signed x402 payment, forwarded
//
// Status rule: once Venice has answered, this returns 200 with Venice's status
// inside (ok, upstream_status, reason). The caller's proof is spent by then, so
// a gateway retry could not help. Only "Venice was never reached" is a 503.

import http from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";
import { checkProof, ProofError } from "./proof.js";
import { Venice } from "./venice.js";
import { serialize, envelope, unknownOutcome } from "./envelope.js";

const SCHEMA_VERSION = "1";
const META = Object.freeze({ service: config.service, schema_version: SCHEMA_VERSION });
const OPENAPI = readFileSync(new URL("./openapi.json", import.meta.url));

const venice = new Venice({ base: config.upstreamBase, userAgent: config.userAgent });

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = (code, message) => new HttpError(400, code, message);

function sendJson(res, status, payload) {
  const body = serialize(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(body);
  return body.length;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    // The RelayMiner forwards bodies with Transfer-Encoding: chunked and no
    // Content-Length, so the size is only known as the stream arrives.
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "body_too_large", "Request body exceeds " + limit + " bytes."));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function parseJsonObject(buf) {
  if (!buf.length) return {};
  let value;
  try {
    value = JSON.parse(buf.toString("utf8"));
  } catch {
    throw bad("invalid_json", "The request body is not valid JSON.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("invalid_json", "The request body must be a JSON object.");
  return value;
}

function proofOf(body) {
  try {
    return checkProof(body.siwx, { domain: config.proofDomain, maxAgeMs: config.proofMaxAgeMs, maxAheadMs: config.proofMaxAheadMs });
  } catch (err) {
    if (err instanceof ProofError) throw bad(err.code, err.message);
    throw err;
  }
}

function veniceRequest(body) {
  const r = body.request;
  if (!r || typeof r !== "object" || Array.isArray(r)) throw bad("missing_request", "Put Venice's request body in \"request\".");
  return r;
}

const SPENT_HINT = "Venice did not answer in time. The proof may be spent and the call may have been charged. Check /v1/transactions, then sign a new proof.";

// One call to Venice, mapped to this service's answer.
//   retryable: no caller credential was sent, so a gateway retry is harmless and
//   an unknown outcome is reported as a 503 like an unreachable one.
async function relay({ method, path, credential, body, deadlineMs, retryable = false, okStatuses, extra, hint = SPENT_HINT }) {
  const up = await venice.send({
    method,
    path,
    credential,
    body: body === undefined ? undefined : JSON.stringify(body),
    deadlineMs: deadlineMs ?? config.upstreamDeadlineMs,
  });
  if (up.outcome === "unreachable" || (up.outcome === "unknown" && retryable)) {
    throw new HttpError(503, "upstream_unreachable", "Venice could not be reached. Nothing was sent, so the same request can be sent again.");
  }
  if (up.outcome === "unknown") return { status: 200, upstream: null, payload: unknownOutcome(META, hint) };
  return { status: 200, upstream: up.status, payload: envelope(META, up, { okStatuses, extra }) };
}

// --- routes that carry a proof to Venice -------------------------------------

function inference(path, { noStream = false, force } = {}) {
  return async (body) => {
    const proof = proofOf(body);
    let request = veniceRequest(body);
    if (noStream && request.stream === true) {
      throw new HttpError(422, "stream_not_supported", "Streaming is not available through a gateway. Send \"stream\": false or leave it out.");
    }
    if (force) request = { ...request, ...force };
    return relay({ method: "POST", path, credential: { name: "SIGN-IN-WITH-X", value: proof.header }, body: request });
  };
}

function intIn(body, key, dflt, min, max) {
  const v = body[key];
  if (v === undefined || v === null || v === "") return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad("invalid_request", key + " must be an integer from " + min + " to " + max + ".");
  return n;
}

async function balance(body) {
  const proof = proofOf(body);
  return relay({ method: "GET", path: "/x402/balance/" + encodeURIComponent(proof.address), credential: { name: "SIGN-IN-WITH-X", value: proof.header } });
}

async function transactions(body) {
  const proof = proofOf(body);
  const limit = intIn(body, "limit", 20, 1, 100);
  const offset = intIn(body, "offset", 0, 0, 1_000_000);
  return relay({
    method: "GET",
    path: "/x402/transactions/" + encodeURIComponent(proof.address) + "?limit=" + limit + "&offset=" + offset,
    credential: { name: "SIGN-IN-WITH-X", value: proof.header },
  });
}

// --- top-up --------------------------------------------------------------------

// Venice answers a top-up with no payment by listing what it accepts, as a 402.
// Here that listing is the answer, so it is a success.
async function topupTerms() {
  return relay({ method: "POST", path: "/x402/top-up", retryable: true, okStatuses: [402] });
}

function decodeSettlement(headers) {
  const raw = headers.get("payment-response");
  if (!raw) return null;
  try {
    return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

// The signed payment names Venice's address and the amount, and Venice credits
// the paying wallet, so forwarding it cannot redirect it. It cannot settle twice.
async function topup(body) {
  const payment = typeof body.payment === "string" ? body.payment.trim() : "";
  if (!payment) throw bad("missing_payment", "Put the signed x402 payment (the PAYMENT-SIGNATURE value) in \"payment\". POST /v1/topup/terms lists what Venice accepts.");
  if (!/^[A-Za-z0-9+/_=-]+$/.test(payment)) throw bad("payment_malformed", "payment must be base64 text.");
  return relay({
    method: "POST",
    path: "/x402/top-up",
    credential: { name: "PAYMENT-SIGNATURE", value: payment },
    deadlineMs: config.topupDeadlineMs,
    extra: (up) => ({ settlement: decodeSettlement(up.headers) }),
    hint: "Venice did not answer in time. The payment may have settled. Check /v1/balance before signing another; the same signed payment cannot be charged twice.",
  });
}

// --- no proof needed -----------------------------------------------------------

// Venice adds model types over time, so the value is checked for shape only.
const MODEL_TYPE_RE = /^[a-z_]{1,24}$/;
const modelsCache = new Map(); // type -> { at, result }

async function models(body) {
  const type = body.type === undefined || body.type === null || body.type === "" ? "" : String(body.type);
  if (type && !MODEL_TYPE_RE.test(type)) throw bad("invalid_request", "type must be a model type such as text, image, embedding, or all.");
  const hit = modelsCache.get(type);
  if (hit && Date.now() - hit.at < config.modelsTtlMs) return hit.result;
  const result = await relay({ method: "GET", path: "/models" + (type ? "?type=" + type : ""), retryable: true });
  if (result.payload.ok) modelsCache.set(type, { at: Date.now(), result });
  return result;
}

// What a caller signs. Deterministic: it is the card's functional probe.
function signinInfo() {
  return {
    status: 200,
    upstream: null,
    payload: {
      ...META,
      sign: {
        domain: config.proofDomain,
        uri: config.proofUri,
        version: "1",
        statement: "Sign in to Venice AI",
        chains: [
          { chainId: "eip155:8453", type: "eip191", message: "EIP-4361 (Sign-In with Ethereum), Chain ID line 8453" },
          { chainId: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", type: "ed25519", message: "Solana sign-in message" },
        ],
        nonce: "32 random hex characters, new for every request",
        issuedAt: "the current time, ISO 8601",
      },
      rules: {
        single_use: true,
        max_age_seconds: Math.round(config.proofMaxAgeMs / 1000),
        spent_by_any_answer: true,
        covers_request_body: false,
        clock: "GET /v1/health returns server_time",
      },
      send_as: { field: "siwx", forms: ["base64 of the JSON proof", "the JSON proof as an object"] },
      advice: "A proof lets whoever carries it make one request against the wallet's Venice balance. Use a dedicated wallet with a small balance.",
    },
  };
}

const local = (payload) => () => ({ status: 200, upstream: null, payload: { ...META, ...payload } });

const POST_ROUTES = {
  "/v1/chat": inference("/chat/completions", { noStream: true }),
  "/v1/responses": inference("/responses", { noStream: true }),
  "/v1/embeddings": inference("/embeddings"),
  // Venice can return the image as raw bytes; a relay response must be JSON.
  "/v1/image/generate": inference("/image/generate", { force: { return_binary: false } }),
  "/v1/balance": balance,
  "/v1/transactions": transactions,
  "/v1/topup/terms": topupTerms,
  "/v1/topup": topup,
  "/v1/models": models,
  "/v1/signin-info": signinInfo,
};

const GET_ROUTES = {
  "/": local({ status: "ok" }),
  "/healthz": local({ status: "ok" }),
  "/v1/health": () => ({ status: 200, upstream: null, payload: { ...META, status: "ok", server_time: new Date().toISOString() } }),
  "/v1/version": local({ version: config.version }),
  "/v1/models": () => models({}),
  "/v1/signin-info": signinInfo,
};

// One line per request: route, statuses, duration, sizes. Never a body, a proof,
// a wallet address, or a query string.
function log(entry) {
  console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
}

async function handle(req, res) {
  const started = Date.now();
  const path = (req.url || "/").split("?")[0].replace(/\/+$/, "") || "/";
  let status = 500;
  let upstream = null;
  let bytesIn = 0;
  let bytesOut = 0;
  // A path that is not a route may hold anything a caller typed, so it is not logged.
  const logPath = POST_ROUTES[path] || GET_ROUTES[path] || path === "/v1/openapi.json" ? path : "(unknown)";
  try {
    if (req.method === "HEAD" && path === "/") {
      status = 200;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end();
    } else if (req.method === "GET" && path === "/v1/openapi.json") {
      status = 200;
      bytesOut = OPENAPI.length;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": OPENAPI.length });
      res.end(OPENAPI);
    } else {
      const known = POST_ROUTES[path] || GET_ROUTES[path];
      const route = req.method === "POST" ? POST_ROUTES[path] : req.method === "GET" ? GET_ROUTES[path] : null;
      if (!known) throw new HttpError(404, "not_found", "No such route. GET /v1/openapi.json lists them.");
      if (!route) throw new HttpError(405, "method_not_allowed", "Use " + (POST_ROUTES[path] ? "POST" : "GET") + " for this route.");
      let body = {};
      if (req.method === "POST") {
        const raw = await readBody(req, config.maxBodyBytes);
        bytesIn = raw.length;
        body = parseJsonObject(raw);
      }
      const result = await route(body);
      status = result.status;
      upstream = result.upstream;
      bytesOut = sendJson(res, result.status, result.payload);
    }
  } catch (err) {
    const known = err instanceof HttpError;
    status = known ? err.status : 500;
    const error = known ? { code: err.code, message: err.message } : { code: "internal", message: "The backend failed to handle this request." };
    if (!res.headersSent) bytesOut = sendJson(res, status, { ...META, error });
    else res.end();
    if (!known) console.error(JSON.stringify({ t: new Date().toISOString(), internal: String(err && err.name) }));
  }
  log({ method: req.method, path: logPath, status, upstream, ms: Date.now() - started, in: bytesIn, out: bytesOut });
}

export function createServer() {
  return http.createServer((req, res) => {
    handle(req, res);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createServer();
  server.listen(config.port, () => {
    console.log(JSON.stringify({ t: new Date().toISOString(), listening: config.port, service: config.service, version: config.version }));
  });
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
}
