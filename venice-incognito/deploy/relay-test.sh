#!/usr/bin/env bash
# Beta TestNet only. Run ON the supplier host. Sends relays for venice-incognito
# through the protocol with pocket-ap, signed by an application staked for it.
#
# Key source, in order:
#   1. POCKET_APP_PRIVATE_KEY already in the environment (64 hex chars), e.g. the
#      app wallet exported from the Service Manager's Wallets tab;
#   2. $D/app-key.hex (mode 600, never committed) holding that hex.
# There is deliberately no keyring fallback: keys leave a keyring only through the
# Service Manager. The application must be staked for venice-incognito and the
# supplier must be in its current session, so wait one session after staking.
#
# These relays need no Venice wallet and cost nothing at Venice. To also test a
# paid route, pass a freshly signed proof (it is single use and expires 5 minutes
# after signing):   SIWX=<base64 proof> bash relay-test.sh
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
SERVICE=venice-incognito
if [ -z "${POCKET_APP_PRIVATE_KEY:-}" ] && [ -s "$D/app-key.hex" ]; then
  POCKET_APP_PRIVATE_KEY=$(tr -d '[:space:]' < "$D/app-key.hex")
fi
if [ -z "${POCKET_APP_PRIVATE_KEY:-}" ]; then
  echo "no application key: export POCKET_APP_PRIVATE_KEY or write $D/app-key.hex (mode 600)" >&2
  exit 1
fi
export POCKET_APP_PRIVATE_KEY
AP="pocket-ap call --config $D/rendered/pocket-ap.yaml --service $SERVICE --rpc-type rest"

# Print the named top-level fields of the last line of pocket-ap's output.
show() {
  python3 -c 'import sys,json
lines=sys.stdin.read().strip().splitlines()
t=lines[-1] if lines else ""
try:
    j=json.loads(t); print(json.dumps({k:j[k] for k in sys.argv[1:] if k in j})[:400])
except Exception:
    print("not JSON:", t[:300])' "$@"
}

echo "== GET /v1/version"
$AP -X GET --path /v1/version 2>&1 | show service version
echo "== GET /v1/health"
$AP -X GET --path /v1/health 2>&1 | show status server_time
echo "== POST /v1/signin-info (the card's functional probe: sign.domain = api.venice.ai)"
$AP -X POST --path /v1/signin-info --data '{}' 2>&1 | show sign
echo "== POST /v1/models (reaches Venice; no proof)"
$AP -X POST --path /v1/models --data '{"type":"embedding"}' 2>&1 | show ok upstream_status reason
echo "== POST /v1/topup/terms (Venice's 402 listing arrives as ok: true, upstream_status: 402)"
$AP -X POST --path /v1/topup/terms --data '{}' 2>&1 | show ok upstream_status reason
echo "== POST /v1/chat without a proof (must be a 4xx JSON error; Venice is not contacted)"
$AP -X POST --path /v1/chat --data '{"request":{"model":"x","messages":[]}}' 2>&1 | show error
if [ -n "${SIWX:-}" ]; then
  echo "== POST /v1/balance with the supplied proof"
  $AP -X POST --path /v1/balance --data "{\"siwx\":\"$SIWX\"}" 2>&1 | show ok upstream_status reason data
fi
unset POCKET_APP_PRIVATE_KEY
