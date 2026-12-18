#!/usr/bin/env bash
# lib.sh — funções compartilhadas dos scripts da Transfea.
# Modos de execução:
#   TRANSFEA_MODE=docker  → comanda os nós via `docker compose exec`
#   TRANSFEA_MODE=local   → roda transfead direto no host (testnet em ~/.transfea-net)
set -euo pipefail

CHAIN_ID="${CHAIN_ID:-transfea-1}"
DENOM="utrf"
DECIMALS=1000000                      # 1 TRF = 1.000.000 utrf
TOTAL_SUPPLY_UTRF=1000000000000000    # 1.000.000.000 TRF em utrf
NUM_NODES=4
GAS_FLAGS="--gas 200000 --gas-prices 0.0025${DENOM}"   # taxa determinística: 500 utrf (0,0005 TRF)
KEYRING="${TRANSFEA_KEYRING:-test}"

# Resolve a raiz do repositório (pai de scripts/)
TRANSFEA_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Detecta o modo: docker (default se docker compose disponível) ou local.
detect_mode() {
  if [[ -n "${TRANSFEA_MODE:-}" ]]; then
    echo "$TRANSFEA_MODE"
    return
  fi
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 \
     && docker compose -f "$TRANSFEA_ROOT/docker/docker-compose.yml" ps 2>/dev/null | grep -q node0; then
    echo "docker"
  else
    echo "local"
  fi
}

MODE="$(detect_mode)"
export TRANSFEA_MODE="$MODE"

# Diretório da rede (modo local)
NET_HOME="${TRANSFEA_NET_HOME:-$HOME/.transfea-net}"

# RPC do node0 no host
RPC_URL="${TRANSFEA_RPC_URL:-http://localhost:26657}"

# Executa transfead no contexto do node0 (aceita passagem de home alternativa via 2º uso de --home dentro dos args)
texec() {
  if [[ "$MODE" == "docker" ]]; then
    docker compose -f "$TRANSFEA_ROOT/docker/docker-compose.yml" exec -T node0 transfead "$@"
  else
    /tmp/bin/transfead "$@" --home "$NET_HOME/node0"
  fi
}

# Executa transfead num nó específico (1..4 → node0..node3)
texec_node() {
  local idx="$1"; shift
  if [[ "$MODE" == "docker" ]]; then
    docker compose -f "$TRANSFEA_ROOT/docker/docker-compose.yml" exec -T "node$idx" transfead "$@"
  else
    /tmp/bin/transfead "$@" --home "$NET_HOME/node$idx"
  fi
}

# Transação: executa no node0 com keyring test e taxas determinísticas.
texec_tx() {
  if [[ "$MODE" == "docker" ]]; then
    docker compose -f "$TRANSFEA_ROOT/docker/docker-compose.yml" exec -T node0 transfead "$@"
  else
    /tmp/bin/transfead "$@" --home "$NET_HOME/node0"
  fi
}

# Consulta o RPC diretamente (altura, status)
rpc() {
  curl -s --max-time 10 "$RPC_URL$1"
}

# Altura atual da rede
get_height() {
  rpc /status | grep -o '"latest_block_height":"[0-9]*"' | grep -o '[0-9]*'
}

# Saldo em utrf de um endereço
get_balance_utrf() {
  local addr="$1"
  texec query bank balances "$addr" --output json 2>/dev/null \
    | python3 -c "
import json,sys
d=json.load(sys.stdin)
for c in d.get('balances',[]):
    if c['denom']=='$DENOM':
        print(c['amount']); break
else:
    print(0)
"
}

# Converte TRF (float ou inteiro) para utrf
trf_to_utrf() {
  python3 -c "from decimal import Decimal; print(int(Decimal('$1') * $DECIMALS))"
}

# Converte utrf para TRF com 6 casas
utrf_to_trf() {
  python3 -c "print(f'{$1 / $DECIMALS:.6f}')"
}

# Aguarda até que a transação (hash) seja confirmada; retorna o JSON dela.
wait_tx() {
  local hash="$1" tries="${2:-40}"
  for _ in $(seq 1 "$tries"); do
    local out
    out="$(texec query tx "$hash" --output json 2>/dev/null || true)"
    if [[ -n "$out" ]] && echo "$out" | grep -q '"code":0'; then
      echo "$out"
      return 0
    fi
    if [[ -n "$out" ]] && echo "$out" | python3 -c "
import json,sys
try:
    d=json.load(sys.stdin)
    sys.exit(0 if d.get('code',0)==0 else 1)
except Exception:
    sys.exit(1)
" ; then
      echo "$out"
      return 0
    fi
    sleep 1
  done
  echo "transação $hash não confirmou em ${tries}s" >&2
  return 1
}

log() { echo "[transfea] $*"; }
