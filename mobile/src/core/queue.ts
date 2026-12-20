// Fila de pagamentos offline — estados, idempotência, um nonce pendente por vez
// e proteção contra replay de comprovantes.
//
// Estados:
//   PENDING_SIGN → SIGNED → SUBMITTED → CONFIRMED
//        └────────────────────────────→ FAILED / STALE
// Regra anti double-spend local: apenas UM pagamento por endereço pode estar em
// [PENDING_SIGN, SIGNED, SUBMITTED] — cada pagamento usa uma sequência própria;
// a chain é a autoridade final (rejeita sequência repetida/saldo insuficiente).
import { fromB64, toB64 } from "./canonical";

export type PaymentState = "PENDING_SIGN" | "SIGNED" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "STALE";

export interface QueueRecord {
  paymentId: string;
  role: "payer" | "merchant";
  counterparty: string;
  amountUdrt: string;
  state: PaymentState;
  txB64?: string;
  txHash?: string;
  sequence?: string;
  createdAt: number;
  updatedAt: number;
  error?: string;
}

export interface KVStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  keysWithPrefix(prefix: string): Promise<string[]>;
}

export class MemoryKV implements KVStore {
  private m = new Map<string, string>();
  async get(k: string) { return this.m.get(k) ?? null; }
  async set(k: string, v: string) { this.m.set(k, v); }
  async del(k: string) { this.m.delete(k); }
  async keysWithPrefix(p: string) { return [...this.m.keys()].filter((k) => k.startsWith(p)); }
}

const ACTIVE: PaymentState[] = ["PENDING_SIGN", "SIGNED", "SUBMITTED"];
const QUEUE_PREFIX = "pq:";
const PROCESSED_PREFIX = "prc:";
const ACCT_PREFIX = "acct:";

export interface AccountSnapshot {
  accountNumber: string;
  sequence: string;
  fetchedAt: number;
}

export class PaymentQueue {
  constructor(private store: KVStore) {}

  private key(paymentId: string) { return QUEUE_PREFIX + paymentId; }

  async enqueue(rec: Omit<QueueRecord, "createdAt" | "updatedAt">): Promise<QueueRecord> {
    const existing = await this.get(rec.paymentId);
    if (existing) return existing;
    const now = Date.now();
    const full: QueueRecord = { ...rec, createdAt: now, updatedAt: now };
    await this.store.set(this.key(rec.paymentId), JSON.stringify(full));
    return full;
  }

  async get(paymentId: string): Promise<QueueRecord | null> {
    const raw = await this.store.get(this.key(paymentId));
    return raw ? (JSON.parse(raw) as QueueRecord) : null;
  }

  private assertTransition(from: PaymentState, to: PaymentState): void {
    const allowed: Record<PaymentState, PaymentState[]> = {
      PENDING_SIGN: ["SIGNED", "FAILED"],
      SIGNED: ["SUBMITTED", "CONFIRMED", "STALE", "FAILED"],
      SUBMITTED: ["CONFIRMED", "STALE", "FAILED"],
      CONFIRMED: [],
      FAILED: [],
      STALE: ["SIGNED", "FAILED"],
    };
    if (from === to) return;
    if (!allowed[from].includes(to)) {
      throw new Error(`transição de estado inválida: ${from} → ${to}`);
    }
  }

  async update(paymentId: string, patch: Partial<QueueRecord>): Promise<QueueRecord> {
    const rec = await this.get(paymentId);
    if (!rec) throw new Error("pagamento não está na fila: " + paymentId);
    const next: QueueRecord = { ...rec, ...patch, updatedAt: Date.now() };
    this.assertTransition(rec.state, next.state);
    await this.store.set(this.key(paymentId), JSON.stringify(next));
    return next;
  }

  async listByState(states: PaymentState[]): Promise<QueueRecord[]> {
    const keys = await this.store.keysWithPrefix(QUEUE_PREFIX);
    const out: QueueRecord[] = [];
    for (const k of keys) {
      const rec = JSON.parse((await this.store.get(k))!) as QueueRecord;
      if (states.includes(rec.state)) out.push(rec);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Só um pagamento ativo por endereço — garante sequências únicas offline. */
  async canSignNew(address: string): Promise<boolean> {
    const active = await this.listByState(ACTIVE);
    return !active.some((r) => r.role === "payer" && r.counterparty !== "" && this.recordPayer(r) === address);
  }

  private recordPayer(r: QueueRecord): string {
    return (r as QueueRecord & { payer?: string }).payer ?? r.counterparty;
  }

  async nextSequence(address: string): Promise<string> {
    const snap = await this.getAccountSnapshot(address);
    if (!snap) throw new Error("conta " + address + " sem snapshot — sincronize com a rede antes de pagar offline");
    const active = await this.listByState(ACTIVE);
    const usedOffline = active.filter((r) => r.sequence !== undefined).length;
    return (BigInt(snap.sequence) + BigInt(usedOffline)).toString();
  }

  async setAccountSnapshot(address: string, snap: AccountSnapshot): Promise<void> {
    await this.store.set(ACCT_PREFIX + address, JSON.stringify(snap));
  }

  async getAccountSnapshot(address: string): Promise<AccountSnapshot | null> {
    const raw = await this.store.get(ACCT_PREFIX + address);
    return raw ? (JSON.parse(raw) as AccountSnapshot) : null;
  }

  /** Guarda comprovantes já processados — replay do mesmo paymentId é rejeitado. */
  async markProcessed(paymentId: string): Promise<boolean> {
    const key = PROCESSED_PREFIX + paymentId;
    if (await this.store.get(key)) return false;
    await this.store.set(key, toB64(new Uint8Array(1)));
    return true;
  }

  async wasProcessed(paymentId: string): Promise<boolean> {
    return (await this.store.get(PROCESSED_PREFIX + paymentId)) !== null;
  }

  async saveProof(paymentId: string, proofTxB64: string): Promise<void> {
    await this.store.set("proof:" + paymentId, proofTxB64);
  }

  async loadProof(paymentId: string): Promise<string | null> {
    return this.store.get("proof:" + paymentId);
  }

  static decodeTx(txB64: string): Uint8Array {
    return fromB64(txB64);
  }
}

export function assertTransition(from: PaymentState, to: PaymentState): void {
  const allowed: Record<PaymentState, PaymentState[]> = {
    PENDING_SIGN: ["SIGNED", "FAILED"],
    SIGNED: ["SUBMITTED", "CONFIRMED", "STALE", "FAILED"],
    SUBMITTED: ["CONFIRMED", "FAILED", "STALE"],
    CONFIRMED: [],
    FAILED: [],
    STALE: ["SIGNED"],
  };
  if (!allowed[from].includes(to)) throw new Error(`transição inválida: ${from} → ${to}`);
}
