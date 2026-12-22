import type { ProductJson } from "../pages/products";

const BASE = "/api";
const TOKEN_KEY = "superpos_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(BASE + path, {
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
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

export interface StoreJson { id: number; name: string; planId: number; active: boolean }
export interface TotemJson { id: number; name: string; storeId: number; active: boolean; lastSeenAt: string | null }
export interface UserJson { id: number; email: string; name: string; role: string; storeId: number | null }
export interface DashboardJson {
  vendasConfirmadas: number; faturamentoCents: number; descontosCents: number; conflitos: number;
  porOrigem: { PDV: number; TOTEM: number; SCAN: number };
  totemsAtivos: number; totemsTotal: number;
}
export interface AuditJson { id: number; at: string; userEmail: string | null; action: string; detail: string | null }
export interface IotEventJson { id: number; at: string; deviceId: string; type: string; sku: string | null; qty: number; sessionId: number | null }
export interface IotSessionJson { id: number; startedAt: string; status: string; storeId: number | null; expectedItems: { sku: string; qty: number }[] }
export interface ValidationResultJson { sessionId: number; status: string; divergences: { sku: string; kind: string; expected: number; seen: number }[]; manualMode: boolean }
export interface VisionCandidateJson { attemptId: number; sku: string | null; name: string | null; confidence: number; provider: string }
export interface VisionMetricsJson { total: number; aceitos: number; rejeitados: number; pendentes: number; taxaAceitacao: number }

export const api = {
  login: (email: string, password: string) =>
    req<{ token: string; user: { email: string; name: string; role: string } }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  stores: () => req<StoreJson[]>("/stores"),
  totems: () => req<TotemJson[]>("/totems"),
  users: () => req<UserJson[]>("/users"),
  dashboard: () => req<DashboardJson>("/dashboard"),
  audit: () => req<AuditJson[]>("/dashboard/audit"),
  iotEvents: () => req<IotEventJson[]>("/iot/events"),
  iotSessions: () => req<IotSessionJson[]>("/iot/sessions"),
  iotValidate: (sessionId: number) =>
    req<ValidationResultJson>(`/iot/sessions/${sessionId}/validate`, { method: "POST", body: "{}" }),
  visionRecognize: (imageBase64: string, storeId?: number) =>
    req<VisionCandidateJson>("/vision/recognize", { method: "POST", body: JSON.stringify({ imageBase64, storeId }) }),
  visionConfirm: (attemptId: number, accepted: "yes" | "no", sku?: string) =>
    req<unknown>(`/vision/attempts/${attemptId}/confirm`, { method: "POST", body: JSON.stringify({ accepted, sku }) }),
  visionMetrics: () => req<VisionMetricsJson>("/vision/metrics"),
  photoStatus: () =>
    req<{ sku: string; name: string; fotos: number; prontoParaTreinar: boolean }[]>("/vision/photos/status"),
  products: () => req<ProductJson[]>("/products"),
  promotions: () =>
    req<{ id: number; name: string; type: "LEVE_X_PAGUE_Y" | "PERCENT_OFF" | "FLAT_OFF"; config: Record<string, number | string | undefined>; active: boolean; priority: number }[]>("/promotions"),
  createSale: (sale: unknown) => req<unknown>("/sales", { method: "POST", body: JSON.stringify(sale) }),
  syncBatch: (sales: unknown[]) =>
    req<{ results: SyncResult[] }>("/sync/batch", { method: "POST", body: JSON.stringify({ sales }) }),
  resolveConflict: (saleId: number) => req<unknown>(`/sales/${saleId}/resolve-conflict`, { method: "POST" }),
  sales: () => req<unknown[]>("/sales"),
};
