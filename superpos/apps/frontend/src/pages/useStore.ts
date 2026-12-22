import { useCallback, useEffect, useRef, useState } from "react";
import { formatBRL, applyPromotions, type CartItem, type CartTotals, type Promotion } from "@superpos/shared";
import { api, type SyncResult } from "../lib/api";
import {
  enqueueSale,
  getCatalog,
  newClientSaleId,
  removeFromQueue,
  setCatalog,
  type ConflictedSale,
  type QueuedSale,
} from "../lib/db";
import { addConflict, allConflicts } from "../lib/db";
import { flushQueue } from "../lib/sync";
import type { ProductJson } from "./products";

export type CartLine = { product: ProductJson; qty: number };

export interface Receipt {
  receiptCode?: string;
  totalCents: number;
  status: "confirmado" | "na-fila" | "conflito";
}

/**
 * Estado compartilhado do PDV e do totem: catálogo (com cache offline),
 * carrinho com totais calculados pelo motor de promoções do shared e
 * checkout que cai na fila IndexedDB quando não há rede.
 */
export function useStore(origin: "PDV" | "TOTEM") {
  const [products, setProducts] = useState<ProductJson[]>([]);
  const [offlineCatalog, setOfflineCatalog] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState<ConflictedSale[]>([]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const syncing = useRef(false);

  const refreshQueues = useCallback(async () => {
    const { allQueued } = await import("../lib/db");
    setPending((await allQueued()).length);
    setConflicts(await allConflicts());
  }, []);

  /** Carrega catálogo: rede primeiro, cache IndexedDB como fallback offline. */
  const loadCatalog = useCallback(async () => {
    try {
      const list = await api.products();
      setProducts(list.filter((p) => p.active));
      setOfflineCatalog(false);
      await setCatalog(list);
      try {
        const raw = await api.promotions();
        setPromotions(raw.map((r) => ({ id: r.id, name: r.name, type: r.type, config: r.config, active: r.active, priority: r.priority })));
      } catch { /* promoções são opcionais no preview; o servidor recalcula */ }
    } catch {
      const cached = await getCatalog<ProductJson[]>();
      if (cached) {
        setProducts(cached.filter((p) => p.active));
        setOfflineCatalog(true);
      } else {
        setError("sem rede e sem catálogo em cache");
      }
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    void refreshQueues();
  }, [loadCatalog, refreshQueues]);

  /** Sincroniza a fila: chamado por timer, evento online e pós-checkout. */
  const sync = useCallback(async (): Promise<SyncResult[] | null> => {
    if (syncing.current) return null;
    syncing.current = true;
    try {
      const report = await flushQueue({ send: async (s) => (await api.syncBatch(s)).results, online: () => navigator.onLine });
      await refreshQueues();
      if (report.confirmed + report.duplicated > 0) await loadCatalog();
      return report.confirmed + report.duplicated > 0 ? [] : null;
    } catch {
      return null;
    } finally {
      syncing.current = false;
    }
  }, [loadCatalog, refreshQueues]);

  useEffect(() => {
    const timer = setInterval(() => void sync(), 30_000);
    const onOnline = () => void sync();
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [sync]);

  const add = useCallback((product: ProductJson) => {
    setError(null);
    setReceipt(null);
    setCart((prev) => {
      const line = prev.find((l) => l.product.id === product.id);
      if (line) {
        return prev.map((l) => (l.product.id === product.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { product, qty: 1 }];
    });
  }, []);

  const setQty = useCallback((productId: number, qty: number) => {
    setCart((prev) =>
      qty <= 0 ? prev.filter((l) => l.product.id !== productId) : prev.map((l) => (l.product.id === productId ? { ...l, qty } : l))
    );
  }, []);

  const clear = useCallback(() => {
    setCart([]);
    setReceipt(null);
    setError(null);
  }, []);

  const totals: CartTotals = (() => {
    const items: CartItem[] = cart.map((l) => ({
      productId: l.product.id,
      sku: l.product.sku,
      name: l.product.name,
      unitPriceCents: l.product.priceCents,
      qty: l.qty,
    }));
    return applyPromotions(items, promotions);
  })();

  /**
   * Checkout: online tenta venda ao vivo; sem rede (ou erro de rede) a venda
   * vai para a fila IndexedDB com clientSaleId único (idempotência) e é
   * sincronizada automaticamente.
   */
  const checkout = useCallback(async (paymentMethod = "simulado") => {
    if (cart.length === 0) return;
    setError(null);
    const queued: QueuedSale = {
      clientSaleId: newClientSaleId(),
      origin,
      items: cart.map((l) => ({ productId: l.product.id, qty: l.qty })),
      paymentMethod,
      queuedAt: Date.now(),
      attempts: 0,
    };

    const payload = {
      clientSaleId: queued.clientSaleId,
      origin,
      items: queued.items,
      paymentMethod,
    };

    if (navigator.onLine) {
      try {
        const sale = (await api.createSale(payload)) as {
          status: string; totalCents: number; receiptCode: string; conflictReason: string | null;
        };
        if (sale.conflictReason) {
          setReceipt({ receiptCode: sale.receiptCode, totalCents: sale.totalCents, status: "conflito" });
        } else {
          setReceipt({ receiptCode: sale.receiptCode, totalCents: sale.totalCents, status: "confirmado" });
        }
        setCart([]);
        await loadCatalog();
        return;
      } catch (e) {
        const msg = String((e as Error).message ?? e);
        if (!/HTTP 4\d\d/.test(msg)) {
          // erro de rede ao vivo: cai na fila, sem bloquear a venda
          await enqueueSale(queued);
          await refreshQueues();
          setReceipt({ totalCents: totals.totalCents, status: "na-fila" });
          setCart([]);
          return;
        }
        // 4xx real (estoque/pagamento/validação): mostra e não enfileira
        setError(msg);
        return;
      }
    }

    await enqueueSale(queued);
    await refreshQueues();
    setReceipt({ totalCents: totals.totalCents, status: "na-fila" });
    setCart([]);
  }, [cart, origin, totals.totalCents, loadCatalog, refreshQueues, promotions]);

  /** Enfileira manualmente (usado quando operador quer sincronizar depois). */
  const queueCurrent = useCallback(async () => {
    if (cart.length === 0) return;
    await enqueueSale({
      clientSaleId: newClientSaleId(),
      origin,
      items: cart.map((l) => ({ productId: l.product.id, qty: l.qty })),
      paymentMethod: "simulado",
      queuedAt: Date.now(),
      attempts: 0,
    });
    await refreshQueues();
    setReceipt({ totalCents: totals.totalCents, status: "na-fila" });
    setCart([]);
  }, [cart, origin, totals.totalCents, refreshQueues]);

  const resolveConflict = useCallback(async (clientSaleId: string) => {
    const c = conflicts.find((x) => x.clientSaleId === clientSaleId);
    if (!c?.saleId) return;
    try {
      await api.resolveConflict(c.saleId);
      await removeFromQueue(clientSaleId).catch(() => undefined);
      const { removeConflict } = await import("../lib/db");
      await removeConflict(clientSaleId);
      await refreshQueues();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, [conflicts, refreshQueues]);

  return {
    products, offlineCatalog, cart, totals, pending, conflicts, receipt, error, promotions,
    add, setQty, clear, checkout, queueCurrent, sync, resolveConflict, refreshQueues,
    formatBRL,
  };
}
