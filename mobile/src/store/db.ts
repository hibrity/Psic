// Banco local (expo-sqlite) — histórico, fila offline e dedup de comprovantes.
// Implementa o KVStore do core (fila) e guarda o histórico para a tela Extrato.
// NADA de chave privada passa por aqui — apenas dados públicos e comprovantes.
import * as SQLite from "expo-sqlite";
import type { KVStore } from "../core/queue";

let db: SQLite.SQLiteDatabase | null = null;

async function conn(): Promise<SQLite.SQLiteDatabase> {
  if (!db) {
    db = await SQLite.openDatabaseAsync("droite-pay.db");
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS history (
        payment_id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        counterparty TEXT NOT NULL,
        amount_udrt TEXT NOT NULL,
        state TEXT NOT NULL,
        tx_hash TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }
  return db;
}

export class SqliteKV implements KVStore {
  async get(key: string): Promise<string | null> {
    const d = await conn();
    const row = await d.getFirstAsync<{ v: string }>("SELECT v FROM kv WHERE k = ?", key);
    return row?.v ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    const d = await conn();
    await d.runAsync("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, value);
  }
  async del(key: string): Promise<void> {
    const d = await conn();
    await d.runAsync("DELETE FROM kv WHERE k = ?", key);
  }
  async keysWithPrefix(prefix: string): Promise<string[]> {
    const d = await conn();
    const rows = await d.getAllAsync<{ k: string }>("SELECT k FROM kv WHERE k LIKE ?", prefix + "%");
    return rows.map((r) => r.k);
  }
}

export interface HistoryRow {
  paymentId: string;
  role: string;
  counterparty: string;
  amountUdrt: string;
  state: string;
  txHash: string | null;
  updatedAt: number;
}

export async function upsertHistory(row: HistoryRow): Promise<void> {
  const d = await conn();
  await d.runAsync(
    `INSERT INTO history (payment_id, role, counterparty, amount_udrt, state, tx_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(payment_id) DO UPDATE SET state = excluded.state, tx_hash = excluded.tx_hash, updated_at = excluded.updated_at`,
    row.paymentId, row.role, row.counterparty, row.amountUdrt, row.state, row.txHash, row.updatedAt, row.updatedAt
  );
}

export async function listHistory(limit = 100): Promise<HistoryRow[]> {
  const d = await conn();
  return d.getAllAsync<HistoryRow>(
    "SELECT payment_id as paymentId, role, counterparty, amount_udrt as amountUdrt, state, tx_hash as txHash, updated_at as updatedAt FROM history ORDER BY updated_at DESC LIMIT ?",
    limit
  );
}
