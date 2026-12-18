# Dockerfile da Droite Network
# Compila droited/droite-cli e empacota o nó com as ferramentas de operação.
FROM golang:1.23-bookworm AS builder

WORKDIR /src
COPY chain/go.mod chain/go.sum ./
RUN go mod download

COPY chain/ ./
RUN go build -trimpath -ldflags "-s -w" -o /out/droited ./cmd/droited \
 && go build -trimpath -ldflags "-s -w" -o /out/droite-cli ./cmd/droite-cli

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl jq python3 bash \
 && rm -rf /var/lib/apt/lists/*

COPY --from=builder /out/droited /usr/local/bin/droited
COPY --from=builder /out/droite-cli /usr/local/bin/droite-cli
COPY scripts/ /scripts/
RUN chmod +x /scripts/*.sh

# RPC do CometBFT (exposto só pelo node0 no compose)
EXPOSE 26656 26657

ENV DROITE_NET_HOME=/droite
CMD ["droited", "start"]
