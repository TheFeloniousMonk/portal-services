// Local checks on a caller's SIGN-IN-WITH-X proof.
//
// Venice spends a proof's nonce on every answer it gives, a refusal included
// (tested 2026-12-11). So anything that can be seen to be wrong here is refused
// before it is sent, and the caller can correct it and send the same proof again.
// The signature is not verified here; Venice does that.

export class ProofError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

// Accepts the base64 string Venice documents, or the same proof as a JSON
// object. Returns the header value to send and the wallet address it names.
export function checkProof(input, { domain, maxAgeMs, maxAheadMs, now = Date.now() }) {
  if (input === undefined || input === null || input === "") {
    throw new ProofError("missing_proof", "This route needs a wallet proof in \"siwx\". POST /v1/signin-info says what to sign.");
  }
  let fields;
  let header;
  if (typeof input === "string") {
    header = input.trim();
    if (!BASE64_RE.test(header)) throw new ProofError("proof_malformed", "siwx must be base64 text or a JSON object.");
    try {
      fields = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    } catch {
      throw new ProofError("proof_malformed", "siwx does not decode to JSON.");
    }
  } else if (typeof input === "object" && !Array.isArray(input)) {
    fields = input;
    header = Buffer.from(JSON.stringify(input), "utf8").toString("base64");
  } else {
    throw new ProofError("proof_malformed", "siwx must be base64 text or a JSON object.");
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    throw new ProofError("proof_malformed", "siwx does not decode to a JSON object.");
  }
  const address = typeof fields.address === "string" ? fields.address.trim() : "";
  if (!EVM_RE.test(address) && !SOLANA_RE.test(address)) {
    throw new ProofError("proof_malformed", "siwx.address must be a Base (0x...) or Solana wallet address.");
  }
  if (typeof fields.signature !== "string" || !fields.signature) {
    throw new ProofError("proof_malformed", "siwx.signature is missing.");
  }
  // Older clients send the signed message itself in place of its fields. Venice
  // still accepts that form, and its parts cannot be checked here, so it passes.
  if (typeof fields.message === "string" && fields.domain === undefined) return { header, address };

  for (const key of ["domain", "nonce", "issuedAt", "chainId"]) {
    if (typeof fields[key] !== "string" || !fields[key]) throw new ProofError("proof_malformed", "siwx." + key + " is missing.");
  }
  if (fields.domain !== domain) {
    throw new ProofError("proof_wrong_domain", "siwx.domain must be " + domain + ".");
  }
  const issued = Date.parse(fields.issuedAt);
  if (!Number.isFinite(issued)) throw new ProofError("proof_malformed", "siwx.issuedAt is not a date.");
  if (now - issued > maxAgeMs) {
    throw new ProofError("proof_expired", "This proof was signed more than " + Math.round(maxAgeMs / 1000) + " seconds ago. Sign a new one.");
  }
  if (issued - now > maxAheadMs) {
    throw new ProofError("proof_from_the_future", "siwx.issuedAt is ahead of this server's clock. Check your clock against server_time in GET /v1/health.");
  }
  return { header, address };
}
