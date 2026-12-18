#!/usr/bin/env bash
# start.sh — sobe a testnet da Transfea com 4 validadores.
#
#   ./scripts/start.sh            → docker compose (padrão se disponível)
#   TRANSFEA_MODE=local ./scripts/start.sh  → nós direto no host
#   ./scripts/start.sh --force    → recria o gênese com chaves novas
#
# Idempotente: se a rede já está no ar, não faz nada.
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/lib.sh
FORCE_FLAG="${1:-}"

if [[ "$MODE" == "docker" ]]; then
  log "subindo a testnet via docker compose (4 validadores)…"
  if [[ "$FORCE_FLAG" == "--force" ]]; then
    docker compose -f docker/docker-compose.yml down -v 2>/dev/null || true
  fi
  TRANSFEA_INIT_DOCKER=1 docker compose -f docker/docker-compose.yml up -d --build
  log "aguardando node0 abrir o RPC…"
  for _ in $(seq 1 60); do
    if rpc /status >/dev/null 2>&1; then break; fi
    sleep 2
  done
  rpc /status >/dev/null 2>&1 || { echo "node0 não respondeu em 120s"; exit 1; }
  log "testnet no ar ✓ (RPC em $RPC_URL)"
  exit 0
fi

# ---------- modo local ----------
BIN=/tmp/bin/transfead
[[ -x "$BIN" ]] || { echo "compilar antes: (cd chain && go build -o /tmp/bin/transfead ./cmd/transfead)"; exit 1; }

# já está no ar?
if [[ -n "$(get_height 2>/dev/null || true)" ]]; then
  log "a testnet já está no ar (altura $(get_height)) — nada a fazer"
  exit 0
fi

if [[ "$FORCE_FLAG" == "--force" ]]; then
  log "recriando gênese com chaves novas…"
  pkill -f "transfead start" 2>/dev/null || true
  rm -rf "$NET_HOME"
fi

log "inicializando gênese e chaves…"
bash scripts/init_net.sh ${FORCE_FLAG}

log "subindo $NUM_NODES validadores (modo local)…"
mkdir -p "$NET_HOME/logs"
for i in $(seq 0 $((NUM_NODES-1))); do
  pkill -f "transfead start --home $NET_HOME/node$i" 2>/dev/null || true
  nohup "$BIN" start --home "$NET_HOME/node$i" --pruning nothing \
    > "$NET_HOME/logs/node$i.log" 2>&1 &
  echo $! > "$NET_HOME/node$i.pid"
done

log "aguardando consenso…"
for _ in $(seq 1 90); do
  H="$(get_height 2>/dev/null || true)"
  if [[ -n "$H" && "$H" -ge 1 ]]; then
    log "testnet no ar ✓ (altura $H, RPC em $RPC_URL)"
    exit 0
  fi
  sleep 1
done

echo "a rede não produziu blocos em 90s — veja $NET_HOME/logs/node0.log"
exit 1
