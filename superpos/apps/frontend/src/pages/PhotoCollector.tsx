import { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken } from "../lib/api";
import type { ProductJson } from "./products";

interface PhotoStatus {
  sku: string;
  name: string;
  fotos: number;
  prontoParaTreinar: boolean;
}

const MIN_FOTOS = 100;

/**
 * Fase 5 — coleta de fotos do catálogo para treinamento do modelo de visão.
 * O operador fotografa cada produto pela câmera; as imagens vão para o
 * backend em formato de dataset Ultralytics (train/<sku>/*.jpg), prontas
 * para o notebook de treino. Nada é enviado a serviços externos.
 */
export function PhotoCollector() {
  const [products, setProducts] = useState<ProductJson[]>([]);
  const [status, setStatus] = useState<PhotoStatus[]>([]);
  const [sku, setSku] = useState<string>("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shooting, setShooting] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api.products(), api.photoStatus()]);
      setProducts(p.filter((x) => x.active));
      setStatus(s);
      if (!sku && p.length > 0) setSku(p[0].sku);
    } catch (e) {
      setMsg(String((e as Error).message ?? e));
    }
  }, [sku]);

  useEffect(() => {
    void load();
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [load]);

  async function startCamera() {
    if (streamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setShooting(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setMsg("Permissão de câmera negada");
    }
  }

  async function capture() {
    if (!videoRef.current || !sku) return;
    setBusy(true);
    setMsg(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 224;
      canvas.height = 224;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      // cobre o frame central (crop quadrado) e reduz para 224×224
      const v = videoRef.current;
      const side = Math.min(v.videoWidth, v.videoHeight);
      ctx.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, 224, 224);
      const base64 = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
      const res = await fetch("/api/vision/photos", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ sku, imageBase64: base64 }),
      });
      if (!res.ok) throw new Error((await res.json()).message ?? `HTTP ${res.status}`);
      await load();
      setMsg("Foto salva ✓");
    } catch (e) {
      setMsg(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  }

  const selected = products.find((p) => p.sku === sku);
  const selectedStatus = status.find((s) => s.sku === sku);
  const prontos = status.filter((s) => s.prontoParaTreinar).length;

  return (
    <section className="panel">
      <h3>
        Fotos para treinar a visão <span className="badge warn">Fase 5 — opcional</span>
      </h3>
      <p className="muted">
        Tire ~100 fotos por produto (ângulos e luz variados). As imagens ficam no servidor em formato de
        dataset pronto para o notebook de treino — nenhum serviço externo recebe nada.
        {prontos > 0 && <> <strong>{prontos} produto(s) com fotos suficientes.</strong></>}
      </p>
      <div className="scan-row">
        <select value={sku} onChange={(e) => setSku(e.target.value)}>
          {products.map((p) => (
            <option key={p.sku} value={p.sku}>{p.name} ({p.sku})</option>
          ))}
        </select>
        <button onClick={() => void startCamera()} disabled={shooting}>
          {shooting ? "Câmera ligada" : "Ligar câmera"}
        </button>
        <button onClick={() => void capture()} disabled={busy || !shooting}>
          {busy ? "Salvando…" : "📸 Tirar foto"}
        </button>
      </div>
      {shooting && <video ref={videoRef} style={{ width: "100%", maxWidth: 320, borderRadius: 10, marginBottom: 10 }} playsInline muted />}
      {selected && (
        <p className="muted">
          {selected.name}: <strong>{selectedStatus?.fotos ?? 0}</strong> foto(s)
          {selectedStatus?.prontoParaTreinar ? " — pronto para treinar ✓" : ` — faltam ${Math.max(0, MIN_FOTOS - (selectedStatus?.fotos ?? 0))}`}
        </p>
      )}
      {msg && <div className="feedback ok">{msg}</div>}
      {status.length > 0 && (
        <table style={{ marginTop: 8 }}>
          <thead><tr><th>Produto</th><th>Fotos</th><th>Status</th></tr></thead>
          <tbody>
            {status.map((s) => (
              <tr key={s.sku}>
                <td>{s.name}</td>
                <td>{s.fotos}</td>
                <td>
                  <span className={"badge " + (s.prontoParaTreinar ? "ok" : "warn")}>
                    {s.prontoParaTreinar ? "pronto" : "coletando"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ marginTop: 8 }}>
        Com fotos suficientes: baixe a pasta <code>photos/</code> e siga <code>docs/treino-visao/TREINAMENTO.ipynb</code> (Colab, grátis) →
        aponte <code>SUPERPOS_VISION_MODEL</code> para o <code>.onnx</code> gerado.
      </p>
    </section>
  );
}
