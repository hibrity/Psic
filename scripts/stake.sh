#!/usr/bin/env bash
# stake.sh — delega DRT a um validador.
# Uso: ./scripts/stake.sh <conta> <validador|val0..3> <quantia_DRT>
# Saída (última linha): JSON com {hash, fee_udrt, altura}.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

FROM="${1:?uso: stake.sh <conta> <validador> <quantia_DRT>}"
VAL="${2:?uso: stake.sh <conta> <validador> <quantia_DRT>}"
AMOUNT="${3:?uso: stake.sh <conta> <validador> <quantia_DRT>}"

AMOUNT_UDRT="$(trf_to_udrt "$AMOUNT")"

# validador pode ser um nome de chave (val0..3) → endereço valoper
if [[ "$VAL" != *valoper* ]]; then
  VAL="$(texec keys show "$VAL" -a --bech val --keyring-backend "$KEYRING" | tr -d '\r')"
fi

OUT="$(texec_tx tx staking delegate "$VAL" "${AMOUNT_UDRT}${DENOM}" \
  $GAS_FLAGS --keyring-backend "$KEYRING" --broadcast-mode sync -y --output json --from "$FROM")"

HASH="$(echo "$OUT" | python3 -c "import json,sys; print(json.load(sys.stdin).get('txhash',''))")"
[[ -n "$HASH" ]] || { echo "falha ao delegar: $OUT" >&2; exit 1; }

TXJSON="$(wait_tx "$HASH")"
HEIGHT="$(echo "$TXJSON" | python3 -c "import json,sys; print(json.load(sys.stdin).get('height',''))")"

echo "{\"hash\":\"$HASH\",\"fee_udrt\":500,\"height\":$HEIGHT,\"amount_udrt\":$AMOUNT_UDRT,\"validator\":\"$VAL\"}"
