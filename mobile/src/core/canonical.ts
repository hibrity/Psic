// Serialização canônica: JSON com chaves ordenadas e sem espaços.
// Toda mensagem assinada ou com hash passa por aqui — sem isso, duas partes
// podem computar bytes diferentes para "o mesmo" objeto e a assinatura não bate.
import { sha256 } from "@noble/hashes/sha256";

export function canonicalJson(value: unknown): string {
  const enc = (v: unknown): string => {
    if (v === null || typeof v === "number" || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "string") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(enc).join(",") + "]";
    if (v instanceof Uint8Array) throw new Error("use b64 no payload canônico, não Uint8Array");
    if (typeof v === "object") {
      if (Object.getPrototypeOf(v) !== Object.prototype) throw new Error("objeto não-plain no canônico");
      const keys = Object.keys(v as Record<string, unknown>).sort();
      return "{" + keys.map((k) => JSON.stringify(k) + ":" + enc((v as Record<string, unknown>)[k])).join(",") + "}";
    }
    throw new Error("tipo não suportado no canônico: " + typeof v);
  };
  return enc(value);
}

export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalJson(value));
}

export function canonicalHash(value: unknown): Uint8Array {
  return sha256(canonicalBytes(value));
}

export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}
