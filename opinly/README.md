# Opinly

Plataforma open-source de surveys e feedback de usuários, similar ao Typeform, focada em simplicidade e privacy. TypeScript ponta a ponta.

## Funcionalidades

- **Builder visual drag-and-drop** — reordene perguntas arrastando, paleta de tipos, edição inline
- **Tipos de pergunta**: texto, escolha única, múltipla escolha, rating (escala 5/10), NPS (0–10)
- **Links compartilháveis** — todo survey publicado tem `/s/<publicId>` público
- **Dashboard em tempo real** — SSE (fallback polling 5s): views, respostas, taxa de conclusão, distribuições, histogramas, NPS score, timeline
- **Analytics** — response rate, completion rate, distribuição por opção, média de rating, promotores/passivos/detratores
- **Embed** — iframe pronto para copiar + widget JavaScript (botão flutuante com modal)
- **Privacy-first** — sem cookies de terceiros, sem tracking; UA coletado é opcional e genérico

## Stack

| Camada | Tecnologia |
|---|---|
| Frontend | React 18 + TypeScript + TailwindCSS + Vite |
| Backend | Node.js + Express + TypeORM |
| Shared | Tipos, validação de respostas e motor de analytics (`packages/shared`) |
| Banco | PostgreSQL (prod) / SQLite (dev e testes) |
| Deploy | docker compose (postgres + API + nginx servindo o web) |

## Rodando localmente

### Com Docker (recomendado)

```bash
cp .env.example .env       # ajuste POSTGRES_PASSWORD e FB_ADMIN_TOKEN
docker compose up --build
```

- Web: http://localhost:3000 (nginx, com proxy de `/api`)
- API: http://localhost:4001

### Sem Docker (dev)

Requisitos: Node 20+, npm 10+. Sem Postgres instalado, o backend roda com SQLite:

```bash
npm install
FB_DB_TYPE=sqlite FB_SQLITE_PATH=dev.db npm run dev -w @opinly/server   # API em :4001
npm run dev -w @opinly/web                                              # Web em :5173 (proxy /api → :4001)
```

### Testes

```bash
npm test              # roda todos os workspaces (shared 12, server e2e 8, web 2)
npm run typecheck -w @opinly/server
npm run build -w @opinly/web
```

## Arquitetura

```
packages/shared   tipos Survey/Question/Answer/Stats, validateAnswers(), computeStats()
apps/server       Express + TypeORM: CRUD de surveys, rotas públicas, stats, SSE
apps/web          React: Dashboard, Builder (drag-and-drop), Results, Renderer /s/:id, Embed
```

- **Idempotência/validação**: `validateAnswers` roda no cliente (UX) e no servidor (fonte da verdade).
- **Analytics puro**: `computeStats` é função pura testada — mesmo código no backend e reutilizável no frontend.
- **Tempo real**: ao receber resposta, o servidor emite evento no barramento interno; dashboards conectados via `/api/surveys/:id/events` (SSE) refazem o fetch de stats.
- **Fila offline**: o renderer enfileira respostas com `clientResponseId` (dedup) e reenvia quando a conexão volta.

## Embed no seu site

**iframe:**
```html
<iframe src="https://SEU_HOST/s/PUBLIC_ID?embed=1"
        style="width:100%;height:600px;border:0;border-radius:12px"></iframe>
```

**Widget (botão flutuante):**
```html
<script src="https://SEU_HOST/embed.js"
        data-web="https://SEU_HOST"
        data-survey="PUBLIC_ID" defer></script>
```

## Modelo de negócio (open-core)

| Tier | Preço | O quê |
|---|---|---|
| Self-hosted | Grátis | Todas as features core desta versão, licença open-source |
| Cloud | $20–50/mês | Instância gerenciada, backups, updates sem manutenção |
| Enterprise | $100–500/mês | SSO/SAML, custom branding completo, API avançada, SLA, suporte dedicado |

O core permanece 100% funcional self-hosted; os tiers pagos agregam conveniência (cloud) e compliance/integrações (enterprise).

## Roadmap

- v0.2 — multiusuário com convites, lógica condicional entre perguntas, uploads
- v0.3 — webhooks, integrações (Slack/Discord), API keys por projeto
- v0.4 — SSO/SAML e branding custom (tier Enterprise)

## Target market

Startups que precisam de feedback de usuários, produtos SaaS (NPS recorrente, onboarding) e websites que querem interação com visitantes via widget.

Licença: MIT (core).
