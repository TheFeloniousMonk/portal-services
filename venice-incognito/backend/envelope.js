// Turns whatever Venice answered into the service's JSON envelope, and makes the
// serialized bytes safe for gateways. See the Skill's references/design-rules.md.

// Gateways (SAGE) scan the first 2 KB of a 2xx body, raw and case-insensitive,
// for these phrases and treat a match as a failed relay, even inside a JSON
// string or key. Venice's own JSON contains one (the key maxTimeoutSeconds in
// every payment option) and model output can contain any of them. Rule 6.
const GATEWAY_PHRASES = [
  "offchain rate limit hit by relayer proxy", "session relay limit reached", "claimable portion fully consumed",
  "missing trie node", "node is unhealthy", "block not found", "header not found", "state not available",
  "pruned state", "metadata is not found", "historical state", "state has been pruned", "block has been pruned",
  "is pruned", "height is not available", "lowest height is", "haven't been fully indexed", "not been fully indexed",
  "lite fullnode", "api is not supported", "excluded from account secondary indexes",
  "connection refused", "connection reset", "timeout", "bad gateway", "service unavailable", "gateway timeout",
];
const PHRASE_RES = GATEWAY_PHRASES.map((p) => new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"));

// Applied only to JSON.stringify output. There a phrase can sit only inside a
// string (a value or a key), so writing its second letter as a \u escape is
// valid JSON and decodes to the identical text. The whole body is rewritten,
// not just the first 2 KB: it is cheap, and it does not depend on field order.
export function escapeGatewayPhrases(json) {
  let out = json;
  for (const re of PHRASE_RES) {
    out = out.replace(re, (m) => m[0] + "\\u" + m.charCodeAt(1).toString(16).padStart(4, "0") + m.slice(2));
  }
  return out;
}

export const serialize = (payload) => Buffer.from(escapeGatewayPhrases(JSON.stringify(payload)));

const REASONS = { 400: "bad_request", 404: "bad_request", 413: "bad_request", 415: "bad_request", 422: "bad_request", 401: "proof_rejected", 402: "balance_low", 403: "forbidden", 429: "rate_limited" };

function reasonFor(status, data) {
  if (status === 401 && data && data.code === "X402_SIGN_IN_NONCE_REUSED") return "proof_already_used";
  if (REASONS[status]) return REASONS[status];
  return status >= 500 ? "upstream_failed" : "upstream_error";
}

// Venice's body as a JSON value. Anything that is not JSON still rides inside
// the envelope: text as text, other bytes as base64.
function decodeBody(headers, body) {
  const type = (headers.get("content-type") || "").toLowerCase();
  if (!body.length) return null;
  if (type.includes("json") || body[0] === 0x7b || body[0] === 0x5b) {
    try {
      return JSON.parse(body.toString("utf8"));
    } catch { /* fall through: mislabeled or cut short */ }
  }
  if (type.startsWith("text/") || type.includes("json") || type === "") {
    return { content_type: type || "unknown", text: body.toString("utf8").slice(0, 4000) };
  }
  return { content_type: type, base64: body.toString("base64") };
}

const numberOrNull = (v) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Venice sends the balance on some routes only (image and responses, not chat;
// tested 2026-12-11), and under two names.
function balanceFrom(headers) {
  return numberOrNull(headers.get("x-balance-remaining")) ?? numberOrNull(headers.get("x-venice-balance-usd"));
}

function rateLimitFrom(headers) {
  const remaining = numberOrNull(headers.get("x-ratelimit-remaining")) ?? numberOrNull(headers.get("x-ratelimit-remaining-requests"));
  const resets = numberOrNull(headers.get("x-ratelimit-resets"));
  if (remaining === null && resets === null) return null;
  return { remaining, resets_at: resets !== null && resets > 1e11 ? new Date(resets).toISOString() : null };
}

// Privacy rule: a link to a Venice host that the caller would fetch themselves
// shows Venice the caller's address. Version 1 routes return none (tested); this
// flags one if Venice ever starts to.
function veniceLinks(value, found = []) {
  if (found.length >= 5) return found;
  if (typeof value === "string") {
    if (value.length < 2048 && /^https?:\/\/([a-z0-9-]+\.)*venice\.ai(\/|$|[:?#])/i.test(value)) found.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) veniceLinks(v, found);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) veniceLinks(v, found);
  }
  return found;
}

// okStatuses: the Venice statuses that mean success for this route (the top-up
// terms arrive as a 402, which is the answer, not a refusal).
export function envelope(meta, up, { okStatuses = [200], extra } = {}) {
  const data = decodeBody(up.headers, up.body);
  const ok = okStatuses.includes(up.status);
  const out = {
    ...meta,
    ok,
    upstream_status: up.status,
    reason: ok ? null : reasonFor(up.status, data),
    balance_remaining_usd: balanceFrom(up.headers),
    rate_limit: rateLimitFrom(up.headers),
    venice_request_id: up.headers.get("x-request-id") || (data && data.venice_request_id) || null,
  };
  const links = veniceLinks(data);
  if (links.length) out.warnings = ["venice_hosted_link: fetching a venice.ai link yourself shows Venice your address"];
  if (extra) Object.assign(out, extra(up, data));
  out.data = data; // bulky content last
  return out;
}

export function unknownOutcome(meta, hint) {
  return {
    ...meta,
    ok: false,
    upstream_status: null,
    reason: "upstream_unknown",
    balance_remaining_usd: null,
    rate_limit: null,
    venice_request_id: null,
    hint,
    data: null,
  };
}
