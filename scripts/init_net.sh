#!/usr/bin/env bash
# init_net.sh — inicializa o gênese e as chaves dos 4 validadores da Droite.
# Usado pelo start.sh (modo docker: roda dentro do contêiner de init;
# modo local: roda no host). Idempotente: se o gênese já existe, não refaz.
# Use --force para recomeçar do zero (chaves novas).
set -euo pipefail

CHAIN_ID="${CHAIN_ID:-droite-1}"
DENOM="udrt"
NUM_NODES=4
NET_HOME="${DROITE_NET_HOME:-$HOME/.droite-net}"
BIN="${DROITED_BIN:-droited}"

# modo local usa o binário compilado em /tmp/bin quando disponível
if [[ -x /tmp/bin/droited ]]; then
  BIN=/tmp/bin/droited
fi

FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

if [[ -f "$NET_HOME/node0/config/genesis.json" && "$FORCE" -eq 0 ]]; then
  echo "[init] gênese já existe em $NET_HOME — pulando (use --force para recomeçar)"
  exit 0
fi

if [[ "$FORCE" -eq 1 ]]; then
  rm -rf "$NET_HOME"
fi

mkdir -p "$NET_HOME"
GENESIS="$NET_HOME/node0/config/genesis.json"

echo "[init] 1/6 inicializando $NUM_NODES nós (chain-id $CHAIN_ID)…"
for i in $(seq 0 $((NUM_NODES-1))); do
  rm -rf "$NET_HOME/node$i"
  "$BIN" init "droite-$i" --chain-id "$CHAIN_ID" --home "$NET_HOME/node$i" --default-denom "$DENOM" >/dev/null 2>&1
done

echo "[init] 2/6 criando chaves dos validadores e da tesouraria…"
# tesouraria fica no keyring do node0
"$BIN" keys add tesouraria --keyring-backend test --home "$NET_HOME/node0" >/dev/null 2>&1
TESOURARIA_ADDR="$("$BIN" keys show tesouraria -a --keyring-backend test --home "$NET_HOME/node0")"

# cada validador tem sua chave no próprio home (o gentx usa o keyring do nó)
for i in $(seq 0 $((NUM_NODES-1))); do
  "$BIN" keys add "val$i" --keyring-backend test --home "$NET_HOME/node$i" >/dev/null 2>&1
done

echo "[init] 3/6 alocando o supply do gênese (100% do supply fixo)…"
# Tesouraria: 900.000.000 DRT | Cada validador: 25.000.000 DRT
# Total = 1.000.000.000 DRT = 1.000.000.000.000.000 udrt
for i in $(seq 0 $((NUM_NODES-1))); do
  ADDR="$("$BIN" keys show "val$i" -a --keyring-backend test --home "$NET_HOME/node$i")"
  if [[ $i -eq 0 ]]; then
    # home do nó 0 é o próprio gênese que será propagado
    "$BIN" genesis add-genesis-account "$ADDR" 25000000000000"$DENOM" --home "$NET_HOME/node0"
  else
    # saldo no gênese do próprio nó (o gentx valida contra ele)…
    "$BIN" genesis add-genesis-account "$ADDR" 25000000000000"$DENOM" --home "$NET_HOME/node$i"
    # …e no gênese de node0, que é o que será propagado para a rede
    "$BIN" genesis add-genesis-account "$ADDR" 25000000000000"$DENOM" --home "$NET_HOME/node0"
  fi
done
"$BIN" genesis add-genesis-account "$TESOURARIA_ADDR" 900000000000000"$DENOM" --home "$NET_HOME/node0"

echo "[init] 4/6 gerando e coletando gentxs (auto-delegação dos validadores)…"
STAGING="$NET_HOME/gentx-staging"
rm -rf "$STAGING"; mkdir -p "$STAGING"
for i in $(seq 0 $((NUM_NODES-1))); do
  # o gentx usa a chave de consenso do home do nó + a chave val$i do keyring dele
  "$BIN" genesis gentx "val$i" 10000000000000"$DENOM" --chain-id "$CHAIN_ID" \
    --keyring-backend test --home "$NET_HOME/node$i" --output-document "$STAGING/gentx-$i.json" >/dev/null
done
"$BIN" genesis collect-gentxs --gentx-dir "$STAGING" --home "$NET_HOME/node0"

echo "[init] 4.1/6 conferindo o supply do gênese (supply fixo, sem inflação)…"
python3 - "$GENESIS" <<'PY'
import json, sys

path = sys.argv[1]
with open(path) as f:
    g = json.load(f)

app = g["app_state"]

# Staking: denom de vínculo é udrt
app["staking"]["params"]["bond_denom"] = "udrt"

# Governança: depósito mínimo de 25 DRT e votação de 5 min na testnet
gov = app["gov"]["params"]
gov["min_deposit"] = [{"denom": "udrt", "amount": "25000000"}]
gov["voting_period"] = "300s"
gov["expedited_voting_period"] = "60s"

