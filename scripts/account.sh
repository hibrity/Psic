#!/usr/bin/env bash
# account.sh — cria uma conta (ou mostra a existente) e imprime endereço e saldo.
# Uso: ./scripts/account.sh <nome>
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

NAME="${1:?uso: account.sh <nome>}"

# idempotente: se a chave já existe, apenas mostra
if texec keys show "$NAME" -a --keyring-backend "$KEYRING" >/dev/null 2>&1; then
  ADDR="$(texec keys show "$NAME" -a --keyring-backend "$KEYRING" | tr -d '\r')"
  log "conta '$NAME' já existe"
else
  ADDR="$(texec keys add "$NAME" --keyring-backend "$KEYRING" --output json | python3 -c "
import json,sys
print(json.load(sys.stdin)['address'])
")"
  log "conta '$NAME' criada"
fi

BAL="$(get_balance_utrf "$ADDR")"
echo "Nome:     $NAME"
echo "Endereço: $ADDR"
echo "Saldo:    $(utrf_to_trf "$BAL") TRF ($BAL utrf)"
