// Venice Incognito quickstart (Base wallet, Node 20+). Reads the balance, then asks one question.
//   npm install ethers
//   VI_URL=<where the service answers> VI_WALLET_KEY=0x... node quickstart.mjs
import crypto from "node:crypto";
import { Wallet } from "ethers";

const SERVICE = process.env.VI_URL.replace(/\/+$/, "");
const wallet = new Wallet(process.env.VI_WALLET_KEY);

// One proof per request. The text signed here must match these fields exactly.
async function proof() {
  const nonce = crypto.randomBytes(16).toString("hex");
  const issuedAt = new Date().toISOString();
  const message =
    `api.venice.ai wants you to sign in with your Ethereum account:\n${wallet.address}\n\n` +
    `Sign in to Venice AI\n\n` +
    `URI: https://api.venice.ai\nVersion: 1\nChain ID: 8453\nNonce: ${nonce}\nIssued At: ${issuedAt}`;
  return {
    domain: "api.venice.ai", address: wallet.address, statement: "Sign in to Venice AI",
    uri: "https://api.venice.ai", version: "1", chainId: "eip155:8453", type: "eip191",
    nonce, issuedAt, signature: await wallet.signMessage(message),
  };
}

async function call(path, body) {
  const res = await fetch(SERVICE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const reply = await res.json();
  if (reply.error) throw new Error(`refused before Venice (proof unspent): ${reply.error.code}: ${reply.error.message}`);
  if (!reply.ok) throw new Error(`Venice said no: ${reply.reason} (status ${reply.upstream_status})`);
  return reply.data;
}

const balance = await call("/v1/balance", { siwx: await proof() });
console.log("balance:", balance.data.balanceUsd, "USD");

const chat = await call("/v1/chat", {
  siwx: await proof(),
  request: {
    model: "grok-4-3",
    messages: [{ role: "user", content: "In one sentence, what is a lighthouse for?" }],
    max_completion_tokens: 600,
  },
});
console.log(chat.choices[0].message.content);
