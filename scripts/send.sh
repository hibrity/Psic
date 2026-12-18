#!/usr/bin/env bash
# send.sh — envia DRT entre contas.
# Uso: ./scripts/send.sh <de> <para> <quantia_DRT>
# Taxa determinística: gas 200000 × 0,0025 udrt = 500 udrt (0,0005 DRT).
# Saída (última linha): JSON com {hash, fee_udrt, altura} — consumido pelo smoke test.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

FROM="${1:?uso: send.sh <de> <para> <quantia_DRT>}"
TO="${2:?uso: send.sh <de> <para> <quantia_DRT>}"
AMOUNT="${3:?uso: send.sh <de> <para> <quantia_DRT>}"

AMOUNT_UDRT="$(trf_to_udrt "$AMOUNT")"

# endereço "para" pode ser um nome de chave
if [[ "$TO" != *1* ]]; then
  TO="$(texec keys show "$TO" -a --keyring-backend "$KEYRING" | tr -d '\r')"
fi

OUT="$(texec_tx tx bank send "$FROM" "$TO" "${AMOUNT_UDRT}${DENOM}" \
  $GAS_FLAGS --keyring-backend "$KEYRING" --broadcast-mode sync -y --output json)"

HASH="$(echo "$OUT" | python3 -c "import json,sys; print(json.load(sys.stdin).get('txhash',''))")"
[[ -n "$HASH" ]] || { echo "falha ao enviar: $OUT" >&2; exit 1; }

TXJSON="$(wait_tx "$HASH")"
HEIGHT="$(echo "$TXJSON" | python3 -c "import json,sys; print(json.load(sys.stdin).get('height',''))")"

echo "{\"hash\":\"$HASH\",\"fee_udrt\":500,\"height\":$HEIGHT,\"amount_udrt\":$AMOUNT_UDRT}"
