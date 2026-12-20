# Droite Pay — pagamentos P2P offline via BLE na rede Droite

MVP funcional de pagamentos peer-to-peer **offline** via Bluetooth Low Energy (BLE), integrado à moeda nativa **Droite (DRT)** da chain Cosmos `droite-1` (denom `udrt`, 6 casas).

Dois aparelhos (ou um celular e um POS) trocam a cobrança e o comprovante assinado por BLE, **sem internet**. Quando qualquer um dos dois volta a ter conexão, a transação assinada vai para a chain via RPC e é confirmada.

> **Aviso importante:** padrão é **testnet / RPC local**. Não mova valor real sem configuração explícita e revisão de segurança. Este MVP não promete gratuidade (há taxa de rede de 500 udrt por tx), ausência de taxas ou conformidade regulatória.

---

## Arquitetura (o que é código de verdade, e onde)

```
mobile/
├── App.tsx                    # App Expo: onboarding, pagar, receber, histórico, sync
├── src/
│   ├── core/
│   │   ├── canonical.ts       # JSON canônico + sha256 + b64/hex
│   │   ├── frames.ts          # Chunking DRTP (magic "DRTP", 15B de header, NACK)
│   │   ├── session.ts         # Sessão ECDH X25519 + HKDF + ChaCha20-Poly1305
│   │   ├── protocol.ts        # PayLink: handshake → mensagens com ACK/timeout
│   │   ├── payments.ts        # PaymentRequest/PaymentProof assinadas e verificadas
│   │   ├── pay-flow.ts        # payerFlow / merchantFlow (orquestração dos papéis)
│   │   ├── queue.ts           # Fila offline: estados, nonce único, replay/dedup
│   │   ├── pos-risk.ts        # Guarda de risco do POS (limites, pagador desconhecido)
│   │   └── qr.ts              # Fallback por QR Code (sem BLE)
│   ├── crypto/keys.ts         # BIP39/BIP32 m/44'/118'/0'/0/0, bech32 "droite", secp256k1
│   ├── rpc/droite.ts          # ÚNICO ponto que fala com a chain (adaptador)
│   ├── transport/
│   │   ├── ble.ts             # BLE central (react-native-ble-plx) — papel pagador
│   │   ├── ble-peripheral.ts  # BLE periférico/GATT server — papel POS (Android)
│   │   └── memory.ts          # Transporte em memória (testes de integração)
├── modules/
│   └── react-native-droite-ble-peripheral/  # módulo nativo próprio (Java, GATT server + advertise)
│   ├── vault/vault.ts         # Chaves em SecureStore/Keystore + biometria
│   ├── store/db.ts            # Histórico local (expo-sqlite)
│   └── config/env.ts          # CONFIG a partir de EXPO_PUBLIC_* (sem segredos)
└── __tests__/                 # 34 testes (unitários, integração e on-chain)
```

**Princípios:**
- A lógica de negócio (`core/`) **nunca importa transporte nem chain** — tudo passa por `BleTransport` e pelo adaptador `DroiteRpc`.
- `pay-flow.ts` **nunca toca chave privada** — o comprovante chega já assinado pelo chamador (UI/vault).
- Nenhuma chave privada vai para log ou banco (ver `vault.ts`).

## Fluxo de pagamento

```
┌────────── PAGADOR (celular) ──────────┐         ┌────── COMERCIANTE (POS) ──────┐
│                                       │         │                               │
│  1. Handshake BLE (hellos em claro)   │ ◄─────► │  1. Handshake BLE             │
│     → sessão X25519+ChaCha20-Poly1305 │         │                               │
│  2. ◄── PAY_REQUEST (assinada, TTL)   │ ◄────── │  2. envia cobrança assinada   │
│     valida: valor, destino, expiração │         │                               │
│  3. usuário confirma (PIN/biometria)  │         │                               │
│     assina tx MsgSend OFFLINE         │         │                               │
│     (SignDoc à mão, seq do snapshot)  │         │                               │
│  4. ── PAY_PROOF (tx + assinatura) ──► │ ──────► │  3. verifica proof + risco    │
│                                       │         │     (limites/replay/saldo)    │
│  5. ◄── RECEIPT_OK ────────────────── │ ◄────── │  4. aceita e guarda na fila   │
│                                       │         │                               │
│  6. fila local: SIGNED                │         │  fila local: CONFIRMADO_POR_PROOF
└──────────────────┬────────────────────┘         └──────────────┬────────────────┘
                   │  quando houver internet (qualquer um dos dois)
                   ▼                                             ▼
          RPC: broadcast(txBytes) ──► chain droite-1 ──► receipt (code 0, altura N)
```

Fallback sem BLE: o comprovante vai por **QR Code** (`src/core/qr.ts`, prefixo `DRTPQ1|...`).

## Segurança

| Camada | Mecanismo |
|---|---|
| Chaves | BIP39 → SecureStore/Keystore; biometria/PIN para usar; nunca em log/DB |
| Transporte | ECDH efêmero X25519 + HKDF (chaves por direção) + ChaCha20-Poly1305 |
| Anti-replay de frame | contador monotônico por sessão (replay → `ReplayError`) |
| Anti-adulteração | AEAD tag + AAD = sessionId (frame de outra sessão não abre) |
| Comprovante | assinatura secp256k1 do pagador cobre paymentId + valor + comerciante + txB64 |
| Idempotência | paymentId marcado como processado no POS (replay → rejeitado) |
| Double-spend | 1 nonce pendente por pagador na fila + a chain rejeita sequência repetida |
| Risco offline (POS) | limites por tx/dia, limite p/ pagador desconhecido, snapshot de saldo (`pos-risk.ts`) |

