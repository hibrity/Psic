import { useCallback, useEffect, useState } from "react";
import { formatBRL } from "@superpos/shared";
import { api, getToken, setToken } from "../lib/api";
import type {
  AuditJson, DashboardJson, IotEventJson, IotSessionJson, StoreJson, TotemJson, UserJson, ValidationResultJson,
} from "../lib/api";
import { useStore } from "./useStore";
import { PhotoCollector } from "./PhotoCollector";

interface SaleJson {
  id: number; clientSaleId: string; origin: string; status: string;
  totalCents: number; discountCents: number; receiptCode: string; createdAt: string;
  items: { name: string; qty: number }[];
}

/** Admin: dashboard, gestão (Fase 2), IoT/antifurto (Fase 4) e auditoria. */
export function Admin() {
  const s = useStore("PDV");
  const { refreshQueues } = s;
  const [sales, setSales] = useState<SaleJson[]>([]);
  const [token, setTok] = useState<string | null>(getToken());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [dash, setDash] = useState<DashboardJson | null>(null);
  const [audit, setAudit] = useState<AuditJson[]>([]);
  const [stores, setStores] = useState<StoreJson[]>([]);
  const [totems, setTotems] = useState<TotemJson[]>([]);
  const [users, setUsers] = useState<UserJson[]>([]);
  const [iotEvents, setIotEvents] = useState<IotEventJson[]>([]);
  const [iotSessions, setIotSessions] = useState<IotSessionJson[]>([]);
  const [iotResult, setIotResult] = useState<ValidationResultJson | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPublic = useCallback(async () => {
    try {
      setSales((await api.sales()) as SaleJson[]);
      setStores(await api.stores());
      setTotems(await api.totems());
    } catch { /* offline: mantém a última lista */ }
    await refreshQueues();
  }, [refreshQueues]);

  const loadPrivate = useCallback(async () => {
    if (!getToken()) return;
    try {
      setDash(await api.dashboard());
      setAudit(await api.audit());
      setUsers(await api.users());
      setIotEvents(await api.iotEvents());
      setIotSessions(await api.iotSessions());
    } catch (e) {
      if (/HTTP 40[13]/.test(String((e as Error).message))) setToken(null), setTok(null);
    }
  }, []);

  useEffect(() => {
    void loadPublic();
    const t = setInterval(() => { void loadPublic(); void loadPrivate(); }, 15_000);
    return () => clearInterval(t);
  }, [loadPublic, loadPrivate]);

  useEffect(() => {
    if (token) void loadPrivate();
  }, [token, loadPrivate]);

  async function login(email: string, password: string) {
    setLoginError(null);
    try {
      const res = await api.login(email, password);
      setToken(res.token);
      setTok(res.token);
      await loadPrivate();
    } catch (e) {
      setLoginError(String((e as Error).message ?? e));
    }
  }

  const resolve = async (clientSaleId: string) => {
    setBusy(true);
    await s.resolveConflict(clientSaleId);
    setBusy(false);
    await loadPublic();
  };

  const createTotem = async (name: string, storeId: number) => {
    try {
      await fetch("/api/totems", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ name, storeId }),
      }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.json()).message}`); });
      setTotems(await api.totems());
    } catch (e) {
      setLoginError(String((e as Error).message ?? e));
    }
  };

  const validateSession = async (id: number) => {
    setBusy(true);
    try {
      setIotResult(await api.iotValidate(id));
      setIotSessions(await api.iotSessions());
    } catch (e) {
      setIotResult(null);
      setLoginError(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {!token && (
        <section className="panel">
          <h3>Login (gestão — Fase 2)</h3>
          <LoginForm onSubmit={login} error={loginError} />
          <p className="muted">Demo: admin@superpos.local / admin123 · operador@superpos.local / operador123</p>
        </section>
      )}

      <section className="panel">
        <h2>Resumo operacional</h2>
        <div className="grid-products">
          <div className="product-card"><div className="muted">Vendas confirmadas</div><div className="price">{sales.filter((x) => x.status === "CONFIRMED").length}</div></div>
          <div className="product-card"><div className="muted">Faturamento</div><div className="price">{formatBRL(sales.filter((x) => x.status === "CONFIRMED").reduce((a, x) => a + x.totalCents, 0))}</div></div>
          <div className="product-card"><div className="muted">Descontos</div><div className="price">{formatBRL(sales.reduce((a, x) => a + x.discountCents, 0))}</div></div>
          <div className="product-card"><div className="muted">Fila offline local</div><div className="price">{s.pending}</div></div>
        </div>
        {dash && (
          <p className="muted" style={{ marginTop: 8 }}>
            Dashboard servidor: {dash.vendasConfirmadas} vendas · {formatBRL(dash.faturamentoCents)} · conflitos {dash.conflitos} ·
            totens ativos {dash.totemsAtivos}/{dash.totemsTotal} · PDV {dash.porOrigem.PDV} / Totem {dash.porOrigem.TOTEM} / Scan {dash.porOrigem.SCAN}
          </p>
        )}
        <button className="secondary" style={{ marginTop: 12 }} onClick={() => void s.sync()}>
          Sincronizar agora
        </button>
      </section>

      <section className="panel">
        <h3>Conflitos de sincronização ({s.conflicts.length})</h3>
        {s.conflicts.length === 0 && <p className="muted">Nenhum conflito</p>}
        {s.conflicts.map((c) => (
          <div className="cart-line" key={c.clientSaleId}>
            <div>
              <span className="badge err">CONFLICT</span> {c.clientSaleId.slice(0, 8)}…
              <div className="muted">{c.reason}</div>
            </div>
            <button disabled={busy || !c.saleId} onClick={() => void resolve(c.clientSaleId)}>
              Aceitar e confirmar
            </button>
          </div>
        ))}
      </section>

      <section className="panel">
        <h3>Gestão — lojas e totens (Fase 2)</h3>
        <table>
          <thead><tr><th>Loja</th><th>Totens</th></tr></thead>
          <tbody>
            {stores.map((st) => (
              <tr key={st.id}>
                <td>{st.name}{st.active ? "" : " (inativa)"}</td>
                <td>
                  {totems.filter((t) => t.storeId === st.id).map((t) => t.name).join(", ") || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {token && stores[0] && (
          <button className="secondary" style={{ marginTop: 8 }} onClick={() => void createTotem(`Totem ${Date.now() % 1000}`, stores[0].id)}>
            + Novo totem na {stores[0].name}
          </button>
        )}
        {users.length > 0 && (
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Usuário</th><th>Papel</th><th>Loja</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>{u.name} ({u.email})</td>
                  <td><span className="badge ok">{u.role}</span></td>
                  <td>{stores.find((st) => st.id === u.storeId)?.name ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <PhotoCollector />

      <section className="panel">
        <h3>IoT / Antifurto (Fase 4)</h3>
        <p className="muted">
          Sessões com validação carrinho × sensores. Sem heartbeat recente o sistema cai em modo manual seguro.
          O simulador só funciona com SUPERPOS_IOT_SIMULATOR=true e nunca toca em hardware real.
        </p>
        {iotSessions.length === 0 && <p className="muted">Nenhuma sessão IoT</p>}
        {iotSessions.slice(0, 5).map((sess) => (
          <div className="cart-line" key={sess.id}>
            <div>
              Sessão #{sess.id} · {sess.expectedItems.length} item(ns) esperados
              <div className="muted">
                {new Date(sess.startedAt).toLocaleString("pt-BR")} ·{" "}
                <span className={"badge " + (sess.status === "VALIDATED" ? "ok" : sess.status === "DIVERGENT" ? "err" : "warn")}>{sess.status}</span>
              </div>
            </div>
            <button disabled={busy} onClick={() => void validateSession(sess.id)}>Validar agora</button>
          </div>
        ))}
        {iotResult && (
          <div className={"feedback " + (iotResult.status === "VALIDATED" ? "ok" : "err")}>
            Sessão #{iotResult.sessionId}: {iotResult.status}
            {iotResult.manualMode && " (modo manual seguro — sensores sem heartbeat)"}
            {iotResult.divergences.length > 0 && (
              <div>{iotResult.divergences.map((d) => `${d.sku}: ${d.kind} (esperado ${d.expected}, visto ${d.seen})`).join(" · ")}</div>
            )}
          </div>
        )}
        {iotEvents.length > 0 && (
          <table style={{ marginTop: 10 }}>
            <thead><tr><th>Quando</th><th>Dispositivo</th><th>Evento</th><th>SKU</th><th>Qtd</th></tr></thead>
            <tbody>
              {iotEvents.slice(0, 8).map((ev) => (
                <tr key={ev.id}>
                  <td className="muted">{new Date(ev.at).toLocaleTimeString("pt-BR")}</td>
                  <td>{ev.deviceId}</td>
                  <td><span className={"badge " + (ev.type === "GATE_ALARM" ? "err" : "ok")}>{ev.type}</span></td>
                  <td>{ev.sku ?? "—"}</td>
                  <td>{ev.qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h3>Auditoria — últimas vendas e operações</h3>
        <table>
          <thead>
            <tr><th>Recibo</th><th>Origem</th><th>Itens</th><th>Total</th><th>Status</th><th>Data</th></tr>
          </thead>
          <tbody>
            {sales.map((v) => (
              <tr key={v.id}>
                <td>{v.receiptCode}</td>
                <td>{v.origin}</td>
                <td>{v.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</td>
                <td>{formatBRL(v.totalCents)}</td>
                <td><span className={"badge " + (v.status === "CONFIRMED" ? "ok" : "warn")}>{v.status}</span></td>
                <td className="muted">{new Date(v.createdAt).toLocaleString("pt-BR")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {sales.length === 0 && <p className="muted">Nenhuma venda registrada ainda</p>}
        {audit.length > 0 && (
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhe</th></tr></thead>
            <tbody>
              {audit.slice(0, 8).map((a) => (
                <tr key={a.id}>
                  <td className="muted">{new Date(a.at).toLocaleString("pt-BR")}</td>
                  <td>{a.userEmail ?? "sistema"}</td>
                  <td>{a.action}</td>
                  <td className="muted">{a.detail ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function LoginForm({ onSubmit, error }: { onSubmit: (email: string, password: string) => void; error: string | null }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <div>
      <div className="scan-row">
        <input placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="senha" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button onClick={() => onSubmit(email, password)}>Entrar</button>
      </div>
      {error && <div className="feedback err">{error}</div>}
    </div>
  );
}
