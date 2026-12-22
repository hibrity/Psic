# SuperPOS

PDV (frente de caixa) + autoatendimento (totem) para varejo, em TypeScript de ponta a ponta. Produto comercial incremental com **as 5 fases implementadas**:

| Fase | Escopo | Status |
|---|---|---|
| 1 | MVP: PDV + totem, promoções, offline-first, pagamentos sandbox | ✅ implementada e testada |
| 2 | Gestão: lojas, totens, usuários/papéis, planos com limites, dashboard, auditoria | ✅ implementada e testada |
| 3 | Scan & Go: PWA mobile com câmera, carrinho em tempo real, recibo digital | ✅ implementada e testada |
| 4 | IoT/antifurto: adaptadores, simulador isolado, validação carrinho × sensores, modo manual seguro | ✅ implementada e testada |
| 5 | Visão computacional: módulo P&D isolado, score de confiança + confirmação humana, métricas, LGPD | ✅ implementada (mock; provedor real é plugável) |

## Fase 2 — Gestão e vendas por loja/totens

- **Login e papéis**: `POST /auth/login` emite token HMAC stateless; guard por papel (`ADMIN`, `MANAGER`, `OPERATOR`, `CUSTOMER`). Senhas com scrypt+salt; listas de usuários nunca expõem hash.
- **Lojas, totens e planos**: `POST /stores`, `POST /totems`, `POST /plans`. Cada loja pertence a um plano com limites (`maxStores`, `maxTotemsPerStore`, `maxUsers`) — **recurso é bloqueado com 403 quando o limite é atingido**.
- **Dashboard**: `GET /dashboard` — vendas confirmadas, faturamento, descontos, conflitos, vendas por origem (PDV/Totem/Scan) e totens ativos (heartbeat de 5 min).
- **Auditoria**: login, criação de loja/totem/usuário/plano, venda confirmada, conflito resolvido e eventos IoT ficam em `audit_logs` (`GET /dashboard/audit`).
- Usuários demo (seed): `admin@superpos.local / admin123` (ADMIN) e `operador@superpos.local / operador123` (OPERATOR). Troque em produção e defina `SUPERPOS_AUTH_SECRET`.

## Fase 3 — Scan & Go (PWA)

- Rota `/#/scan` (instalável: manifest + service worker; shell em cache, API nunca).
- Cliente escaneia pela câmera do celular (`BarcodeDetector`) com **identificação manual** como fallback.
- Carrinho e total em tempo real; checkout sandbox; **recibo digital** na tela.
- Pedido vinculado à **loja** (`storeId`) — origem `SCAN` no dashboard.

## Fase 4 — IoT / antifurto

- **Camada de adaptadores** (`src/iot`): `SensorAdapter` normaliza payloads de sensores (compra/gate/heartbeat); novos hardwares entram implementando a interface, sem tocar no fluxo.
- **Simulador** de dispositivos para desenvolvimento — só funciona com `SUPERPOS_IOT_SIMULATOR=true` e **não tem caminho algum para hardware real**.
- **Validação carrinho × sensores**: `POST /iot/sessions` registra o esperado, sensores mandam `ITEM_SCANNED`/`ITEM_REMOVED`, e `POST /iot/sessions/:id/validate` aponta **FALTANDO/EXTRA** por SKU.
- **Modo manual seguro**: sem heartbeat recente (5 min) a sessão vira `MANUAL` — nada é bloqueado por falha de sensor.
- Ingestão autenticada por chave de dispositivo (`SUPERPOS_IOT_DEVICE_KEY`); histórico completo de eventos e alertas de `GATE_ALARM` na auditoria.

## Fase 5 — Visão computacional (pipeline completo, custo zero)

**O pipeline de treinamento é 100% funcional e de graça** — as fotos são tiradas pelo próprio lojista, o treino roda no Colab (GPU grátis) e a inferência roda no backend Node.

1. **Coleta pelo app** (Admin → "Fotos para treinar a visão"): o operador liga a câmera, escolhe o produto e tira fotos. Cada foto vai para o backend em `photos/train/<sku>/*.jpg` — **já no formato de dataset do Ultralytics**, sem conversão. Contagem por produto e indicador "pronto para treinar" (mínimo configurável, padrão 100).
2. **Treino** (`docs/treino-visao/TREINAMENTO.ipynb`, Google Colab grátis): compacte a pasta `photos/`, envie ao notebook, treine um `yolov8n-cls` e exporte o `modelo.onnx`.
3. **Plug no backend**: defina `SUPERPOS_VISION_MODEL=/caminho/modelo.onnx` (+ `SUPERPOS_VISION_ENABLED=true`). O provedor **ONNX real** (`onnxruntime-node`, dependência já incluída) assume automaticamente — JPEG → 224×224 bilinear → normalização ImageNet → softmax. Sem modelo configurado, o **mock** é usado (desenvolvimento).
4. **Confirmação humana obrigatória**: o candidato só vira item com aceite explícito (`POST /vision/attempts/:id/confirm`).
5. **Métricas** de acertos/erros/taxa de aceite (`GET /vision/metrics`).

