import type { ProductJson } from "../pages/products";

const BASE = "/api";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    headers: { "content-type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = (await res.json()) as { message?: string };
      msg = typeof body.message === "string" ? body.message : JSON.stringify(body.message ?? body);
    } catch { /* corpo sem JSON */ }
    throw new Error(`HTTP ${res.status}: ${msg}`);
  }
  return (await res.json()) as T;
}

export interface SyncResult {
  clientSaleId: string;
  status: "CONFIRMED" | "DUPLICATED" | "CONFLICT";
  saleId?: number;
  receiptCode?: string;
  conflictReason?: string;
}

export const api = {
  products: () => req<ProductJson[]>("/products"),
  promotions: () =>
    req<{ id: number; name: string; type: "LEVE_X_PAGUE_Y" | "PERCENT_OFF" | "FLAT_OFF"; config: Record<string, number | string | undefined>; active: boolean; priority: number }[]>("/promotions"),
  createSale: (sale: unknown) => req<unknown>("/sales", { method: "POST", body: JSON.stringify(sale) }),
  syncBatch: (sales: unknown[]) =>
    req<{ results: SyncResult[] }>("/sync/batch", { method: "POST", body: JSON.stringify({ sales }) }),
  resolveConflict: (saleId: number) => req<unknown>(`/sales/${saleId}/resolve-conflict`, { method: "POST" }),
  sales: () => req<unknown[]>("/sales"),
};
