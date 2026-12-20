// Frames do transporte Droite Pay (DRTP): mensagens quebradas em chunks para
// caber no MTU do GATT, com reassembly tolerante a duplicatas e fora de ordem.
//
// Layout do chunk (little-endian nos inteiros):
//   [0..3]  magic "DRTP"
//   [4]     versão (1)
//   [5..8]  msgId (4 bytes, aleatório por mensagem)
//   [9..10] índice do chunk
//   [11..12] total de chunks
//   [13..14] tamanho do payload deste chunk
//   [15..]  payload

export const MAGIC = [0x44, 0x52, 0x54, 0x50]; // "DRTP"
export const FRAME_VERSION = 1;
const HEADER = 15;

export function chunkPayloadSize(mtu: number): number {
  return Math.max(20, Math.min(mtu, 512) - HEADER);
}

export function encodeFrames(msgId: number, data: Uint8Array, chunkSize: number): Uint8Array[] {
  const total = Math.max(1, Math.ceil(data.length / chunkSize));
  const frames: Uint8Array[] = [];
  for (let idx = 0; idx < total; idx++) {
    const payload = data.subarray(idx * chunkSize, Math.min((idx + 1) * chunkSize, data.length));
    const frame = new Uint8Array(HEADER + payload.length);
    frame.set(MAGIC, 0);
    frame[4] = FRAME_VERSION;
    new DataView(frame.buffer).setUint32(5, msgId >>> 0, true);
    new DataView(frame.buffer).setUint16(9, idx, true);
    new DataView(frame.buffer).setUint16(11, total, true);
    new DataView(frame.buffer).setUint16(13, payload.length, true);
    frame.set(payload, HEADER);
    frames.push(frame);
  }
  return frames;
}

export interface ParsedFrame {
  msgId: number;
  idx: number;
  total: number;
  payload: Uint8Array;
}

export function parseFrame(bytes: Uint8Array): ParsedFrame | null {
  if (bytes.length < HEADER) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) return null;
  if (bytes[4] !== FRAME_VERSION) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idx = view.getUint16(9, true);
  const total = view.getUint16(11, true);
  const len = view.getUint16(13, true);
  if (len !== bytes.length - HEADER || idx >= total) return null;
  return { msgId: view.getUint32(5, true), idx, total, payload: bytes.subarray(HEADER) };
}

export class Reassembler {
  private chunks = new Map<number, Uint8Array>();
  private expected: number | null = null;
  private msgId: number | null = null;

  constructor(private onComplete: (data: Uint8Array) => void) {}

  /** Retorna true quando a mensagem ficou completa. */
  add(frame: ParsedFrame): boolean {
    if (this.msgId !== null && frame.msgId !== this.msgId) return false;
    this.msgId = frame.msgId;
    if (this.expected === null) this.expected = frame.total;
    if (frame.total !== this.expected) return false;
    if (this.chunks.has(frame.idx)) return false;
    this.chunks.set(frame.idx, frame.payload);
    if (this.chunks.size === this.expected) {
      const sorted = [...this.chunks.entries()].sort((a, b) => a[0] - b[0]);
      const len = sorted.reduce((n, [, p]) => n + p.length, 0);
      const data = new Uint8Array(len);
      let off = 0;
      for (const [, p] of sorted) {
        data.set(p, off);
        off += p.length;
      }
      this.reset();
      this.onComplete(data);
      return true;
    }
    return false;
  }

  /** Índices que ainda faltam — usado para pedir retransmissão (NACK). */
  missing(): number[] {
    if (this.expected === null) return [];
    const out: number[] = [];
    for (let i = 0; i < this.expected; i++) if (!this.chunks.has(i)) out.push(i);
    return out;
  }

  reset(): void {
    this.chunks.clear();
    this.expected = null;
    this.msgId = null;
  }
}

export class Chunker {
  private nextId = 1;
  constructor(private chunkSize: number) {}

  frames(data: Uint8Array): Uint8Array[] {
    return encodeFrames(this.nextId++ >>> 0, data, this.chunkSize);
  }
}
