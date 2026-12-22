#!/usr/bin/env bash
# web.sh — serve a carteira web (app estilo banco) da Droite.
# Uso: ./scripts/web.sh [porta]   (padrão 8080) — abra http://localhost:8080
# Em produção, sirva a pasta web/ atrás de HTTPS (nginx/caddy) e aponte
# o RPC da carteira para o endereço público da rede.
set -euo pipefail
cd "$(dirname "$(dirname "${BASH_SOURCE[0]}")")"

PORT="${1:-8080}"
echo "[droite] carteira web em http://localhost:$PORT  (Ctrl+C para parar)"
echo "[droite] dentro do app, confirme o servidor RPC (padrão: http://localhost:26657)"
cd web && exec python3 -m http.server "$PORT" --bind 0.0.0.0
