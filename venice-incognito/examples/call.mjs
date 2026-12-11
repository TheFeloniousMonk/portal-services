// A caller for Venice Incognito. It signs with a Base wallet on your machine and
// talks only to the service; it never contacts Venice.
//
//   VI_URL          where the service answers (a local backend, or a gateway's URL for it)
//   VI_WALLET_KEY   the wallet's private key (0x...), or
//   VI_WALLET_KEY_FILE  a file holding it
//
//   node call.mjs info                         what to sign, and the supplier's clock
//   node call.mjs models [type]                Venice's model ids
//   node call.mjs balance                      the wallet's Venice balance
//   node call.mjs transactions [limit]         its ledger
//   node call.mjs chat <model> "<prompt>"      one chat completion
//   node call.mjs image <model> "<prompt>" [out.webp]
//   node call.mjs topup-terms                  what Venice accepts for a top-up
//   node call.mjs topup <usd> --confirm        SPENDS USDC: signs a payment and tops up
//
// Use a dedicated wallet with a small balance. Each proof lets whoever carries it
// make one request against the wallet's Venice balance.
import fs from "node:fs";
import crypto from "node:crypto";
import { Wallet } from "ethers";

const URL_ = (process.env.VI_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
const [cmd, ...args] = process.argv.slice(2);

function wallet() {
  const key = process.env.VI_WALLET_KEY || (process.env.VI_WALLET_KEY_FILE && fs.readFileSync(process.env.VI_WALLET_KEY_FILE, "utf8").trim());
  if (!key) throw new Error("Set VI_WALLET_KEY or VI_WALLET_KEY_FILE.");
  return new Wallet(key);
}

async function post(path, body) {
  const res = await fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const json = await res.json();
  if (json.error) throw new Error(`${res.status} ${json.error.code}: ${json.error.message}`);
  return json;
}

// A fresh proof for every request: an EIP-4361 message built from the service's
// signin-info, signed locally. Nothing but the finished proof leaves this machine.
let signInfo = null;
async function proof(w) {
  signInfo ??= (await post("/v1/signin-info")).sign;
  const fields = {
    domain: signInfo.domain, address: w.address, statement: signInfo.statement, uri: signInfo.uri,
    version: signInfo.version, nonce: crypto.randomBytes(16).toString("hex"), issuedAt: new Date().toISOString(),
  };
  const message =
    `${fields.domain} wants you to sign in with your Ethereum account:\n${fields.address}\n\n${fields.statement}\n\n` +
    `URI: ${fields.uri}\nVersion: ${fields.version}\nChain ID: 8453\nNonce: ${fields.nonce}\nIssued At: ${fields.issuedAt}`;
  return { ...fields, chainId: "eip155:8453", type: "eip191", signature: await w.signMessage(message) };
}

// Venice's answer is inside a 200. ok: false carries Venice's status and a reason.
function unwrap(r) {
  if (!r.ok) {
    const detail = r.data && (r.data.error || r.data.message || r.data.text) ? " - " + JSON.stringify(r.data.error || r.data.message || r.data.text).slice(0, 300) : "";
    throw new Error(`Venice said no: ${r.reason} (status ${r.upstream_status})${detail}${r.hint ? "\n" + r.hint : ""}`);
  }
  if (r.warnings) console.error("warning:", r.warnings.join("; "));
  return r.data;
}

const commands = {
  async info() {
    const info = await post("/v1/signin-info");
    const health = await (await fetch(URL_ + "/v1/health")).json();
    console.log(JSON.stringify({ sign: info.sign, rules: info.rules }, null, 2));
    console.log(`supplier clock ${health.server_time}, yours ${new Date().toISOString()}`);
  },
  async models(type = "text") {
    for (const m of unwrap(await post("/v1/models", { type })).data) console.log(m.id);
  },
  async balance() {
    const w = wallet();
    console.log(JSON.stringify(unwrap(await post("/v1/balance", { siwx: await proof(w) })).data, null, 2));
  },
  async transactions(limit = "10") {
    const w = wallet();
    const d = unwrap(await post("/v1/transactions", { siwx: await proof(w), limit: Number(limit) })).data;
    for (const t of d.transactions) console.log(t.createdAt, t.type.padEnd(7), String(t.amount).padStart(12), t.modelId || "");
  },
  async chat(model, prompt) {
    if (!model || !prompt) throw new Error('usage: chat <model> "<prompt>"');
    const w = wallet();
    const r = await post("/v1/chat", {
      siwx: await proof(w),
      // Cap the answer: a long reply from a large model can outlast a relay.
      request: { model, messages: [{ role: "user", content: prompt }], max_completion_tokens: 600, venice_parameters: { include_venice_system_prompt: false } },
    });
    const d = unwrap(r);
    console.log(d.choices[0].message.content);
    console.error(`[${d.usage?.total_tokens ?? "?"} tokens; calls left this window: ${r.rate_limit?.remaining ?? "?"}]`);
  },
  async image(model, prompt, out = "image.webp") {
    if (!model || !prompt) throw new Error('usage: image <model> "<prompt>" [out.webp]');
    const w = wallet();
    const d = unwrap(await post("/v1/image/generate", { siwx: await proof(w), request: { model, prompt, width: 1024, height: 1024, format: "webp" } }));
    fs.writeFileSync(out, Buffer.from(d.images[0], "base64"));
    console.log("wrote", out);
  },
  async "topup-terms"() {
    for (const a of unwrap(await post("/v1/topup/terms")).accepts) console.log(`${a.network}: at least ${Number(a.amount) / 1e6} USDC to ${a.payTo}`);
  },
  async topup(usd, flag) {
    const amount = Number(usd);
    const w = wallet();
    const terms = unwrap(await post("/v1/topup/terms"));
    const rail = terms.accepts.find((a) => a.network === "eip155:8453");
    if (!rail) throw new Error("Venice offered no Base payment option.");
    const min = Number(rail.amount) / 1e6;
    if (!(amount >= min)) throw new Error(`Give an amount of at least ${min} (USDC).`);
    console.log(`Top up ${amount} USDC on Base from ${w.address} to Venice (${rail.payTo}).`);
    if (flag !== "--confirm") return console.log("Nothing was signed or sent. Add --confirm to pay.");
    // The payment is signed here and names Venice's address and the amount, so the
    // service can only pass it on. Venice credits the paying wallet.
    const { createPaymentHeader } = await import("x402/client");
    const { createSigner } = await import("x402/types");
    const payment = await createPaymentHeader(await createSigner("base", w.privateKey), terms.x402Version, {
      scheme: "exact", network: "base", maxAmountRequired: String(Math.round(amount * 1e6)),
      resource: "https://api.venice.ai/api/v1/x402/top-up", description: "Venice x402 top-up", mimeType: "application/json",
      payTo: rail.payTo, maxTimeoutSeconds: rail.maxTimeoutSeconds, asset: rail.asset, extra: rail.extra,
    });
    const r = await post("/v1/topup", { payment });
    if (r.reason === "upstream_unknown") return console.log("No answer in time. Run `balance` before trying again; this payment cannot be charged twice.");
    const d = unwrap(r);
    console.log(`credited ${d.data.amountCredited}, new balance ${d.data.newBalance}, transaction ${r.settlement?.transaction ?? "?"}`);
  },
};

if (!commands[cmd]) {
  console.log("commands: " + Object.keys(commands).join(", "));
  process.exit(cmd ? 1 : 0);
}
commands[cmd](...args).catch((err) => { console.error(err.message); process.exit(1); });
