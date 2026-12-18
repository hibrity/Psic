# Tokenomics — Transfea Network

A Transfea (TRF) é a moeda nativa da Transfea Network, blockchain soberana construída com
Cosmos SDK + CometBFT. As regras abaixo são **imutáveis por design**: a chain não possui
nenhum mecanismo de emissão além do gênese.

## Regras fundamentais

| Regra | Valor |
|---|---|
| Nome | Transfea |
| Símbolo | TRF |
| Denominação base | `utrf` |
| Casas decimais | 6 (1 TRF = 1.000.000 utrf) |
| Supply total | **1.000.000.000 TRF** (1.000.000.000.000.000 utrf) |
| Inflação | **NENHUMA** — módulo `x/mint` não existe na chain |
| Taxas de transação | Pagas em TRF (`utrf`) — TRF é o gas token nativo |
| Staking | TRF em stake valida a rede (bonded em `transfeavaloper…`) |
| Recompensa de staking | **Somente taxas de transação** (via `x/distribution`) |
| Governança | On-chain, por stakers (`x/gov`) |

## Alocação 100% no gênese

Todo o supply nasce no bloco 1 e nunca cresce. Não há emissão, mint de inflação,
nem criação de TRF por nenhuma transação — o `x/bank` só movimenta saldo existente.

| Parte | Quantidade | % |
|---|---|---|
| Tesouraria (fundo operacional) | 900.000.000 TRF | 90% |
| Val0 (auto-delegação inicial 10M) | 25.000.000 TRF | 2,5% |
| Val1 (auto-delegação inicial 10M) | 25.000.000 TRF | 2,5% |
| Val2 (auto-delegação inicial 10M) | 25.000.000 TRF | 2,5% |
| Val3 (auto-delegação inicial 10M) | 25.000.000 TRF | 2,5% |
| **Total** | **1.000.000.000 TRF** | **100%** |

A soma dos balances do gênese é **igual, exato por utrf**, ao supply on-chain — verificado
pelo `tests/smoke_test.sh` (critério 2).

## Por que não há inflação

- O módulo `x/mint` foi **removido do wiring da aplicação** (`chain/app/app.go`): não há
  fonte de emissão em bloco, nem parâmetro `inflation` a alterar.
- Proponentes de blocos recebem apenas as **taxas** das transações incluídas (não há
  "block reward" em nova emissão — a distribuição `proposer_reward` e as comissões
  repartem taxas já pagas por usuários).
- Cada transação **queima** a taxa de gas do remetente; a taxa vai aos validadores/delegadores,
  sem criar TRF novo. O supply total só pode diminuir com o tempo (taxas queimadas são
  redistribuídas, não recriadas como emissão).

## Staking e taxas

- Validar a rede exige TRF bondado (`x/staking`, bond denom `utrf`).
- 100% das recompensas vêm de taxas pagas em TRF, distribuídas por `x/distribution`:
  proponente → comissão do operador → resto aos delegadores (proporcional ao stake).
- Penalidades (`x/slashing`): downtime temporário (jail 60s) e slashing por double-sign.
- Governança: propostas exigem depósito inicial de 25 TRF (25.000.000 utrf); votam
  stakers; período de votação de 300s (expedited: 60s) na testnet.

## Garantias verificáveis

O `tests/smoke_test.sh` valida a cada execução:

1. Supply on-chain = exatamente 1.000.000.000.000.000 utrf (1B TRF).
2. Supply on-chain = soma dos balances do gênese.
3. Após transferências e delegações, o supply **permanece idêntico** (nenhuma tx cria TRF).
4. O endpoint de inflação é inexistente — sem módulo `x/mint`, não há o que emitir.
