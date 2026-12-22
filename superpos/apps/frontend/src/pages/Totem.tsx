import { useEffect, useRef, useState } from "react";
import { useStore } from "./useStore";
import type { ProductJson } from "./products";

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

/**
 * Autoatendimento (totem): navegação por toque, leitura opcional de câmera
 * (BarcodeDetector, quando o navegador suporta) e checkout em sandbox.
 */
export function Totem() {
  const s = useStore("TOTEM");
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  async function toggleScan() {
    if (scanning) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setScanning(false);
      return;
    }
    const w = window as unknown as { BarcodeDetector?: new (o?: { formats?: string[] }) => BarcodeDetectorLike };
    if (!w.BarcodeDetector) {
      setScanMsg("Câmera indisponível neste navegador — use a grade ou digite o SKU");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScanning(true);
      setScanMsg(null);
      const detector = new w.BarcodeDetector({ formats: ["ean_13", "ean_8", "qr_code"] });
      const loop = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const raw = codes[0]?.rawValue;
          if (raw) {
            const p = s.products.find((x) => x.sku === raw);
            if (p) {
              s.add(p);
              setScanMsg("Adicionado: " + p.name);
            } else {
              setScanMsg("Código não catalogado: " + raw);
            }
          }
        } catch { /* frame inválido — segue */ }
        requestAnimationFrame(() => void loop());
      };
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        void loop();
      }
    } catch {
      setScanMsg("Permissão de câmera negada");
    }
  }

  return (
    <div className="layout">
      <section className="panel">
        <h2>Toque no produto para adicionar</h2>
        <div className="scan-row">
          <button className={scanning ? "secondary" : ""} onClick={() => void toggleScan()}>
            {scanning ? "Parar câmera" : "Escanear com a câmera"}
          </button>
          {scanMsg && <span className="muted">{scanMsg}</span>}
        </div>
        {scanning && <video ref={videoRef} style={{ width: "100%", maxWidth: 420, borderRadius: 10, marginBottom: 14 }} playsInline muted />}
        {s.offlineCatalog && <p className="muted">⚠ Catálogo em cache offline</p>}
        <div className="grid-products">
          {s.products.map((p: ProductJson) => (
            <button key={p.id} className="product-card" onClick={() => s.add(p)}>
              <div className="name">{p.name}</div>
              <div className="price">{s.formatBRL(p.priceCents)}</div>
            </button>
          ))}
        </div>
      </section>

      <aside className="panel">
        <h3>Seu pedido</h3>
        {s.cart.length === 0 && <p className="muted">Toque nos produtos para começar</p>}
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
        <div className="big-actions">
          <button disabled={s.cart.length === 0} onClick={() => void s.checkout()}>
            Pagar (sandbox)
          </button>
          <button className="secondary" disabled={s.cart.length === 0} onClick={s.clear}>Cancelar</button>
        </div>
        {s.receipt && (
          <div className="feedback ok">
            {s.receipt.status === "confirmado" && <>Pedido confirmado · Recibo {s.receipt.receiptCode}</>}
            {s.receipt.status === "na-fila" && <>Pedido salvo offline · Total {s.formatBRL(s.receipt.totalCents)}</>}
          </div>
        )}
        {s.error && <div className="feedback err">{s.error}</div>}
      </aside>
    </div>
  );
}
