// Fallback por QR Code — mesmo protocolo do BLE, em texto.
// Cada QR carrega um frame DRTP (chunk). Se o b64 do frame estourar a
// capacidade do QR, o frame é quebrado em várias partes "DRTPQ1|i|total|b64"
// que o leitor junta. O resultado é a mesma mensagem que viria pelo GATT —
// BLE e QR são transportes intercambiáveis do mesmo protocolo.
import { parseFrame, Reassembler } from "./frames";

export const QR_PREFIX = "DRTPQ1";

function b64Encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c] ?? c));
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Converte frames DRTP em strings prontas para gerar QR (uma ou mais por frame). */
export function qrSplitFrames(frames: Uint8Array[], capacity = 900): string[] {
  const out: string[] = [];
  for (const frame of frames) {
    const encoded = b64Encode(frame);
    const parts = Math.ceil(encoded.length / capacity) || 1;
    for (let i = 0; i < parts; i++) {
      out.push(`${QR_PREFIX}|${i + 1}|${parts}|` + encoded.slice(i * capacity, (i + 1) * capacity));
    }
  }
  return out;
}

/** Junta QRs escaneados e devolve a mensagem completa (bytes para session.decrypt). */
export class QrCollector {
  private parts = new Map<number, string>();
  private total: number | null = null;
  private reassembler = new Reassembler((data) => {
    this.complete = data;
  });
  private complete: Uint8Array | null = null;

  add(text: string): { done: boolean; data: Uint8Array | null; missingParts: number } {
    const seg = text.split("|");
    if (seg.length !== 4 || seg[0] !== QR_PREFIX) return { done: false, data: null, missingParts: -1 };
    const part = parseInt(seg[1], 10);
    const t = parseInt(seg[2], 10);
    if (this.total === null) this.total = t;
    if (t !== this.total) return { done: false, data: null, missingParts: this.total - this.parts.size };
    this.parts.set(part, seg[3]);
    const joined = [...this.parts.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s).join("");
    const frame = b64Decode(joined);
    const parsed = parseFrame(frame);
    if (!parsed) return { done: false, data: null, missingParts: this.total - this.parts.size };
    this.reassembler.add(parsed);
    const done = this.complete !== null;
    return { done, data: this.complete, missingParts: 0 };
  }

  reset(): void {
    this.parts.clear();
    this.total = null;
    this.reassembler.reset();
    this.complete = null;
  }
}
