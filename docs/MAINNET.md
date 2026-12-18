# Lançamento da Mainnet — Transfea Network

Plano para sair da testnet local (4 validadores no mesmo servidor) e operar a
Transfea como rede pública de verdade. As regras da moeda **não mudam**: supply
fixo de 1.000.000.000 TRF, sem inflação, staking remunerado só por taxas
(veja [TOKENOMICS.md](TOKENOMICS.md)).

## Visão geral dos estágios

| Estágio | O que é | O que muda |
|---|---|---|
| 1. Testnet local | 4 validadores seus, numa máquina | nada — já rodando |
| 2. VPS privado | rede 24/7 num servidor, acesso via RPC | operação contínua |
| 3. Mainnet pública | validadores de operadores diferentes, RPC público | gênese final, segurança de chaves, tesouraria multi-sig |

Este documento cobre o **estágio 3**.

## Pré-requisitos

- **Operadores independentes** (mínimo recomendado: 4 validadores de 4 pessoas/organizações
  diferentes) — a rede não pode depender de uma pessoa só.
- Uma **VPS por validador** (2 vCPU, 4 GB RAM, 100 GB SSD é suficiente para começar),
  Ubuntu 22.04+, Docker ou Go 1.23+.
- **Domínio + TLS** para o RPC público (Let's Encrypt/nginx ou Caddy na frente).
- Acordo entre operadores sobre os parâmetros do gênese final (ver checklist adiante).

## Passo 1 — Distribuir a distribuição inicial

O gênese da mainnet define **quem** recebe o supply. Antes de gerar, os operadores combinam:

- Quantos TRF cada validador recebe no gênese (a testnet usa 25M por validador —
  ajustável, desde que a soma total seja exatamente 1.000.000.000.000.000 utrf);
- Quem controla a tesouraria dos 900M restantes → **obrigatoriamente multi-sig**
  (passo 3);
- O `chain-id` definitivo (ex.: `transfea-1`, escolhido uma vez e nunca mais alterado).

## Passo 2 — Coletar gentxs dos validadores

Cada operador, na sua própria VPS, gera seu nó e seu gentx **com chaves novas**:

```bash
git clone <repo> && cd transfea
cd chain && go build -o /usr/local/bin/transfead ./cmd/transfead && cd ..

# inicializa apenas o próprio nó (sem o init_net.sh dos 4 nós locais):
transfead init <moniker> --chain-id transfea-1 --default-denom utrf
transfead keys add valmeu --keyring-backend os          # keyring COM senha
# recebe o gênese provisório do coordenador e adiciona saldo do próprio validador:
transfead genesis add-genesis-account <addr> 25000000000000utrf
# gera o gentx (auto-delegação) e envia ao coordenador:
transfead genesis gentx valmeu 10000000000000utrf --chain-id transfea-1 \
  --keyring-backend os --output-document gentx-valmeu.json
```

O **coordenador** recebe todos os `gentx-*.json` + os endereços dos outros
beneficiários, monta o gênese (`add-genesis-account` de cada um, incluindo o
endereço multi-sig da tesouraria), roda `collect-gentxs` + `validate-genesis`,
confere a soma (python do `init_net.sh` serve de referência) e distribui o
`genesis.json` final para todos.

> Regra inegociável: **a soma dos balances do gênese final = exatamente
> 1.000.000.000.000.000 utrf**, sem nenhum extra.

## Passo 3 — Tesouraria multi-sig

Nenhuma pessoa pode mover os 900M TRF sozinha. Antes de congelar o gênese:

```bash
# no servidor de um dos assinadores (com as pubkeys de todos):
./scripts/multisig.sh create tesouraria-ms 3 <key1> <key2> <key3> <key4>
# → endereço transfea1… que recebe os 900M no gênese
```

Depois, toda movimentação da tesouraria segue o fluxo de 4 passos:

```bash
./scripts/multisig.sh propose tesouraria-ms <destino> 50000000   # gera tx não assinada
./scripts/multisig.sh sign <arquivo> <assinador1>                # assinador 1 (na sua máquina)
./scripts/multisig.sh sign <arquivo> <assinador2>                # assinador 2
./scripts/multisig.sh broadcast <arquivo> <sig1> <sig2> <sig3>   # publica com o threshold
```

Recomendação: threshold **3 de 4** (ou 2 de 3), assinadores em máquinas
diferentes, keyring `os`/`file` com senha forte.

## Passo 4 — Subir a rede

O primeiro validador sobe e o RPC dele fica temporariamente acessível aos
outros operadores; os demais entram com:

```bash
TRANSFEA_JOIN_RPC=https://rpc.transfea.exemplo:443 \
TRANSFEA_JOIN_PEERS=<nodeID>@<host1>:26656,<nodeID2>@<host2>:26656 \
./scripts/join.sh <moniker> --start
```

O `join.sh` baixa o gênese, configura `persistent_peers`, valida e sincroniza.
Peers abrem o P2P (26656) entre si; o **RPC (26657) fica em localhost** — só o
nó(s) gateway(s) o expõe publicamente atrás de TLS.

## Passo 5 — Virar validador

Após sincronizado, cada operador publica sua candidatura (usa o saldo próprio
do gênese para o stake):

```bash
PUBKEY="$(transfead tendermint show-validator --home ~/.transfea-node)"
transfead tx staking create-validator \
  --amount 10000000000000utrf \
  --pubkey "$PUBKEY" \
  --moniker "<moniker>" \
  --commission-rate 0.05 --commission-max-rate 0.20 --commission-max-change-rate 0.01 \
  --min-self-delegation 1 \
  --from valmeu --chain-id transfea-1 \
  --keyring-backend os --gas 200000 --gas-prices 0.0025utrf -y
```

A rede produz blocos quando ≥ 2/3 do poder de votação está online.

## Passo 6 — Operação contínua (checklist por validador)

- [ ] `transfead` como serviço systemd (`Restart=always`) ou contêiner com restart
- [ ] Monitorar `tendermint show-validator` contra slash: faltas de assinatura
      (jail de 60s na testnet — revise `downtime_jail_duration` para mainnet, ex. 10min)
- [ ] Backup seguro do keyring (nunca em repositório, nunca em texto plano)
- [ ] RPC público só no gateway, atrás de TLS, com rate-limit
- [ ] Portas: **26656 aberto** ao mundo (P2P), 26657/1317/9090 fechados (exceto gateway)
- [ ] Firewall: `ufw allow 26656/tcp; ufw default deny incoming` (mais SSH)
- [ ] Participar da governança (`tx gov vote`) — stakers são o poder on-chain

## Parâmetros a revisar para mainnet

Os valores da testnet são amigáveis; antes do gênese final, o coordenador ajusta
no gênese (mesmo python do `init_net.sh`):

| Parâmetro | Testnet | Sugestão mainnet |
|---|---|---|
| `gov.voting_period` | 300s | 72h (259200s) |
| `gov.expedited_voting_period` | 60s | 24h (86400s) |
| `gov.min_deposit` | 25 TRF | 2.500 TRF |
| `slashing.downtime_jail_duration` | 60s | 600s |
| `slashing.signed_blocks_window` | 100 | 10.000 |

## Aviso

Este plano coloca a rede em produção com infraestrutura e pessoas reais. Antes
de anunciar endereços ou valores públicos, rode um ensaio completo: gênese
provisório → gentxs de todos → coleta → multi-sig → subida → `create-validator`
→ transferência multi-sig de ponta a ponta em ambiente idêntico ao de produção.
