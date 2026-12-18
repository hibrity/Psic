#!/usr/bin/env bash
# smoke_test.sh — teste de fumaça ponta a ponta da Transfea Network.
# Valida TODOS os critérios de aceite. Funciona em modo docker ou local.
# Uso: bash tests/smoke_test.sh [--force]
set -uo pipefail
cd "$(dirname "$0")/.."

source scripts/lib.sh

PASS=0; FAIL=0
ok()   { echo "  ✓ $1"; PASS=$((PASS+1)); }
fail() { echo "  ✗ $1"; FAIL=$((FAIL+1)); }
check() { if [[ "$1" == "0" ]]; then ok "$2"; else fail "$2"; fi; }

echo "════════════════════════════════════════════════════════"
echo " Transfea Network — Teste de fumaça (modo: $MODE)"
echo "════════════════════════════════════════════════════════"

# ---------- sobe a rede se necessário ----------
H0="$(get_height 2>/dev/null || true)"
if [[ -z "$H0" ]]; then
  log "rede não está no ar — subindo…"
  bash scripts/start.sh || { echo "falha ao subir a rede"; exit 1; }
fi

# ---------- 1. rede no ar com blocos contínuos e 4 validadores ----------
echo "▶ Critério 1: 4 validadores produzindo blocos continuamente"
H1="$(get_height)"
sleep 8
H2="$(get_height)"
[[ -n "$H1" && "$H2" -gt "$H1" ]] && check 0 "blocos avançando ($H1 → $H2)" || check 1 "blocos avançando ($H1 → $H2)"

NVALS="$(texec query staking validators --output json 2>/dev/null | python3 -c "
import json,sys
d=json.load(sys.stdin)
print(len([v for v in d.get('validators',[]) if v.get('status')=='BOND_STATUS_BONDED']))
")"
[[ "$NVALS" == "4" ]] && check 0 "4 validadores com poder de consenso (ativos: $NVALS)" || check 1 "4 validadores com poder de consenso (ativos: $NVALS)"

# ---------- 2. supply fixo e igual à soma dos balances do gênese ----------
echo "▶ Critério 2: supply total = 1.000.000.000 TRF e igual à soma do gênese"
SUPPLY_UTRF="$(texec query bank total --output json 2>/dev/null | python3 -c "
import json,sys
d=json.load(sys.stdin)
print([c['amount'] for c in d.get('supply',[]) if c['denom']=='utrf'][0])
")"
[[ "$SUPPLY_UTRF" == "$TOTAL_SUPPLY_UTRF" ]] && check 0 "supply on-chain = 1.000.000.000 TRF ($SUPPLY_UTRF utrf)" || check 1 "supply on-chain esperado $TOTAL_SUPPLY_UTRF, obtido $SUPPLY_UTRF"

if [[ "$MODE" == "docker" ]]; then
  GENESIS_JSON="$(docker compose -f docker/docker-compose.yml exec -T node0 cat /transfea/node0/config/genesis.json)"
else
  GENESIS_JSON="$(cat "$NET_HOME/node0/config/genesis.json")"
fi
GEN_SUM="$(echo "$GENESIS_JSON" | python3 -c "
import json,sys
g=json.load(sys.stdin)
total=0
for b in g['app_state']['bank']['balances']:
    for c in b.get('coins',[]):
        if c['denom']=='utrf':
            total+=int(c['amount'])
print(total)
")"
[[ "$GEN_SUM" == "$TOTAL_SUPPLY_UTRF" ]] && check 0 "soma dos balances do gênese = supply ($GEN_SUM utrf)" || check 1 "soma do gênese ($GEN_SUM) != supply ($TOTAL_SUPPLY_UTRF)"
[[ "$GEN_SUM" == "$SUPPLY_UTRF" ]] && check 0 "gênese confere com o supply on-chain" || check 1 "gênese ($GEN_SUM) != supply on-chain ($SUPPLY_UTRF)"

# ---------- 3. duas contas novas, transferência de 1.000 TRF, saldo confere ----------
echo "▶ Critério 3: 2 contas novas + transferência de 1.000 TRF (débito + taxa)"
bash scripts/account.sh teste_a >/dev/null
bash scripts/account.sh teste_b >/dev/null
A_ADDR="$(texec keys show teste_a -a --keyring-backend "$KEYRING" | tr -d '\r')"
B_ADDR="$(texec keys show teste_b -a --keyring-backend "$KEYRING" | tr -d '\r')"

# frena as duas com 10.000 TRF a partir da tesouraria (o teste é a única fonte)
FUND_A_UTRF=10000000000   # 10.000 TRF
FUND_B_UTRF=10000000000
bash scripts/send.sh tesouraria "$A_ADDR" "10000" >/dev/null || check 1 "financiar conta A"
bash scripts/send.sh tesouraria "$B_ADDR" "10000" >/dev/null || check 1 "financiar conta B"

