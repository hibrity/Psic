# API — Formbricks Clone

Base URL: `http://localhost:4001`. Todas as rotas admin exigem o header `Authorization: Bearer <FB_ADMIN_TOKEN>` quando a env está configurada (ou `x-admin-token`). Sem a env, as rotas admin ficam abertas (dev/self-host simples).

## Admin

### `GET /api/health`
`200` → `{ "ok": true }`

### `GET /api/surveys`
Lista todos os surveys (mais recentes primeiro). → `Survey[]`

### `POST /api/surveys`
Cria survey em DRAFT. Body (todos opcionais):

```json
{
  "title": "NPS mensal",
  "description": "string | null",
  "questions": [ { "id": "q1", "type": "text", "headline": "...", "required": true } ],
  "welcomeMessage": "string | null",
  "thankYouMessage": "string",
  "accentColor": "#6366f1"
}
```

Tipos de pergunta: `text`, `singleChoice` (options[]), `multiChoice` (options[]), `rating` (scale 5|10), `nps` (0–10).
`201` → Survey com `publicId` gerado (link: `/s/<publicId>`).

### `GET /api/surveys/:id`
`200` → Survey · `404` se não existir.

### `PUT /api/surveys/:id`
Patch parcial (mesmos campos do POST). `200` → Survey.

### `POST /api/surveys/:id/publish`
Publica. `400` se o survey não tem perguntas.

### `POST /api/surveys/:id/close`
Encerra: para de aceitar respostas e some do link público.

### `DELETE /api/surveys/:id`
`204`. Cascata nas respostas.

### `GET /api/surveys/:id/stats`
`200` → `SurveyStats`:

```json
{
  "views": 12, "responses": 5, "completed": 4,
  "completionRate": 0.8, "responseRate": 0.4167,
  "perQuestion": [
    { "questionId": "q1", "headline": "...", "type": "singleChoice",
      "answered": 4, "skipped": 1, "distribution": [{"option": "Pro", "count": 3}] },
    { "questionId": "q2", "type": "rating", "average": 4.2, "histogram": [{"value": 5, "count": 3}] },
    { "questionId": "q3", "type": "nps", "nps": {"promoters": 3, "passives": 1, "detractors": 0, "score": 60} }
  ],
  "timeline": [{ "date": "2026-12-22", "count": 3 }]
}
```

### `GET /api/surveys/:id/responses`
Respostas brutas (mais recentes primeiro) → `SurveyResponse[]`.

### `GET /api/surveys/:id/events`
SSE. Eventos: `{"type":"connected"}` e `{"type":"response"}` a cada nova resposta. Usado pelo dashboard em tempo real.

## Público (sem auth)

### `GET /api/public/s/:publicId?view=1`
Retorna o survey publicado (com `view=1` incrementa o contador de visualizações). `404` se DRAFT/CLOSED/inexistente.

### `POST /api/public/s/:publicId/responses`

```json
{
  "answers": [{ "questionId": "q1", "value": "texto" }],
  "startedAt": 1766361600000
}
```

- Validação no servidor: required, opções válidas, escalas 1..scale e NPS 0..10, sem duplicar pergunta. `400` com `{ "error": "motivo" }`.
- `completed` é calculado no servidor (todas as perguntas respondidas).
- `201` → SurveyResponse (inclui `durationMs` derivado de `startedAt`).
- `404` se o survey não está publicado.

## Widget

### `GET /embed.js`
Script do botão flutuante. Atributos: `data-web` (origem do app web) e `data-survey` (publicId).

## Erros

JSON `{ "error": "mensagem" }` com códigos HTTP convencionais (400 validação, 401 auth, 404 não encontrado).
