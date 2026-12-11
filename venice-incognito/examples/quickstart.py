# Venice Incognito quickstart (Base wallet, Python 3.9+). Reads the balance, then asks one question.
#   pip install eth-account
#   VI_URL=<where the service answers> VI_WALLET_KEY=0x... python quickstart.py
import json, os, secrets, urllib.request
from datetime import datetime, timezone
from eth_account import Account
from eth_account.messages import encode_defunct

SERVICE = os.environ["VI_URL"].rstrip("/")
wallet = Account.from_key(os.environ["VI_WALLET_KEY"])


def proof():
    """One proof per request. The text signed here must match these fields exactly."""
    nonce = secrets.token_hex(16)
    issued_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    message = (
        f"api.venice.ai wants you to sign in with your Ethereum account:\n{wallet.address}\n\n"
        "Sign in to Venice AI\n\n"
        f"URI: https://api.venice.ai\nVersion: 1\nChain ID: 8453\nNonce: {nonce}\nIssued At: {issued_at}"
    )
    signature = wallet.sign_message(encode_defunct(text=message)).signature.hex()
    return {
        "domain": "api.venice.ai", "address": wallet.address, "statement": "Sign in to Venice AI",
        "uri": "https://api.venice.ai", "version": "1", "chainId": "eip155:8453", "type": "eip191",
        "nonce": nonce, "issuedAt": issued_at,
        "signature": signature if signature.startswith("0x") else "0x" + signature,
    }


def call(path, body):
    req = urllib.request.Request(SERVICE + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=40) as res:
            reply = json.load(res)
    except urllib.error.HTTPError as err:  # a 4xx or 503 still carries a JSON body
        reply = json.load(err)
    if "error" in reply:
        raise RuntimeError(f"refused before Venice (proof unspent): {reply['error']['code']}: {reply['error']['message']}")
    if not reply["ok"]:
        raise RuntimeError(f"Venice said no: {reply['reason']} (status {reply['upstream_status']})")
    return reply["data"]


balance = call("/v1/balance", {"siwx": proof()})
print("balance:", balance["data"]["balanceUsd"], "USD")

chat = call("/v1/chat", {
    "siwx": proof(),
    "request": {
        "model": "grok-4-3",
        "messages": [{"role": "user", "content": "In one sentence, what is a lighthouse for?"}],
        "max_completion_tokens": 600,
    },
})
print(chat["choices"][0]["message"]["content"])
