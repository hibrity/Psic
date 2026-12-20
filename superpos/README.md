# SuperPOS

PDV (frente de caixa) + autoatendimento (totem) para varejo, em TypeScript de ponta a ponta. Produto comercial incremental: esta é a **Fase 1 — MVP**, funcional e testada. As Fases 2–5 estão na seção [Roadmap](#roadmap) e **não** estão implementadas ainda.

## O que está pronto (Fase 1 — MVP)

- Cadastro de produtos, categorias e preços (estoque incluído) — API REST NestJS + TypeORM.
- Leitura de código de barras/QR:
  - **PDV**: leitor USB/wedge (o leitor "digita" o código + Enter no campo de busca).
  - **Totem**: câmera via `BarcodeDetector` (Chrome/Android), com fallback por toque.
- Carrinho com quantidade, subtotal, descontos e total — **dinheiro em centavos inteiros**, sem float.
- Motor de promoções **puro e compartilhado** (frontend e backend usam o mesmo código): `LEVE_X_PAGUE_Y`, `PERCENT_OFF`, `FLAT_OFF`.
- Checkout com adaptadores de pagamento: interface `PaymentAdapter` + adaptador **simulado** (sandbox). Nenhuma cobrança real. Recusa determinística para testes: `clientSaleId` terminando em `-decline`.
- Três interfaces: **operador de PDV** (`/#/pdv`), **cliente no totem** (`/#/totem`, touch) e **admin** (`/#/admin`).
- **Offline-first no frontend**: catálogo cacheado em IndexedDB; venda sem rede vai para a fila (outbox) com `clientSaleId` único; sincronização automática (timer de 30 s + evento `online` + pós-checkout).
- **Idempotência e conflitos**: o backend deduplica por `clientSaleId` + hash canônico do payload. Sincronização responde por item `CONFIRMED` / `DUPLICATED` / `CONFLICT`; conflitos (ex.: estoque insuficiente ao chegar da fila) ficam numa fila no Admin para aceite manual.
- Docker Compose local (PostgreSQL + backend + frontend nginx).

## Stack

| Camada | Tecnologia |
|---|---|
| Monorepo | npm workspaces |
| Compartilhado | `packages/shared` — tipos, formato BRL, motor de promoções |
| Backend | NestJS 10 + TypeORM 0.3 (PostgreSQL em prod, SQLite em testes) |
| Frontend | React 18 + Vite 5, IndexedDB nativo (sem dependência extra) |
| Testes | Vitest (unit + e2e com supertest) |
| Deploy | Docker / docker-compose |

## Como rodar

### Com Docker (produção local)

```bash
cp .env.example .env           # ajuste POSTGRES_PASSWORD
docker compose -f docker/docker-compose.yml up --build
# PDV/Totem/Admin: http://localhost:8080  ·  API: http://localhost:4000
```

### Sem Docker (desenvolvimento)

Requisitos: Node 22+, npm 10+. Sem PostgreSQL instalado, rode o backend com SQLite:

```bash
npm install

# terminal 1 — backend (SQLite para dev rápido; troque para Postgres em prod)
SUPERPOS_DB_TYPE=sqlite SUPERPOS_SQLITE_PATH=./superpos.db npm start -w apps/backend

# terminal 2 — frontend (proxy /api → backend)
npm run dev -w apps/frontend
```

Abra `http://localhost:5173` — abas **PDV**, **Totem**, **Admin** no topo.

O seed popula automaticamente 10 produtos (EAN `7890000000017` … `7890000000109`), 3 categorias e 2 promoções (leve 3 refrigerantes pague 2; 10% no café) num banco vazio.

### Testes

```bash
npm test -w packages/shared    # motor de promoções (10 testes)
npm test -w apps/frontend      # fila offline / sync (6 testes)
npm test -w apps/backend       # e2e HTTP com SQLite (10 testes)
```

## Fluxo de pagamento (Fase 1)

```
Operador/Totem                    Frontend (offline-first)                 Backend (NestJS)
─────────────                     ────────────────────────                 ────────────────
lê código ──► carrinho ──► checkout
                                   online? ──POST /sales──► valida, aplica promoções,
                                   │                        baixa estoque (atômico),
                                   │                        PaymentAdapter.charge()
                                   │◄────── 201 venda ──────┘
                                   offline?
                                   └─► IndexedDB queue (clientSaleId único)
                                        └─ timer/online ──POST /sync/batch──►
                                             CONFIRMED/DUPLICATED → sai da fila
                                             CONFLICT → fila de conflitos no Admin
                                                        └─ aceite manual (POST /sales/:id/resolve-conflict)
```

## API (Fase 1)

Base: `http://localhost:4000` (ou `/api` via frontend).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/products?search=` | Lista produtos (busca por SKU/nome) |
| POST | `/products` | Cria produto `{ sku, name, priceCents, stock?, categoryId? }` |
| PATCH | `/products/:id` | Atualiza produto |
| GET | `/categories` | Lista categorias |
| POST | `/categories` | Cria categoria `{ name }` |
| GET | `/promotions` | Lista promoções |
| POST | `/promotions` | Cria promoção `{ name, type, config, priority? }` |
| POST | `/sales` | Venda ao vivo `{ clientSaleId, origin: "PDV"\|"TOTEM", items: [{ productId, qty }], paymentMethod? }` — idempotente; 409 em duplicidade/estoque/recusa |
| GET | `/sales?limit=` · `/sales/:id` | Consulta de vendas (auditoria) |
| POST | `/sales/:id/resolve-conflict` | Aceite manual de conflito |
| POST | `/sync/batch` | Ingestão da fila offline — responde `{ results: [{ clientSaleId, status, ... }] }` por item |

Exemplo de promoção `leve X pague Y`:

```json
{ "name": "Leve 3 Refrigerantes, pague 2", "type": "LEVE_X_PAGUE_Y",
  "config": { "x": 3, "y": 2, "sku": "7890000000024" }, "priority": 10 }
```

## Critérios de aceite — Fase 1

1. `npm test` passa nos 3 workspaces (26 testes no total: 10 shared, 10 e2e backend, 6 frontend).
2. Fluxo completo via API: criar produto → venda → promoção aplicada → estoque baixado (e2e cobre).
3. Mesma venda reenviada (mesmo `clientSaleId` + payload) **não** duplica (retorna `DUPLICATED`).
4. Mesmo `clientSaleId` com payload divergente vira `CONFLICT`, visível e resolvível no Admin.
5. Venda offline (sem rede) fica na fila IndexedDB e sincroniza ao voltar a rede, sem perda.
6. `docker compose -f docker/docker-compose.yml up` sobe banco + API + UI.

## Arquitetura

```
superpos/
├── packages/shared/          # tipos, formatBRL, motor de promoções (puro, sem I/O)
├── apps/backend/             # NestJS + TypeORM
│   └── src/
│       ├── products/         # produtos + categorias
│       ├── promotions/       # CRUD de promoções
│       ├── payments/         # PaymentAdapter + adaptador simulado + registry
│       ├── sales/            # checkout idempotente, hash canônico, conflitos
│       ├── sync/             # POST /sync/batch (fila offline)
│       ├── seed/             # dados de demonstração (idempotente)
│       └── config/db.ts      # postgres | sqlite por env
├── apps/frontend/            # React + Vite
│   └── src/
│       ├── pages/            # Pdv, Totem, Admin (+ hook useStore)
│       └── lib/              # db.ts (IndexedDB), sync.ts (outbox), api.ts
├── docker/                   # compose + Dockerfiles
└── .env.example
```

Decisões relevantes:

- **Fonte da verdade no backend**: o frontend calcula totais só para preview; o servidor recalcula com as mesmas regras do `packages/shared`.
- **Baixa de estoque atômica**: `UPDATE ... WHERE stock >= qty` — duas vendas simultâneas não vendem o mesmo item.
- **Sem chaves/segredos no código**: tudo por variáveis de ambiente (`.env.example` sem valores reais).

## Roadmap

- **Fase 2 — Gestão e vendas por loja/totens**: lojas, totens, usuários e papéis (admin/gerente/operador/cliente), planos com limites, bloqueio por limite, dashboard e auditoria completa.
- **Fase 3 — Scan & Go (PWA)**: cliente escaneia pelo celular, carrinho em tempo real, identificação manual, pagamento sandbox, recibo digital, vínculo com loja/totem.
- **Fase 4 — IoT/antifurto**: adaptadores de sensores, simulador (isolado do hardware real), validação carrinho × sensores, alertas e histórico.
- **Fase 5 — Visão computacional (P&D)**: reconhecimento de produtos com score de confiança e confirmação humana, métricas, LGPD; sem armazenar imagens brutas por padrão.

## Avisos

- Pagamentos são **simulados/sandbox**. Nenhuma cobrança real, nenhuma promessa de gratuidade ou de conformidade regulatória.
- O MVP usa `synchronize: true` do TypeORM (schema auto-criado). Migrations versionadas entram na Fase 2, junto com o controle de acesso.
