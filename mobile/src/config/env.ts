// Configuração do app — valores de env (EXPO_PUBLIC_*) com fallback para os
// parâmetros padrão da chain Droite. Sem segredos aqui (ver .env.example).
import { DROITE } from "../rpc/droite";

const env = (typeof process !== "undefined" ? process.env : {}) as Record<string, string | undefined>;

export const CONFIG = {
  rpcUrl: env.EXPO_PUBLIC_RPC_URL ?? "http://localhost:26657",
  chainId: env.EXPO_PUBLIC_CHAIN_ID ?? DROITE.chainId,
  denom: env.EXPO_PUBLIC_DENOM ?? DROITE.denom,
  display: env.EXPO_PUBLIC_DISPLAY ?? DROITE.display,
  decimals: Number(env.EXPO_PUBLIC_DECIMALS ?? DROITE.decimals),
  gas: env.EXPO_PUBLIC_GAS ?? DROITE.gas,
  gasPrice: env.EXPO_PUBLIC_GAS_PRICE ?? DROITE.gasPrice,
  ble: {
    serviceUuid: (env.EXPO_PUBLIC_BLE_SERVICE_UUID ?? "7a4c2b1e-5d3f-4e8a-9b6c-1d2e3f4a5b6c").toLowerCase(),
    charRx: (env.EXPO_PUBLIC_BLE_CHAR_RX_UUID ?? "7a4c2b1e-5d3f-4e8a-9b6c-1d2e3f4a5b6d").toLowerCase(),
    charTx: (env.EXPO_PUBLIC_BLE_CHAR_TX_UUID ?? "7a4c2b1e-5d3f-4e8a-9b6c-1d2e3f4a5b6e").toLowerCase(),
    mtuChunk: Number(env.EXPO_PUBLIC_BLE_MTU_CHUNK ?? 160),
  },
  paymentTtlSec: Number(env.EXPO_PUBLIC_PAYMENT_TTL ?? 120),
};

export function fmtDrt(udrt: string): string {
  return (Number(udrt) / CONFIG.decimals).toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 6 }) + " " + CONFIG.display;
}
