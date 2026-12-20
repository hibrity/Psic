/**
 * Wrapper mínimo de IndexedDB — fila offline sem dependências externas.
 * Stores:
 *   catalog   — cache do catálogo de produtos (Última resposta do backend)
 *   queue     — vendas pendentes de sincronização (outbox)
 *   conflicts — vendas com divergência reportada pelo servidor
 */
const DB_NAME = "superpos";
const DB_VERSION = 1;

export interface QueuedSale {
  clientSaleId: string;
  origin: "PDV" | "TOTEM";
  items: { productId: number; qty: number }[];
  paymentMethod?: string;
  queuedAt: number;
  attempts: number;
}

export interface ConflictedSale {
  saleId: number;
  clientSaleId: string;
  reason: string;
  payload: QueuedSale;
  at: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("catalog")) db.createObjectStore("catalog");
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "clientSaleId" });
      if (!db.objectStoreNames.contains("conflicts")) db.createObjectStore("conflicts", { keyPath: "clientSaleId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = run(t.objectStore(store));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function getCatalog<T>(): Promise<T | undefined> {
  return tx<T | undefined>("catalog", "readonly", (s) => s.get("products"));
}
export async function setCatalog(products: unknown): Promise<void> {
  await tx("catalog", "readwrite", (s) => s.put(products, "products"));
}

export async function enqueueSale(sale: QueuedSale): Promise<void> {
  await tx("queue", "readwrite", (s) => s.put(sale));
}
export async function allQueued(): Promise<QueuedSale[]> {
  return tx<QueuedSale[]>("queue", "readonly", (s) => s.getAll());
}
export async function removeFromQueue(clientSaleId: string): Promise<void> {
  await tx("queue", "readwrite", (s) => s.delete(clientSaleId));
}
export async function updateQueued(sale: QueuedSale): Promise<void> {
  await tx("queue", "readwrite", (s) => s.put(sale));
}

export async function addConflict(c: ConflictedSale): Promise<void> {
  await tx("conflicts", "readwrite", (s) => s.put(c));
}
export async function allConflicts(): Promise<ConflictedSale[]> {
  return tx<ConflictedSale[]>("conflicts", "readonly", (s) => s.getAll());
}
export async function removeConflict(clientSaleId: string): Promise<void> {
  await tx("conflicts", "readwrite", (s) => s.delete(clientSaleId));
}

/** Id única por venda: randomUUID se disponível, fallback determinístico. */
export function newClientSaleId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return "sale-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}
