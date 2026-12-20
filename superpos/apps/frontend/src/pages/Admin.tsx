import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatBRL } from "@superpos/shared";
import { useStore } from "./useStore";

interface SaleJson {
  id: number;
  clientSaleId: string;
  origin: string;
  status: string;
  totalCents: number;
  discountCents: number;
  receiptCode: string;
  createdAt: string;
  items: { name: string; qty: number }[];
}

/** Admin: vendas, fila offline local, conflitos de sincronização e auditoria simples. */
export function Admin() {
  const s = useStore("PDV");
  const { refreshQueues } = s;
  const [sales, setSales] = useState<SaleJson[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSales((await api.sales()) as SaleJson[]);
    } catch { /* offline: mantém a última lista */ }
    await refreshQueues();
  }, [refreshQueues]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const resolve = async (clientSaleId: string) => {
    setBusy(true);
    await s.resolveConflict(clientSaleId);
    setBusy(false);
    await load();
  };

  const totalVendas = sales.filter((x) => x.status === "CONFIRMED").reduce((acc, x) => acc + x.totalCents, 0);
  const descontos = sales.reduce((acc, x) => acc + x.discountCents, 0);

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <section className="panel">
        <h2>Resumo operacional</h2>
        <div className="grid-products">
          <div className="product-card"><div className="muted">Vendas confirmadas</div><div className="price">{sales.filter((x) => x.status === "CONFIRMED").length}</div></div>
          <div className="product-card"><div className="muted">Faturamento</div><div className="price">{formatBRL(totalVendas)}</div></div>
          <div className="product-card"><div className="muted">Descontos concedidos</div><div className="price">{formatBRL(descontos)}</div></div>
          <div className="product-card"><div className="muted">Fila offline local</div><div className="price">{s.pending}</div></div>
        </div>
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
        <h3>Auditoria — últimas vendas</h3>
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
                <td>
                  <span className={"badge " + (v.status === "CONFIRMED" ? "ok" : "warn")}>{v.status}</span>
                </td>
                <td className="muted">{new Date(v.createdAt).toLocaleString("pt-BR")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {sales.length === 0 && <p className="muted">Nenhuma venda registrada ainda</p>}
      </section>
    </div>
  );
}