- **LGPD**: no *reconhecimento*, a imagem é processada em memória e descartada — só SKU candidata, confiança e aceite humano persistem. As **fotos de treinamento** são do catálogo do lojista (sem pessoas) e ficam em disco sob controle dele.
- Custo de software/licença: **zero** (`onnxruntime` MIT). YOLO da Ultralytics é AGPL — para produto fechado, treine com alternativa Apache 2.0 (ex.: YOLOX) e exporte ONNX igual; a interface é a mesma.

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
| POST | `/auth/login` | Login — emite token HMAC (Fase 2) |
| GET/POST | `/plans` · `/stores` · `/totems` · `/users` | Gestão (Fase 2) — escritas exigem papel |
| GET | `/dashboard` · `/dashboard/audit` | Resumo operacional e auditoria (Fase 2, papéis admin/gerente) |
| PATCH | `/totems/:id/heartbeat` | Presença do totem (dashboard "ativos") |
| POST/GET | `/iot/events` · `/iot/sessions` · `/iot/sessions/:id/validate` | IoT/antifurto (Fase 4) |
| POST | `/iot/simulate` | Simulador — só com `SUPERPOS_IOT_SIMULATOR=true` |
| POST | `/vision/recognize` · `/vision/attempts/:id/confirm` | Visão P&D (Fase 5) — só com flag ativa |
| GET | `/vision/metrics` | Métricas de acerto/erro (Fase 5) |
| POST | `/vision/photos` · GET `/vision/photos/status` | Coleta de fotos para treino (dataset Ultralytics em disco) |

Exemplo de promoção `leve X pague Y`:

```json
{ "name": "Leve 3 Refrigerantes, pague 2", "type": "LEVE_X_PAGUE_Y",
  "config": { "x": 3, "y": 2, "sku": "7890000000024" }, "priority": 10 }
```

## Critérios de aceite — Fase 1

1. `npm test` passa nos 3 workspaces (45 testes no total: 10 shared, 29 e2e backend, 6 frontend).
2. Fluxo completo via API: criar produto → venda → promoção aplicada → estoque baixado (e2e cobre).
3. Mesma venda reenviada (mesmo `clientSaleId` + payload) **não** duplica (retorna `DUPLICATED`).
4. Mesmo `clientSaleId` com payload divergente vira `CONFLICT`, visível e resolvível no Admin.
5. Venda offline (sem rede) fica na fila IndexedDB e sincroniza ao voltar a rede, sem perda.
6. `docker compose -f docker/docker-compose.yml up` sobe banco + API + UI.

### Critérios de aceite — Fase 2
1. Login válido emite token; inválido = 403; rota protegida sem token = 401.
2. Operador não consegue criar usuário (403); admin consegue.
3. Criar totem/loja/usuário além do limite do plano retorna 403 com mensagem do limite.
4. Dashboard exige admin/gerente e retorna totens ativos e vendas por origem.
5. Auditoria registra login, criações e vendas.

### Critérios de aceite — Fase 3
1. Rota `/#/scan` funciona em mobile: câmera quando há `BarcodeDetector`, entrada manual sempre.
2. Checkout cria venda `origin=SCAN` com `storeId` e mostra recibo digital.
3. PWA instalável (manifest + service worker); API nunca cacheada.

### Critérios de aceite — Fase 4
1. Evento sem chave de dispositivo = 403.
2. Sessão com sensores batendo com o carrinho → `VALIDATED`; faltando/extra → `DIVERGENT` com detalhe por SKU.
3. Sem heartbeat recente → sessão em `MANUAL` (modo manual seguro).
4. Simulador sem env explícita = 403; com env, gera evento de teste apenas.

### Critérios de aceite — Fase 5
1. Sem `SUPERPOS_VISION_ENABLED=true`, todo o módulo responde 403.
2. Com flag ativa: reconhecimento retorna candidata + confiança; confirmação humana registra aceite; métricas calculam taxa.
3. No reconhecimento, nenhuma imagem bruta é persistida (documentado no código e aqui).
4. **Pipeline de treino funcional**: foto enviada pelo app aparece em `photos/train/<sku>/` (formato Ultralytics); status conta fotos por produto; delete remove arquivo e registro; upload exige papel e valida JPEG/PNG; modelo ausente dá 503 com instrução clara.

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

## Pendências conhecidas

- O reconhecimento visual real depende do lojista coletar as fotos e treinar o modelo (pipeline pronto: coleta pelo app → `TREINAMENTO.ipynb` → `SUPERPOS_VISION_MODEL`). Até lá, o mock responde.
- Adaptadores de IoT para hardware específico (cada fornecedor implementa `SensorAdapter`).
- Migrations versionadas do TypeORM (hoje `synchronize: true`) e refresh token/2FA na autenticação.
- Testes em dispositivos físicos (leitor USB, câmera de totem, sensores reais).

## Avisos

- Pagamentos são **simulados/sandbox**. Nenhuma cobrança real, nenhuma promessa de gratuidade ou de conformidade regulatória.
- O MVP usa `synchronize: true` do TypeORM (schema auto-criado). Migrations versionadas entram na Fase 2, junto com o controle de acesso.