A0="$(get_balance_utrf "$A_ADDR")"
B0="$(get_balance_utrf "$B_ADDR")"

SENT_JSON="$(bash scripts/send.sh teste_a teste_b 1000 | tail -1)"
SENT_RC=$?
check "$SENT_RC" "transferência de 1.000 TRF confirmada"

AMOUNT_SENT="$(echo "$SENT_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin)['amount_utrf'])" 2>/dev/null || echo 0)"
FEE_SENT="$(echo "$SENT_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin)['fee_utrf'])" 2>/dev/null || echo 0)"

A1="$(get_balance_utrf "$A_ADDR")"
B1="$(get_balance_utrf "$B_ADDR")"
EXPECT_A=$((A0 - AMOUNT_SENT - FEE_SENT))
[[ "$A1" == "$EXPECT_A" ]] && check 0 "saldo A: $A0 - $AMOUNT_SENT (envio) - $FEE_SENT (taxa) = $A1" || check 1 "saldo A esperado $EXPECT_A, obtido $A1"
EXPECT_B=$((B0 + AMOUNT_SENT))
[[ "$B1" == "$EXPECT_B" ]] && check 0 "saldo B: $B0 + $AMOUNT_SENT = $B1" || check 1 "saldo B esperado $EXPECT_B, obtido $B1"

# idempotência de account.sh
A_ADDR2="$(bash scripts/account.sh teste_a | grep '^Endereço:' | awk '{print $2}')"
[[ "$A_ADDR2" == "$A_ADDR" ]] && check 0 "account.sh idempotente (mesmo endereço ao rodar de novo)" || check 1 "account.sh não idempotente"

# ---------- 4. delegação em validador ----------
echo "▶ Critério 4: delegação de TRF em um validador"
DELEG_JSON="$(bash scripts/stake.sh teste_a val0 500 | tail -1)"
DELEG_RC=$?
check "$DELEG_RC" "delegação de 500 TRF em val0 confirmada"
DELEG_VAL="$(echo "$DELEG_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin)['validator'])" 2>/dev/null || echo '')"
HAS_DELEG="$(texec query staking delegation "$A_ADDR" "$DELEG_VAL" --output json 2>/dev/null | python3 -c "
import json,sys
d=json.load(sys.stdin)
dr=d.get('delegation_response',{}) or d
bal=dr.get('delegation',{}).get('shares','0')
print(1 if float(bal)>=499 else 0)
" 2>/dev/null || echo 0)"
[[ "$HAS_DELEG" == "1" ]] && check 0 "delegação registrada on-chain (shares ≥ 499)" || check 1 "delegação não encontrada on-chain"

# ---------- 5. nenhuma tx cria TRF fora do supply do gênese ----------
echo "▶ Critério 5: sem emissão — supply inalterado após todas as transações"
SUPPLY_AFTER="$(texec query bank total --output json 2>/dev/null | python3 -c "
import json,sys
d=json.load(sys.stdin)
print([c['amount'] for c in d.get('supply',[]) if c['denom']=='utrf'][0])
")"
[[ "$SUPPLY_AFTER" == "$TOTAL_SUPPLY_UTRF" ]] && check 0 "supply permanece exatamente 1.000.000.000.000.000 utrf" || check 1 "supply mudou! ($SUPPLY_AFTER)"

# o módulo de mint nem existe na chain
if texec query mint params --output json >/dev/null 2>&1; then
  check 1 "x/mint NÃO deveria existir na chain"
else
  check 0 "x/mint ausente: nenhuma inflação possível"
fi

# sumário de saldos conferindo a conservação do supply
echo "  Saldos finais:"
for pair in "tesouraria:" "val0:" "val1:" "val2:" "val3:" "teste_a:$A_ADDR" "teste_b:$B_ADDR"; do
  name="${pair%%:*}"; addr="${pair#*:}"
  [[ -z "$addr" ]] && addr="$(texec keys show "$name" -a --keyring-backend "$KEYRING" 2>/dev/null | tr -d '\r')"
  BAL="$(get_balance_utrf "$addr")"
  echo "    $name: $(utrf_to_trf "$BAL") TRF"
done

echo "════════════════════════════════════════════════════════"
echo " Resultado: $PASS passaram, $FAIL falharam"
if [[ "$FAIL" -eq 0 ]]; then
  echo " SMOKE TEST: TODOS OS CRITÉRIOS OK ✓"
else
  echo " SMOKE TEST: FALHOU ✗"
fi
echo "════════════════════════════════════════════════════════"
exit "$FAIL"
