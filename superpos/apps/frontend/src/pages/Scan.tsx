import { useCallback, useEffect, useRef, useState } from "react";
import { applyPromotions, formatBRL, type CartItem } from "@superpos/shared";
import { api } from "../lib/api";
import { newClientSaleId } from "../lib/db";
import type { ProductJson } from "./products";
import type { StoreJson } from "../lib/api";

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

/**
 * Fase 3 — Scan & Go (PWA mobile): o cliente escaneia os produtos com a
 * câmera do próprio celular, identifica manualmente quando a leitura falha,
 * acompanha carrinho e total em tempo real e finaliza com pagamento sandbox.
 * O pedido fica vinculado à loja escolhida.
 */
export function Scan() {
  const [products, setProducts] = useState<ProductJson[]>([]);
  const [stores, setStores] = useState<StoreJson[]>([]);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [cart, setCart] = useState<{ product: ProductJson; qty: number }[]>([]);
  const [manual, setManual] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ code?: string; totalCents: number; status: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [p, s] = await Promise.all([api.products(), api.stores()]);
        setProducts(p.filter((x) => x.active));
        setStores(s);
        if (s.length > 0) setStoreId(s[0].id);
      } catch (e) {
        setMsg(String((e as Error).message ?? e));
      }
    })();
  }, []);

  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  const addBySku = useCallback(
    (sku: string) => {
      const p = products.find((x) => x.sku === sku.trim());
      if (!p) {
        setMsg(`Código não catalogado: ${sku}`);
        return false;
      }
      setMsg(null);
      setReceipt(null);
      setCart((prev) => {
        const line = prev.find((l) => l.product.id === p.id);
        if (line) return prev.map((l) => (l.product.id === p.id ? { ...l, qty: l.qty + 1 } : l));
        return [...prev, { product: p, qty: 1 }];
      });
      return true;
    },
    [products]
  );

  async function toggleScan() {
    if (scanning) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setScanning(false);
      return;
    }
    const w = window as unknown as { BarcodeDetector?: new (o?: { formats?: string[] }) => BarcodeDetectorLike };
    if (!w.BarcodeDetector) {
      setMsg("Câmera indisponível — digite o código manualmente");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScanning(true);
      const detector = new w.BarcodeDetector({ formats: ["ean_13", "ean_8", "qr_code"] });
      const loop = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          if (codes[0]?.rawValue) addBySku(codes[0].rawValue);
        } catch { /* frame inválido */ }
        requestAnimationFrame(() => void loop());
      };
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        void loop();
      }
    } catch {
      setMsg("Permissão de câmera negada");
    }
  }

  const setQty = (id: number, qty: number) =>
    setCart((prev) => (qty <= 0 ? prev.filter((l) => l.product.id !== id) : prev.map((l) => (l.product.id === id ? { ...l, qty } : l))));

  const totals = (() => {
    const items: CartItem[] = cart.map((l) => ({
      productId: l.product.id, sku: l.product.sku, name: l.product.name,
      unitPriceCents: l.product.priceCents, qty: l.qty,
    }));
    return applyPromotions(items, []);
  })();

  async function checkout() {
    if (cart.length === 0 || storeId == null) return;
    try {
      const sale = (await api.createSale({
        clientSaleId: newClientSaleId(),
        origin: "SCAN",
        storeId,
        items: cart.map((l) => ({ productId: l.product.id, qty: l.qty })),
        paymentMethod: "simulado",
      })) as { receiptCode: string; totalCents: number; status: string };
      setReceipt({ code: sale.receiptCode, totalCents: sale.totalCents, status: sale.status });
      setCart([]);
    } catch (e) {
      setMsg(String((e as Error).message ?? e));
    }
  }

  return (
    <div style={{ maxWidth: 720, margin: "0 auto" }}>
      <section className="panel">
        <h2>Scan & Go</h2>
        <p className="muted">Escaneie os produtos com a câmera, confira o carrinho e pague — sem fila.</p>
        <div className="scan-row">
          <select value={storeId ?? ""} onChange={(e) => setStoreId(Number(e.target.value))}>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <button className={scanning ? "secondary" : ""} onClick={() => void toggleScan()}>
            {scanning ? "Parar câmera" : "Escanear"}
          </button>
        </div>
        {scanning && <video ref={videoRef} style={{ width: "100%", maxWidth: 420, borderRadius: 10, marginBottom: 12 }} playsInline muted />}
        <div className="scan-row">
          <input
            placeholder="Leitura falhou? Digite o código do produto"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && addBySku(manual)) setManual("");
            }}
          />
          <button onClick={() => { if (addBySku(manual)) setManual(""); }}>Add</button>
        </div>
        {msg && <div className="feedback err">{msg}</div>}
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <h3>Carrinho</h3>
        {cart.length === 0 && <p className="muted">Nada escaneado ainda</p>}
        {cart.map((l) => (
          <div className="cart-line" key={l.product.id}>
            <div>
              {l.product.name}
              <div className="muted">{formatBRL(l.product.priceCents)} un.</div>
            </div>
            <div className="qty">
              <button className="secondary" onClick={() => setQty(l.product.id, l.qty - 1)}>−</button>
              <span>{l.qty}</span>
              <button className="secondary" onClick={() => setQty(l.product.id, l.qty + 1)}>+</button>
            </div>
          </div>
        ))}
        <div className="totals">
          <div className="line"><span>Subtotal</span><span>{formatBRL(totals.subtotalCents)}</span></div>
          <div className="line"><span>Descontos</span><span>−{formatBRL(totals.discountCents)}</span></div>
          <div className="line total"><span>Total</span><span>{formatBRL(totals.totalCents)}</span></div>
        </div>
        <div className="big-actions">
          <button disabled={cart.length === 0 || storeId == null} onClick={() => void checkout()}>
            Pagar (sandbox)
          </button>
        </div>
        {receipt && (
          <div className="feedback ok">
            Recibo digital {receipt.code} · Total {formatBRL(receipt.totalCents)} ·{" "}
            {receipt.status === "CONFIRMED" ? "confirmado" : receipt.status}
          </div>
        )}
      </section>
    </div>
  );
}
