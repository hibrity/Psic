// globalThis.crypto disponível em Expo/RN Hermes e no Node >= 19 (vitest).
declare const crypto: { getRandomValues<T extends ArrayBufferView>(array: T): T };