# Slashing amigável para testnet
sl = app["slashing"]["params"]
sl["signed_blocks_window"] = "100"
sl["min_signed_per_window"] = "0.500000000000000000"
sl["downtime_jail_duration"] = "60s"
sl["slash_fraction_double_sign"] = "0.010000000000000000"
sl["slash_fraction_downtime"] = "0.000100000000000000"

# Banco: metadados da moeda DRT (6 casas)
app["bank"]["denom_metadata"] = [{
    "description": "Moeda nativa da Droite Network",
    "denom_units": [
        {"denom": "udrt", "exponent": 0, "aliases": ["microdroite"]},
        {"denom": "DRT", "exponent": 6, "aliases": []},
    ],
    "base": "udrt",
    "display": "DRT",
    "name": "Droite",
    "symbol": "DRT",
}]

# Supply do banco = soma exata de todos os balances.
# Todo o supply de 1.000.000.000.000.000 udrt nasce aqui; NADA é criado
# depois (x/mint não existe na chain — sem inflação, nunca).
total = {}
for bal in app["bank"]["balances"]:
    for c in bal.get("coins", []):
        total[c["denom"]] = total.get(c["denom"], 0) + int(c["amount"])
app["bank"]["supply"] = [{"denom": d, "amount": str(a)} for d, a in sorted(total.items())]

assert total.get("udrt") == 1_000_000_000_000_000, f"supply do gênese errado: {total}"

with open(path, "w") as f:
    json.dump(g, f, indent=2)
print(f"[init] supply do gênese: {total['udrt']} udrt (1.000.000.000 DRT) ✓")
PY

echo "[init] 5/6 propagando gênese e configurando peers…"
NODE_IDS=()
for i in $(seq 0 $((NUM_NODES-1))); do
  if [[ $i -gt 0 ]]; then
    cp "$GENESIS" "$NET_HOME/node$i/config/genesis.json"
    cp "$NET_HOME/node0/config/app.toml" "$NET_HOME/node$i/config/app.toml"
  fi
  NODE_IDS+=("$("$BIN" tendermint show-node-id --home "$NET_HOME/node$i")")
done

# persistent peers: todos apontam para node0
DOCKER_MODE="${DROITE_INIT_DOCKER:-0}"
for i in $(seq 0 $((NUM_NODES-1))); do
  CFG="$NET_HOME/node$i/config/config.toml"
  if [[ "$DOCKER_MODE" == "1" ]]; then
    PEERS="${NODE_IDS[0]}@node0:26656"
    RPC_LADDR='"tcp://0.0.0.0:26657"'
    P2P_LADDR='"tcp://0.0.0.0:26656"'
  else
    PEERS="${NODE_IDS[0]}@127.0.0.1:26656"
    RPC_LADDR="\"tcp://0.0.0.0:$((26657 + i * 10))\""
    P2P_LADDR="\"tcp://0.0.0.0:$((26656 + i * 10))\""
  fi
  [[ $i -eq 0 ]] && PEERS=""

  python3 - "$CFG" "$PEERS" "$RPC_LADDR" "$P2P_LADDR" <<'PY'
import re, sys

path, peers, rpc_laddr, p2p_laddr = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
with open(path) as f:
    txt = f.read()

def setv(txt, key, value):
    return re.sub(rf'^{key} = .*$', f'{key} = {value}', txt, flags=re.M)

txt = setv(txt, 'timeout_commit', '"1s"')
txt = setv(txt, 'seeds', '""')
txt = setv(txt, 'persistent_peers', f'"{peers}"' if peers else '""')
# testnet local: vários nós na mesma máquina
txt = setv(txt, 'addr_book_strict', 'false')
txt = setv(txt, 'allow_duplicate_ip', 'true')
# RPC laddr (seção [rpc]) e P2P laddr (seção [p2p]) — cuidado com a ordem
parts = txt.split('[p2p]')
parts[0] = setv(parts[0], 'laddr', rpc_laddr)
# carteira web (navegador) fala com a RPC de outra origem → libera CORS
parts[0] = setv(parts[0], 'cors_allowed_origins', '["*"]')
parts[1] = setv(parts[1], 'laddr', p2p_laddr)
txt = '[p2p]'.join(parts)

with open(path, 'w') as f:
    f.write(txt)
PY

  # portas do app.toml (grpc/api) no modo local
  if [[ "$DOCKER_MODE" != "1" && $i -gt 0 ]]; then
    APPTOML="$NET_HOME/node$i/config/app.toml"
    sed -i "s|^address = \"0.0.0.0:9090\"|address = \"0.0.0.0:$((9090+i))\"|" "$APPTOML"
    sed -i "s|^address = \"tcp://0.0.0.0:1317\"|address = \"tcp://0.0.0.0:$((1317+i))\"|" "$APPTOML"
  fi
done

echo "[init] 6/6 validando gênese…"
"$BIN" genesis validate-genesis --home "$NET_HOME/node0"

echo "[init] gênese pronto em $NET_HOME ✓"
