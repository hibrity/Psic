import { useCallback, useEffect, useRef, useState } from "react";
import { formatBRL } from "@superpos/shared";
import { api, type VisionCandidateJson, type VisionMetricsJson } from "../lib/api";
import type { ProductJson } from "./products";

/**
 * Fase 5 — Visão computacional (P&D, isolado e opcional).
 * O backend só responde com SUPERPOS_VISION_ENABLED=true; o candidato
 * SEMPRE passa por confirmação humana antes de entrar no carrinho.
 * A imagem capturada vai para o backend em memória e NÃO é armazenada
 * (LGPD): só SKU candidata, confiança e aceite humano persistem.
 */
export function Vision() {
  const [products, setProducts] = useState<ProductJson[]>([]);
  const [candidate, setCandidate] = useState<VisionCandidateJson | null>(null);
  const [metrics, setMetrics] = useState<VisionMetricsJson | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setProducts((await api.products()).filter((p) => p.active));
        setMetrics(await api.visionMetrics());
      } catch (e) {
        setMsg(String((e as Error).message ?? e));
      }
    })();
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const startCamera = useCallback(async () => {
    if (streamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setMsg("Permissão de câmera negada");
    }
  }, []);

  async function capture() {
    if (!videoRef.current) return;
    setBusy(true);
    setMsg(null);
    setCandidate(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = videoRef.current.videoWidth || 320;
      canvas.height = videoRef.current.videoHeight || 240;
      canvas.getContext("2d")?.drawImage(videoRef.current, 0, 0);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
      const cand = await api.visionRecognize(dataUrl.split(",")[1] ?? dataUrl);
      setCandidate(cand);
    } catch (e) {
      setMsg(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(accepted: "yes" | "no", sku?: string) {
    if (!candidate) return;
    setBusy(true);
    try {
      await api.visionConfirm(candidate.attemptId, accepted, sku);
      setMetrics(await api.visionMetrics());
      if (accepted && sku) {
        const p = products.find((x) => x.sku === sku);
        setMsg(p ? `Item confirmado pelo humano: ${p.name} (não adicionado automaticamente)` : `SKU ${sku} confirmado`);
      }
      setCandidate(null);
    } catch (e) {
      setMsg(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  }

  const productName = (sku: string | null) => products.find((p) => p.sku === sku)?.name ?? sku ?? "—";

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", display: "grid", gap: 16 }}>
      <section className="panel">
        <h2>Visão computacional <span className="badge warn">P&D — experimental</span></h2>
        <p className="muted">
          Módulo isolado e opcional (desativado por padrão no servidor). Reconhecimento com score de
          confiança e confirmação humana obrigatória. A imagem não é armazenada (LGPD) — só o resultado.
        </p>
        <div className="scan-row">
          <button onClick={() => void startCamera()}>Ligar câmera</button>
          <button onClick={() => void capture()} disabled={busy || !streamRef.current}>
            {busy ? "Processando…" : "Capturar e reconhecer"}
          </button>
        </div>
        <video ref={videoRef} style={{ width: "100%", maxWidth: 420, borderRadius: 10 }} playsInline muted />
        {candidate && (
          <div className="feedback ok" style={{ marginTop: 10 }}>
            Candidata: <strong>{productName(candidate.sku)}</strong> · confiança{" "}
            <strong>{(candidate.confidence * 100).toFixed(0)}%</strong> (provedor {candidate.provider})
            <div className="big-actions">
              <button onClick={() => void confirm("yes", candidate.sku ?? undefined)}>Confirmar item</button>
              <button className="secondary" onClick={() => void confirm("no")}>Rejeitar</button>
            </div>
          </div>
        )}
        {msg && <div className="feedback err" style={{ marginTop: 10 }}>{msg}</div>}
      </section>

      <section className="panel">
        <h3>Métricas de acertos e erros</h3>
        {metrics ? (
          <table>
            <thead><tr><th>Tentativas</th><th>Aceitas</th><th>Rejeitadas</th><th>Pendentes</th><th>Taxa de aceite</th></tr></thead>
            <tbody>
              <tr>
                <td>{metrics.total}</td><td>{metrics.aceitos}</td><td>{metrics.rejeitados}</td>
                <td>{metrics.pendentes}</td><td>{(metrics.taxaAceitacao * 100).toFixed(0)}%</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="muted">Métricas indisponíveis (módulo desativado no servidor)</p>
        )}
      </section>
    </div>
  );
}