**Limitação honesta (risco de crédito offline):** o comerciante aceita o pagamento offline confiando que o pagador sincronizará (ou sincronizando ele mesmo o POS). Isso é risco de crédito típico de pagamento offline — mitigado por limites configuráveis (`DEFAULT_RISK` em `pos-risk.ts`) e pela criptografia/assinatura, que impede forjar comprovantes. Não é eliminado.

## Instalação

```bash
cd mobile
npm install
cp .env.example .env   # ajuste EXPO_PUBLIC_RPC_URL se necessário
npx expo start         # escanear QR com o app Expo Go, ou build dev client
```

Requisitos: Node 20+, conta Expo (gratuita para desenvolvimento). BLE real exige build em dispositivo físico (Expo Go não expõe GATT periférico — ver limitações).

## Testes

```bash
npx vitest run          # 33 testes unitários + integração (sem rede, sem hardware)
npx tsc --noEmit        # tipagem

# Teste ON-CHAIN (opcional, contra testnet Droite no ar):
export DROITE_E2E_RPC=http://localhost:26657
export DROITE_E2E_MNEMONIC="<mnemônico de conta financiada>"
export DROITE_E2E_ADDR="<endereço correspondente>"
npx vitest run __tests__/onchain.test.ts
```

O teste on-chain valida o caminho completo: `signOffline` (sem rede) → `broadcast` → receipt na chain → saldo debitado (valor + 500 udrt de taxa) → re-broadcast da mesma tx rejeitado pela chain.

## BLE periférico (POS sem QR)

O papel de POS usa um **módulo nativo próprio** (`modules/react-native-droite-ble-peripheral`, ~250 linhas de Java): GATT server com a char TX (notify) e RX (write) do serviço Droite Pay + BLE advertise. Eventos `WRITE`/`SUBSCRIBED`/`UNSUBSCRIBED` chegam ao JS; `notify()` devolve frames ao pagador.

- **Android**: suportado. Requer **build com dev client** (não funciona no Expo Go, que não inclui módulos nativos customizados):
  ```bash
  npx expo prebuild --platform android   # gera android/ com autolinking do módulo local
  npx expo run:android                    # compila e instala o dev client
  ```
  As permissões `BLUETOOTH_ADVERTISE`/`BLUETOOTH_CONNECT` (Android 12+) já vêm no manifest do módulo.
- **iOS**: sem implementação nativa neste MVP — o adapter `createNativeApi()` lança erro e a UI cai automaticamente para a cobrança por QR. (Os pacotes npm existentes foram avaliados e descartados: `react-native-ble-peripheral` não emite os writes ao JS no Android; `react-native-peripheral` tem o módulo Android vazio.)
- Adapter 100% testado com módulo nativo simulado (`__tests__/peripheral.test.ts`): pagamento completo central↔POS, hello fora de ordem (buffers), queda de conexão, double-advertise.

### Checklist para dispositivos físicos
- [ ] Dois celulares: pagamento completo via BLE com internet depois
- [ ] Loss de conexão no meio (desligar Bluetooth) → ambos os lados falham limpos
- [ ] Reenvio do mesmo comprovante (replay) → rejeitado
- [ ] Payload adulterado (MTU menor que o esperado) → chunking/NACK reassembla ou falha limpa
- [ ] Pagamento com o app fechado/reaberto → fila retomada (idempotência)
- [ ] Offline total → sync automático ao voltar a internet
- [ ] QR fallback entre celular e POS sem BLE

## Integração com a rede Droite (suposições documentadas)

Tudo que depende da chain está **isolado em `src/rpc/droite.ts`** e nos envs `.env.example`:

| Parâmetro | Valor | Fonte |
|---|---|---|
| chain-id | `droite-1` | `chain/app/app.go` (repo da chain) |
| denom / decimais | `udrt` / 6 | `scripts/lib.sh` |
| bech32 prefix | `droite` | `app.SetBech32Prefix` |
| taxa padrão | 200000 gas × 0.0025 udrt = 500 udrt | `scripts/lib.sh` |
| caminho HD | `m/44'/118'/0'/0/0` (Cosmos padrão) | convenção Cosmos SDK |
| mensagem | `/cosmos.bank.v1beta1.MsgSend` | módulo bank nativo |

**Não inventado:** endpoints de RPC externos, contratos ou regras adicionais da DRT. Se a chain mudar qualquer parâmetro, atualize o adaptador e os envs — nada mais muda.

## Limitações conhecidas do MVP

1. **BLE periférico no iOS**: implementado apenas no Android (módulo Java próprio). No iOS o POS usa o fallback QR, com mensagem clara na UI. Adicionar a implementação Core Bluetooth (Swift) é o próximo passo nativo.
2. **Risco de crédito offline**: ver seção Segurança. Limites configuráveis, não eliminação.
3. **Biometria/vault**: implementado contra `expo-secure-store` + `expo-local-authentication`; validação em dispositivo físico pendente no checklist acima.
4. **Testnet only**: nenhum endpoint de mainnet está configurado, de propósito.
