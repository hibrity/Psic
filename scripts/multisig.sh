#!/usr/bin/env bash
# multisig.sh — tesouraria multi-sig da Transfea.
#
# A tesouraria concentra 90% do supply: em mainnet ela DEVE ser uma conta
# multi-sig (nenhuma pessoa sozinha move o fundo). Fluxo:
#
#   1. multisig.sh create  <nome> <thr> <key1> <key2> ...   cria a conta multi-sig
#   2. ./scripts/send.sh <funder> <nome> <quantia>          abastece a multi-sig
#   3. multisig.sh propose <nome> <para> <quantia>          gera a tx não assinada
#   4. multisig.sh sign    <arquivo> <assinador>            cada assinador assina (N x)
#   5. multisig.sh broadcast <arquivo-assinado>             publica quando atingir o thr
#
# Em mainnet, cada assinador deve estar em máquina própria (keyring os/file).
set -euo pipefail
cd "$(dirname "$(dirname "${BASH_SOURCE[0]}")")"
source scripts/lib.sh

STAGING="$NET_HOME/multisig"
mkdir -p "$STAGING"

CMD="${1:?uso: multisig.sh <create|propose|sign|broadcast|show> …}"
shift

case "$CMD" in
  create)
    NAME="${1:?uso: multisig.sh create <nome> <thr> <key1> <key2> …}"
    THR="${2:?falta o threshold}"
    shift 2
    [[ $# -ge 1 ]] || { echo "informe ao menos 1 chave (ex.: multisig.sh create tesouraria-ms 2 val0 tesouraria)"; exit 1; }
    MS_KEYS="$*"
    MS_KEYS="${MS_KEYS// /,}"
    texec keys add "$NAME" --multisig "$MS_KEYS" --multisig-threshold "$THR" \
      --keyring-backend "$KEYRING" --output json > "$STAGING/$NAME.json"
    ADDR="$(python3 -c "import json; print(json.load(open('$STAGING/$NAME.json'))['address'])")"
    log "multi-sig '$NAME' criada (threshold $THR de $#): $ADDR"
    log "importante: guarde o $STAGING/$NAME.json — é a definição da conta (pubkeys + threshold)"
    ;;

  show)
    NAME="${1:?uso: multisig.sh show <nome>}"
    ADDR="$(texec keys show "$NAME" -a --keyring-backend "$KEYRING")"
    echo "Endereço: $ADDR"
    echo "Saldo:    $(utrf_to_trf "$(get_balance_utrf "$ADDR")") TRF"
    ;;

  propose)
    NAME="${1:?uso: multisig.sh propose <nome-multi> <para> <quantia_TRF>}"
    TO="${2:?falta o destinatário}"
    AMOUNT="${3:?falta a quantia}"
    [[ "$TO" != *1* ]] && TO="$(texec keys show "$TO" -a --keyring-backend "$KEYRING" | tr -d '\r')"
    FROM="$(texec keys show "$NAME" -a --keyring-backend "$KEYRING")"
    OUT="$STAGING/tx-$(date +%s).json"
    texec tx bank send "$FROM" "$TO" "$(trf_to_utrf "$AMOUNT")${DENOM}" \
      $GAS_FLAGS --keyring-backend "$KEYRING" --generate-only > "$OUT"
    log "tx não assinada em $OUT — cada assinador roda: multisig.sh sign $OUT <chave>"
    ;;

  sign)
    FILE="${1:?uso: multisig.sh sign <arquivo-tx> <assinador>}"
    SIGNER="${2:?falta o assinador}"
    [[ -f "$FILE" ]] || { echo "arquivo não encontrado: $FILE"; exit 1; }
    MS_ADDR="$(python3 -c "import json,sys; print(json.load(open('$FILE'))['body']['messages'][0]['from_address'])")"
    MS_NAME="$(texec keys list --keyring-backend "$KEYRING" --output json | python3 -c "
import json, sys
addr = '$MS_ADDR'
for k in json.load(sys.stdin):
    if k['address'] == addr:
        print(k['name']); break
else:
    sys.exit('nenhuma conta multi-sig local com endereço ' + addr)
")"
    SIG="${FILE%.json}-sig-$SIGNER.json"
    texec tx sign "$FILE" --from "$SIGNER" --multisig "$MS_NAME" \
      --chain-id "$CHAIN_ID" --keyring-backend "$KEYRING" --output-document "$SIG" >/dev/null
    log "assinatura de '$SIGNER' em $SIG — próxima: multisig.sh sign $FILE <outra-chave>"
    ;;

  broadcast)
    FILE="${1:?uso: multisig.sh broadcast <arquivo-tx> <sig1.json> <sig2.json> …}"
    [[ -f "$FILE" ]] || { echo "arquivo não encontrado: $FILE"; exit 1; }
    shift
    [[ $# -ge 1 ]] || { echo "informe os arquivos de assinatura (gerados por 'multisig.sh sign')"; exit 1; }
    MS_ADDR="$(python3 -c "import json,sys; print(json.load(open('$FILE'))['body']['messages'][0]['from_address'])")"
    MS_NAME="$(texec keys list --keyring-backend "$KEYRING" --output json | python3 -c "
import json, sys
addr = '$MS_ADDR'
for k in json.load(sys.stdin):
    if k['address'] == addr:
        print(k['name']); break
else:
    sys.exit('nenhuma conta multi-sig local com endereço ' + addr)
")"
    SIGNED="${FILE%.json}-signed.json"
    texec tx multisign "$FILE" "$MS_NAME" "$@" \
      --chain-id "$CHAIN_ID" --keyring-backend "$KEYRING" --output-document "$SIGNED" >/dev/null
    HASH="$(texec tx broadcast "$SIGNED" --output json | python3 -c "import json,sys; print(json.load(sys.stdin).get('txhash',''))")"
    [[ -n "$HASH" ]] || { echo "falha no broadcast — verifique o threshold de assinaturas"; exit 1; }
    wait_tx "$HASH" >/dev/null
    log "tx multi-sig confirmada ✓ (hash $HASH)"
    ;;

  *)
    echo "comando desconhecido: $CMD (use create|show|propose|sign|broadcast)"; exit 1
    ;;
esac
