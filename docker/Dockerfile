# Dockerfile da Transfea Network
# Compila transfead/transfea-cli e empacota o nó com as ferramentas de operação.
FROM golang:1.23-bookworm AS builder

WORKDIR /src
COPY chain/go.mod chain/go.sum ./
RUN go mod download

COPY chain/ ./
RUN go build -trimpath -ldflags "-s -w" -o /out/transfead ./cmd/transfead \
 && go build -trimpath -ldflags "-s -w" -o /out/transfea-cli ./cmd/transfea-cli

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl jq python3 bash \
 && rm -rf /var/lib/apt/lists/*

COPY --from=builder /out/transfead /usr/local/bin/transfead
COPY --from=builder /out/transfea-cli /usr/local/bin/transfea-cli
COPY scripts/ /scripts/
RUN chmod +x /scripts/*.sh

# RPC do CometBFT (exposto só pelo node0 no compose)
EXPOSE 26656 26657

ENV TRANSFEA_NET_HOME=/transfea
CMD ["transfead", "start"]
