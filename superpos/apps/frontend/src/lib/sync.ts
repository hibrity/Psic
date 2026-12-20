import {
  addConflict,
  allConflicts,
  allQueued,
  removeFromQueue,
  updateQueued,
  type ConflictedSale,
  type QueuedSale,
} from "./db";
import type { SyncResult } from "./api";

export interface SyncDeps {
  /** Envia um lote de vendas para o backend (injetável para testes). */
  send(sales: QueuedSale[]): Promise<SyncResult[]>;
  online(): boolean;
}

export interface FlushReport {
  confirmed: number;
  duplicated: number;
  conflicts: number;
  remaining: number;
  error?: string;
}

/**
 * Motor de sincronização do outbox.
 * - Lote único por flush (batch) — o servidor responde por item.
 * - CONFIRMED/DUPLICATED saem da fila (idempotência: DUPLICATED é sucesso).
 * - CONFLICT vai para a fila de conflitos do admin, com payload preservado.
 * - Falha de rede: itens permanecem na fila com attempts++ (retry no próximo flush).
 */
export async function flushQueue(deps: SyncDeps): Promise<FlushReport> {
  const report: FlushReport = { confirmed: 0, duplicated: 0, conflicts: 0, remaining: 0 };
  const queued = await allQueued();
  if (queued.length === 0) return report;
  if (!deps.online()) {
    return { ...report, remaining: queued.length, error: "offline" };
  }

  let results: SyncResult[];
  try {
    results = await deps.send(queued);
  } catch (e) {
    for (const sale of queued) await updateQueued({ ...sale, attempts: sale.attempts + 1 });
    return { ...report, remaining: queued.length, error: String((e as Error).message ?? e) };
  }

  const byId = new Map(results.map((r) => [r.clientSaleId, r]));
  for (const sale of queued) {
    const r = byId.get(sale.clientSaleId);
    if (!r) {
      await updateQueued({ ...sale, attempts: sale.attempts + 1 });
      continue;
    }
    if (r.status === "CONFIRMED" || r.status === "DUPLICATED") {
      await removeFromQueue(sale.clientSaleId);
      if (r.status === "CONFIRMED") report.confirmed++;
      else report.duplicated++;
    } else {
      const conflict: ConflictedSale = {
        saleId: r.saleId ?? 0,
        clientSaleId: sale.clientSaleId,
        reason: r.conflictReason ?? "divergência não especificada",
        payload: sale,
        at: Date.now(),
      };
      await addConflict(conflict);
      await removeFromQueue(sale.clientSaleId);
      report.conflicts++;
    }
  }
  report.remaining = (await allQueued()).length;
  return report;
}

/** Quantos conflitos aguardam resolução no admin. */
export async function pendingConflicts(): Promise<ConflictedSale[]> {
  return allConflicts();
}
