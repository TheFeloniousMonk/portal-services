// The only code that talks to Venice.
//
// Privacy rules enforced here:
//   - The headers Venice sees are fixed: a constant User-Agent, Accept, the
//     Content-Type of a JSON body, and the caller's one credential header.
//     Nothing about the caller, the relay, or this supplier is added.
//   - Redirects are never followed, so a proof cannot be carried to another host.
//   - Nothing is kept: no cookie jar, no log of bodies, no retry.

// Failures that happen before a connection exists. The request never left, so
// the caller's proof is unspent and a retry on another supplier is correct.
const NEVER_SENT = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "EADDRNOTAVAIL",
  "UND_ERR_CONNECT_TIMEOUT", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function neverSent(err) {
  const seen = new Set();
  for (let e = err; e && !seen.has(e); e = e.cause) {
    seen.add(e);
    if (NEVER_SENT.has(e.code)) return true;
    if (Array.isArray(e.errors) && e.errors.length && e.errors.every((x) => NEVER_SENT.has(x.code))) return true;
  }
  return false;
}

export class Venice {
  constructor({ base, userAgent }) {
    this.base = base;
    this.userAgent = userAgent;
  }

  // outcome "answered":    Venice replied; status, headers, body (Buffer) are set.
  // outcome "unreachable": nothing was sent.
  // outcome "unknown":     the request went out and no complete answer came back.
  //                        A proof may be spent and a charge may have been made.
  async send({ method, path, credential, body, deadlineMs }) {
    const headers = { "User-Agent": this.userAgent, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (credential) headers[credential.name] = credential.value;
    let res;
    try {
      res = await fetch(this.base + path, {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(deadlineMs),
      });
    } catch (err) {
      return { outcome: neverSent(err) ? "unreachable" : "unknown" };
    }
    try {
      return { outcome: "answered", status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
    } catch {
      return { outcome: "unknown" };
    }
  }
}
