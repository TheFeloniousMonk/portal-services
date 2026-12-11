// Venice Incognito with a Solana wallet (Node 20+). Reads the wallet's Venice balance.
//   npm install tweetnacl bs58
//   VI_URL=<where the service answers> VI_SOLANA_KEYPAIR=/path/to/keypair.json node solana.mjs
// The keypair file is the 64-number JSON array that `solana-keygen new` writes.
import fs from "node:fs";
import crypto from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";

const SERVICE = process.env.VI_URL.replace(/\/+$/, "");
const keypair = nacl.sign.keyPair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.VI_SOLANA_KEYPAIR, "utf8"))));
const address = bs58.encode(keypair.publicKey);

function proof() {
  const nonce = crypto.randomBytes(16).toString("hex");
  const issuedAt = new Date().toISOString();
  // Solana's Chain ID line carries the genesis hash, without the "solana:" prefix.
  const message =
    `api.venice.ai wants you to sign in with your Solana account:\n${address}\n\n` +
    `Sign in to Venice AI\n\n` +
    `URI: https://api.venice.ai\nVersion: 1\nChain ID: 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp\nNonce: ${nonce}\nIssued At: ${issuedAt}`;
  return {
    domain: "api.venice.ai", address, statement: "Sign in to Venice AI",
    uri: "https://api.venice.ai", version: "1", chainId: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", type: "ed25519",
    nonce, issuedAt, signature: bs58.encode(nacl.sign.detached(Buffer.from(message, "utf8"), keypair.secretKey)),
  };
}

const res = await fetch(SERVICE + "/v1/balance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ siwx: proof() }) });
const reply = await res.json();
if (reply.error || !reply.ok) throw new Error(JSON.stringify(reply.error || { reason: reply.reason, detail: reply.data }));
console.log(address, "balance:", reply.data.data.balanceUsd, "USD");
