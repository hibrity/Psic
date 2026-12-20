import { useEffect, useRef, useState } from "react";
import { useStore } from "./useStore";

/** PDV do operador: grade de produtos, leitura por código (barras/QR via leitor USB/teclado) e checkout. */
export function Pdv() {
  const s = useStore("PDV");
  const [scan, setScan] = useState("");
  const [notFound, setNotFound] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    scanRef.current?.focus();
  }, []);

  const submitScan = () => {
    const code = scan.trim();
    setNotFound(null);
    if (!code) return;
    const p = s.products.find((x) => x.sku === code);
    if (p) s.add(p);
    else setNotFound("SKU não encontrado: " + code);
    setScan("");
    scanRef.current?.focus();
  };

  return (
    <div className="layout">
      <section className="panel">
        <h2>PDV — Operador</h2>
        <div className="scan-row">
          <input
            ref={scanRef}
            placeholder="Leia o código de barras/QR ou digite o SKU + Enter"
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submitScan()}
          />
          <button onClick={submitScan}>Adicionar</button>
        </div>
        {s.offlineCatalog && <p className="muted">⚠ Catálogo em cache offline</p>}
        <div className="grid-products">
          {s.products.map((p) => (
            <button key={p.id} className="product-card" onClick={() => s.add(p)}>
              <div className="name">{p.name}</div>
              <div className="price">{s.formatBRL(p.priceCents)}</div>
              <div className="sku">{p.sku} · estoque {p.stock}</div>
            </button>
          ))}
        </div>
      </section>

      <aside className="panel">
        <h3>Carrinho</h3>
        {s.cart.length === 0 && <p className="muted">Vazio</p>}
        {s.cart.map((l) => (
          <div className="cart-line" key={l.product.id}>
            <div>
              {l.product.name}
              <div className="muted">{s.formatBRL(l.product.priceCents)} un.</div>
            </div>
            <div className="qty">
              <button className="secondary" onClick={() => s.setQty(l.product.id, l.qty - 1)}>−</button>
              <span>{l.qty}</span>
              <button className="secondary" onClick={() => s.setQty(l.product.id, l.qty + 1)}>+</button>
            </div>
          </div>
        ))}
        <div className="totals">
          <div className="line"><span>Subtotal</span><span>{s.formatBRL(s.totals.subtotalCents)}</span></div>
          <div className="line"><span>Descontos</span><span>−{s.formatBRL(s.totals.discountCents)}</span></div>
          <div className="line total"><span>Total</span><span>{s.formatBRL(s.totals.totalCents)}</span></div>
        </div>
        {s.totals.discountCents > 0 && (
          <p className="promo">Promoções aplicadas pelo servidor no checkout</p>
        )}
        <div className="big-actions">
          <button disabled={s.cart.length === 0} onClick={() => void s.checkout()}>
            Finalizar (pagamento simulado)
          </button>
          <button className="secondary" disabled={s.cart.length === 0} onClick={() => void s.queueCurrent()}>
            Vender offline (fila)
          </button>
          <button className="secondary" disabled={s.cart.length === 0} onClick={s.clear}>Limpar</button>
        </div>
        {s.pending > 0 && (
          <p className="badge warn">{s.pending} venda(s) na fila offline — sincroniza automaticamente</p>
        )}
        {s.receipt && (
          <div className="feedback ok">
            {s.receipt.status === "confirmado" && <>Venda confirmada · Recibo {s.receipt.receiptCode}</>}
            {s.receipt.status === "na-fila" && <>Venda na fila offline · Total {s.formatBRL(s.receipt.totalCents)}</>}
            {s.receipt.status === "conflito" && <>Venda com conflito ({s.receipt.receiptCode}) — resolva no Admin</>}
          </div>
        )}
        {notFound && <div className="feedback err">{notFound}</div>}
        {s.error && <div className="feedback err">{s.error}</div>}
      </aside>
    </div>
  );
}
