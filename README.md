# Transfea Network

Blockchain soberana construída com **Cosmos SDK v0.50 + CometBFT**, com moeda própria
**Transfea (TRF)**: supply total fixo de **1.000.000.000 TRF**, alocado 100% no gênese,
**sem inflação** (módulo `x/mint` removido) e staking recompensado **somente por taxas**.

> As regras completas da moeda estão em [docs/TOKENOMICS.md](docs/TOKENOMICS.md).

## Pré-requisitos

- **Go 1.23+** (para compilar `transfead`/`transfea-cli`)
- **Docker + docker compose** (para a testnet orquestrada) — ou, alternativa sem Docker,
  apenas Go + bash para rodar os nós direto no host
- **bash**, **python3**, **jq** (parsers dos scripts)
- `curl` (ou qualquer cliente HTTP para o RPC)

## Do clone ao envio de TRF (passo a passo)

### 1. Compilar os binários

```bash
cd chain
go build -o /usr/local/bin/transfead ./cmd/transfead
go build -o /usr/local/bin/transfea-cli ./cmd/transfea-cli
```

> Alternativa sem instalar: os scripts em modo `local` usam automaticamente
> `/tmp/bin/transfead` se existir — `go build -o /tmp/bin/transfead ./cmd/transfead`.

### 2. Subir a testnet com 4 validadores

```bash
./scripts/start.sh              # via docker compose (padrão)
# ou, sem Docker:
TRANSFEA_MODE=local ./scripts/start.sh
```

O `start.sh` inicializa gênese, chaves e coleta os gentxs dos 4 validadores (chaves novas a cada
execução limpa), sobe os nós e espera o consenso. É idempotente: se a rede já está no ar,
não faz nada. Use `--force` para recomeçar do zero.

### 3. Acompanhar a rede

```bash
./scripts/status.sh
```

Mostra altura de blocos, os 4 validadores ativos (com poder de consenso) e o supply total
(exatamente 1.000.000.000.000.000 utrf = 1B TRF, para sempre).

### 4. Criar contas

```bash
./scripts/account.sh alice
./scripts/account.sh bob
```

Cria (ou mostra, se já existe — idempotente) a conta e imprime endereço `transfea1…` e saldo.
As contas novas nascem com saldo 0; o smoke test financia as de teste a partir da tesouraria
(900M TRF), ex.: `./scripts/send.sh tesouraria alice 10000`.

### 5. Enviar TRF

```bash
./scripts/send.sh alice bob 1000
```

Transfere 1.000 TRF (1.000.000.000 utrf) e imprime `{hash, fee_utrf, altura}`.
Taxa determinística: 500 utrf (0,0005 TRF) por transação.

### 6. Delegar em um validador (staking)

```bash
./scripts/stake.sh alice val0 500
```

Delega 500 TRF ao validador `val0` (aceita `val0..val3` ou endereço `transfeavaloper…`).
O TRF em stake passa a validar a rede; recompensas vêm das taxas, distribuídas por `x/distribution`.

### 7. Teste de fumaça ponta a ponta

```bash
./tests/smoke_test.sh
```

Valida todos os critérios de aceite em uma execução (idempotente): blocos avançando,
supply exato e igual ao gênese, transferência com débito + taxa conferidos, delegação
confirmada, supply inalterado após todas as txs e ausência de emissão.

## Módulos da chain

Somente o necessário: `auth`, `bank`, `staking`, `distribution`, `slashing`, `gov`
(mais `params`, `genutil` e `consensus` como infraestrutura de gênese e consenso).
**Sem** `x/mint` — nenhuma transação, taxa ou bloco cria TRF novo.

## Parâmetros relevantes (testnet `transfea-1`)

| Parâmetro | Valor |
|---|---|
| chain-id | `transfea-1` |
| Denom de staking/taxas | `utrf` (6 decimais) |
| Depósito mínimo de propostas (gov) | 25 TRF |
| Período de votação | 300s (expedited: 60s) |
| Jail por downtime (slashing) | 60s |
| Taxa típica (gas 200000 × 0,0025 utrf) | 500 utrf |

## Modo Docker

`docker/docker-compose.yml` sobe um contêiner de `init` (gera gênese + chaves e coleta os
gentxs em volume compartilhado) seguido de `node0..node3` (4 validadores conectados).
O RPC do node0 fica exposto em `localhost:26657`; os demais nós em portas internas da rede
compose. Para recomeçar: `./scripts/start.sh --force` (derruba volumes e regera tudo).

## Estrutura do repositório

```
transfea/
├── chain/                  # código da chain (Go, Cosmos SDK)
│   ├── app/                # wiring da app (sem x/mint)
│   ├── cmd/                # binários transfead / transfea-cli
│   └── go.mod
├── docker/
│   ├── Dockerfile          # imagem do node (multistage)
│   └── docker-compose.yml  # 4 validadores conectados
├── scripts/                # start / status / account / send / stake
├── tests/
│   └── smoke_test.sh       # teste de fumaça ponta a ponta
├── docs/
│   └── TOKENOMICS.md       # regras da moeda
└── README.md
```

## Aviso

**Ambiente de testnet/local apenas.** Nada aqui é para mainnet: chaves são geradas em
keyring `test`, sem proteção, e nenhuma chave real ou segredo deve ser versionado.
