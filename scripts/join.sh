#!/usr/bin/env bash
# join.sh — faz um novo nó entrar numa rede Transfea já em funcionamento
# (mainnet/testnet pública). Baixa o gênese do RPC informado, configura os
# peers e sobe o nó sincronizando a chain.
#
# Uso:
#   TRANSFEA_JOIN_RPC=http://host:26657 \
#   TRANSFEA_JOIN_PEERS=<nodeID>@host:26656[,<nodeID2>@host2:26656] \
#   ./scripts/join.sh <moniker> [--start]
#
# Variáveis:
#   TRANSFEA_JOIN_HOME  home do novo nó (padrão ~/.transfea-node)
#   TRANSFEA_JOIN_RPC_PORT   porta RPC do novo nó (padrão 26657)
#   TRANSFEA_JOIN_P2P_PORT   porta P2P do novo nó (padrão 26656)
#   TRANSFEA_KEYRING    keyring do operador (padrão test — usar "os"/"file" em produção)
#   TRANSFEAD_BIN       binário transfead (padrão: /tmp/bin/transfead ou PATH)
#
# Após sincronizar, para virar validador: docs/MAINNET.md (seção "Virar validador").
set -euo pipefail
cd "$(dirname "$(dirname "${BASH_SOURCE[0]}")")"
source scripts/lib.sh

MONIKER="${1:?uso: TRANSFEA_JOIN_RPC=... TRANSFEA_JOIN_PEERS=... ./scripts/join.sh <moniker> [--start]}"
START_NODE=0
[[ "${2:-}" == "--start" ]] && START_NODE=1

JOIN_RPC="${TRANSFEA_JOIN_RPC:?defina TRANSFEA_JOIN_RPC (RPC de um nó ativo da rede)}"
JOIN_PEERS="${TRANSFEA_JOIN_PEERS:?defina TRANSFEA_JOIN_PEERS (nodeID@host:26656 de nós ativos)}"
NODE_HOME="${TRANSFEA_JOIN_HOME:-$HOME/.transfea-node}"
RPC_PORT="${TRANSFEA_JOIN_RPC_PORT:-26657}"
P2P_PORT="${TRANSFEA_JOIN_P2P_PORT:-26656}"
BIN="${TRANSFEAD_BIN:-}"
[[ -z "$BIN" && -x /tmp/bin/transfead ]] && BIN=/tmp/bin/transfead
BIN="${BIN:-transfead}"

HEIGHT_RPC="$(curl -s --max-time 10 "$JOIN_RPC/status" | grep -o '"latest_block_height":"[0-9]*"' | grep -o '[0-9]*' | tail -1)"
[[ -n "$HEIGHT_RPC" ]] || { echo "RPC $JOIN_RPC não respondeu"; exit 1; }
log "rede acessível em $JOIN_RPC (altura $HEIGHT_RPC)"

if [[ -f "$NODE_HOME/config/genesis.json" ]]; then
  log "nó já inicializado em $NODE_HOME — pulando init (apague a pasta para recomeçar)"
else
  log "inicializando nó '$MONIKER' (chain-id $CHAIN_ID)…"
  "$BIN" init "$MONIKER" --chain-id "$CHAIN_ID" --home "$NODE_HOME" --default-denom "$DENOM" >/dev/null 2>&1

  log "baixando gênese da rede…"
  curl -s --max-time 30 "$JOIN_RPC/genesis" | python3 -c "
import json, sys
d = json.load(sys.stdin)
g = d['result']['genesis']
json.dump(g, open('$NODE_HOME/config/genesis.json', 'w'), indent=2)
print('[join] chain-id do gênese:', g['chain_id'])
" || { echo "falha ao baixar o gênese de $JOIN_RPC/genesis"; exit 1; }

  log "configurando peers e portas…"
  CFG="$NODE_HOME/config/config.toml"
  python3 - "$CFG" "$JOIN_PEERS" "$RPC_PORT" "$P2P_PORT" <<'PY'
import re, sys

path, peers, rpc_port, p2p_port = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
with open(path) as f:
    txt = f.read()

def setv(txt, key, value):
    return re.sub(rf'^{key} = .*$', f'{key} = {value}', txt, flags=re.M)

txt = setv(txt, 'seeds', '""')
txt = setv(txt, 'persistent_peers', f'"{peers}"')
# nós na internet: endereços reais, sem duplicidade permitida
txt = setv(txt, 'addr_book_strict', 'true')
txt = setv(txt, 'allow_duplicate_ip', 'false')
# RPC só em localhost (nunca exponha o RPC do validador sem proxy/TLS)
parts = txt.split('[p2p]')
parts[0] = setv(parts[0], 'laddr', f'"tcp://127.0.0.1:{rpc_port}"')
parts[1] = setv(parts[1], 'laddr', f'"tcp://0.0.0.0:{p2p_port}"')
# PEX ligado para descobrir outros nós além dos persistent_peers
txt = '[p2p]'.join(parts)

with open(path, 'w') as f:
    f.write(txt)
PY

  log "validando gênese…"
  "$BIN" genesis validate-genesis --home "$NODE_HOME"
fi

if [[ "$START_NODE" -eq 1 ]]; then
  if [[ -f "$NODE_HOME/node.pid" ]] && kill -0 "$(cat "$NODE_HOME/node.pid")" 2>/dev/null; then
    log "nó já está rodando (pid $(cat "$NODE_HOME/node.pid"))"
  else
    log "iniciando nó em segundo plano (log: $NODE_HOME/node.log)…"
    nohup "$BIN" start --home "$NODE_HOME" >"$NODE_HOME/node.log" 2>&1 &
    echo $! > "$NODE_HOME/node.pid"
  fi
  log "aguardando sincronização…"
  for _ in $(seq 1 90); do
    H="$(curl -s --max-time 5 "http://127.0.0.1:$RPC_PORT/status" | grep -o '"latest_block_height":"[0-9]*"' | grep -o '[0-9]*$' || true)"
    if [[ -n "${H:-}" && "$H" -gt 0 ]]; then
      SYNCING="$(curl -s --max-time 5 "http://127.0.0.1:$RPC_PORT/status" | python3 -c "
import json, sys
print(json.load(sys.stdin)['result']['sync_info']['catching_up'])
")"
      if [[ "$SYNCING" == "False" ]]; then
        log "nó sincronizado ✓ (altura $H, rede em $HEIGHT_RPC na entrada)"
        exit 0
      fi
    fi
    sleep 2
  done
  echo "nó não sincronizou em 180s — veja $NODE_HOME/node.log" >&2
  exit 1
fi

log "pronto. para subir o nó: $BIN start --home $NODE_HOME"
