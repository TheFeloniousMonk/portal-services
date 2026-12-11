// Configuration for the venice-incognito backend. Every knob is a VI_*
// environment variable so an operator can tune the service without editing code.
//
// There is no secret here and there must never be one: the service holds no
// Venice key and no wallet. Callers bring their own wallet proof.

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== undefined && v !== "" ? n : d;
};
const str = (v, d) => (v === undefined || v === "" ? d : String(v));

export const config = Object.freeze({
  service: "venice-incognito",
  version: "1.0.0",
  port: num(process.env.PORT, 8080),

  // --- upstream ---------------------------------------------------------
  upstreamBase: str(process.env.VI_UPSTREAM_BASE, "https://api.venice.ai/api/v1").replace(/\/+$/, ""),
  // The one User-Agent Venice sees. It carries no version and must be the same
  // on every supplier, so suppliers cannot be told apart by it.
  userAgent: "venice-incognito",
  // How long to wait for Venice. Set it below the relay limit of the gateway in
  // front of this supplier, so a slow model fails as a clean JSON answer and not
  // as a dropped relay. Measured on 2026-12-11: a 700-token answer from a large
  // model took 11 to 15 s, a 1024 x 1024 image 4 to 10 s.
  upstreamDeadlineMs: num(process.env.VI_UPSTREAM_DEADLINE_MS, 25_000),
  // Top-up settlement took under a second when measured; Venice's own example
  // allows much longer. Same rule: below the gateway's relay limit.
  topupDeadlineMs: num(process.env.VI_TOPUP_DEADLINE_MS, 25_000),

  // --- cache --------------------------------------------------------------
  // Only Venice's public model catalog is cached. Nothing a caller sends or
  // receives is ever kept.
  modelsTtlMs: num(process.env.VI_MODELS_TTL_MS, 5 * 60_000),

  // --- proof checks (done locally, before Venice spends the nonce) -----------
  // The domain every proof must name, and the uri offered by /v1/signin-info.
  // Venice does not check uri (tested 2026-12-11), so it is advice, not a rule.
  proofDomain: str(process.env.VI_PROOF_DOMAIN, "api.venice.ai"),
  proofUri: str(process.env.VI_PROOF_URI, "https://api.venice.ai"),
  // Venice rejects a proof older than 5 minutes, and one dated in the future.
  // These only stop proofs Venice is certain to refuse; anything close to the
  // edge is sent, in case this host's clock is the one that is off.
  proofMaxAgeMs: num(process.env.VI_PROOF_MAX_AGE_MS, 5 * 60_000),
  proofMaxAheadMs: num(process.env.VI_PROOF_MAX_AHEAD_MS, 2 * 60_000),

  // --- request limits -----------------------------------------------------
  // Chat requests can carry images as base64. Well under the 16 MiB that
  // application-side clients allow.
  maxBodyBytes: num(process.env.VI_MAX_BODY_BYTES, 8 * 1024 * 1024),
});
