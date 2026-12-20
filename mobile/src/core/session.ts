// Sessão criptografada do protocolo Droite Pay (DRTP/1).
//
// Handshake: cada lado gera par ECDH efêmero (X25519) + nonce de 16 bytes e
// troca em texto claro (só contém chaves públicas e IDs — nada sensível).
// Chaves de sessão: HKDF-SHA256(ikm = segredo ECDH ‖ nonces ordenados,
// salt = deviceIds, info = "droite-pay-v1" + direção) — chaves separadas por
// direção evitam reflexão (um frame do pagador não decifra como comerciante).
// Cifra: ChaCha20-Poly1305, nonce de 12 bytes = contador de 4 bytes ‖ prefixo
// de 8 bytes por direção; contador monotônico → replay de frame é rejeitado.
// AAD = sessionId → frames não servem em outra sessão.
import { x25519 } from "@noble/curves/ed25519";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { chacha20poly1305 } from "@noble/ciphers/chacha";
import { toB64, fromB64, canonicalBytes, toHex } from "./canonical";


export type Role = "payer" | "merchant";

export interface HelloMsg {
  proto: "DRTP/1";
  role: Role;
  deviceId: string;
  eph: string;
  nonce: string;
}

export class TamperError extends Error {}
export class ReplayError extends Error {}

const INFO_BASE = "droite-pay-v1";

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function newHello(deviceId: string, role: Role): { hello: HelloMsg; secret: SessionSecret } {
  const ephPriv = x25519.utils.randomPrivateKey();
  const ephPub = x25519.getPublicKey(ephPriv);
  const nonce = randomBytes(16);
  const hello: HelloMsg = { proto: "DRTP/1", role, deviceId, eph: toB64(ephPub), nonce: toB64(nonce) };
  return { hello, secret: { priv: ephPriv, pub: ephPub, hello } };
}

export interface SessionSecret {
  priv: Uint8Array;
  pub: Uint8Array;
  hello: HelloMsg;
}

export class SecureSession {
  private keys: { send: Uint8Array; recv: Uint8Array } | null = null;
  private sendPrefix = new Uint8Array(8);
  private sendSeq = 0;
  private recvSeen = new Set<number>();
  readonly sessionId: string;

  private constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  static establish(mine: SessionSecret, peerHello: HelloMsg): SecureSession {
    if (peerHello.proto !== "DRTP/1") throw new TamperError("proto desconhecido: " + peerHello.proto);
    if (peerHello.role === mine.hello.role) throw new TamperError("papeis iguais — DRTP exige payer/merchant");
    const shared = x25519.getSharedSecret(mine.priv, fromB64(peerHello.eph));
    const [a, b] = [mine.hello.nonce, peerHello.nonce].sort();
    const ikm = new Uint8Array(shared.length + a.length + b.length);
    ikm.set(shared, 0);
    ikm.set(fromB64(a), shared.length);
    ikm.set(fromB64(b), shared.length + a.length);
    const salt = canonicalBytes([mine.hello.deviceId, peerHello.deviceId].sort());
    const keySelf = hkdf(sha256, ikm, salt, new TextEncoder().encode(INFO_BASE + "|" + mine.hello.role), 32);
    const keyPeer = hkdf(sha256, ikm, salt, new TextEncoder().encode(INFO_BASE + "|" + peerHello.role), 32);
    const [ha, hb] = [mine.hello, peerHello].sort((x, y) => (x.deviceId < y.deviceId ? -1 : 1));
    const s = new SecureSession(toHex(sha256(canonicalBytes([ha, hb]))));
    s.keys = { send: keySelf, recv: keyPeer };
    s.sendPrefix.set(randomBytes(8));
    return s;
  }

  private cipherFor(key: Uint8Array, seq: number, prefix: Uint8Array) {
    const nonce = new Uint8Array(12);
    nonce.set(prefix, 0);
    new DataView(nonce.buffer).setUint32(8, seq >>> 0, true);
    return chacha20poly1305(key, nonce, new TextEncoder().encode(this.sessionId));
  }

  encrypt(type: string, payload: unknown): Uint8Array {
    if (!this.keys) throw new Error("sessão não estabelecida");
    const seq = this.sendSeq++;
    const prefix = this.sendPrefix;
    const plain = canonicalBytes({ type, payload, seq });
    const ct = this.cipherFor(this.keys.send, seq, prefix).encrypt(plain);
    const out = new Uint8Array(12 + ct.length);
    out.set(prefix, 0);
    new DataView(out.buffer).setUint32(8, seq >>> 0, true);
    out.set(ct, 12);
    return out;
  }

  decrypt(bytes: Uint8Array): { type: string; payload: unknown; seq: number } {
    if (!this.keys) throw new Error("sessão não estabelecida");
    if (bytes.length < 13) throw new TamperError("frame curto");
    const prefix = bytes.subarray(0, 8);
    const seq = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
    if (this.recvSeen.has(seq)) throw new ReplayError("frame repetido: seq=" + seq);
    this.recvSeen.add(seq);
    const ct = bytes.subarray(12);
    let plain: Uint8Array | undefined;
    try {
      plain = this.cipherFor(this.keys.recv, seq, prefix).decrypt(ct);
    } catch {
      throw new TamperError("tag AEAD inválida — payload adulterado");
    }
    if (!plain) throw new TamperError("tag AEAD inválida — payload adulterado");
    const msg = JSON.parse(new TextDecoder().decode(plain)) as { type: string; payload: unknown; seq: number };
    if (msg.seq !== seq) throw new TamperError("seq divergente no payload");
    return msg;
  }
}
