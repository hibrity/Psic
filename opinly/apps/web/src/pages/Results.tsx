import { useEffect, useRef, useState } from "react";
import type { QuestionStats, Survey, SurveyStats } from "@opinly/shared";
import { api } from "../api";
import { navigate } from "../router";

function Bar({ label, count, max }: { label: string; count: number; max: number }) {
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  return (
    <div className="mb-1 flex items-center gap-2 text-sm">
      <span className="w-40 shrink-0 truncate text-slate-600" title={label}>{label}</span>
      <div className="h-4 flex-1 rounded bg-slate-100">
        <div className="h-4 rounded bg-indigo-500" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-14 text-right tabular-nums text-slate-500">{count} ({pct}%)</span>
    </div>
  );
}

function QuestionCard({ q }: { q: QuestionStats }) {
  return (
    <div className="rounded-lg border bg-white p-4">
      <div className="mb-2 flex items-baseline justify-between">
        <p className="font-medium text-slate-800">{q.headline}</p>
        <p className="text-xs text-slate-400">{q.answered} resposta(s) · {q.skipped} pulada(s)</p>
      </div>
      {q.distribution && (
        <div>
          {q.distribution.map((d) => (
            <Bar key={d.option} label={d.option} count={d.count} max={Math.max(...q.distribution!.map((x) => x.count), 1)} />
          ))}
        </div>
      )}
      {q.histogram && (
        <div>
          <p className="mb-1 text-sm text-slate-600">Média: <span className="font-semibold text-indigo-600">{q.average?.toFixed(2)}</span></p>
          {q.histogram.map((h) => (
            <Bar key={h.value} label={`Nota ${h.value}`} count={h.count} max={Math.max(...q.histogram!.map((x) => x.count), 1)} />
          ))}
        </div>
      )}
      {q.nps && (
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded bg-green-50 p-2"><p className="font-semibold text-green-700">{q.nps.promoters}</p><p className="text-xs text-green-600">promotores (9–10)</p></div>
          <div className="rounded bg-amber-50 p-2"><p className="font-semibold text-amber-700">{q.nps.passives}</p><p className="text-xs text-amber-600">passivos (7–8)</p></div>
          <div className="rounded bg-red-50 p-2"><p className="font-semibold text-red-700">{q.nps.detractors}</p><p className="text-xs text-red-600">detratores (0–6)</p></div>
          <div className="col-span-3 text-lg font-bold text-indigo-600">NPS: {q.nps.score}</div>
        </div>
      )}
      {!q.distribution && !q.histogram && !q.nps && q.type === "text" && (
        <p className="text-sm text-slate-500">Respostas de texto aberto — veja a lista completa de respostas.</p>
      )}
    </div>
  );
}

export function Results({ id }: { id: number }) {
  const [stats, setStats] = useState<SurveyStats | null>(null);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [live, setLive] = useState(false);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    api.getSurvey(id).then(setSurvey).catch(() => {});
    const load = () => api.stats(id).then(setStats).catch(() => {});
    load();
    const poll = setInterval(load, 5000);
    return () => clearInterval(poll);
  }, [id]);

  const toggleLive = () => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
      setLive(false);
      return;
    }
    const es = new EventSource(`/api/surveys/${id}/events`);
    es.onmessage = () => api.stats(id).then(setStats).catch(() => {});
    es.onerror = () => { es.close(); esRef.current = null; setLive(false); };
    esRef.current = es;
    setLive(true);
  };

  useEffect(() => () => esRef.current?.close(), []);

  if (!stats) return <p className="text-sm text-slate-500">carregando…</p>;
  const pct = (n: number) => `${Math.round(n * 100)}%`;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="text-sm text-indigo-600 hover:underline" onClick={() => navigate("/")}>← Dashboard</button>
        <h1 className="text-lg font-bold">{survey?.title ?? `Survey #${id}`}</h1>
        <button
          className={`ml-auto rounded px-3 py-1.5 text-sm ${live ? "bg-green-600 text-white" : "border hover:bg-slate-100"}`}
          onClick={toggleLive}
        >
          {live ? "● tempo real ativo" : "Ativar tempo real"}
        </button>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Visualizações", stats.views],
          ["Respostas", stats.responses],
          ["Conclusão", pct(stats.completionRate)],
          ["Taxa de resposta", pct(stats.responseRate)],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border bg-white p-4 text-center">
            <p className="text-2xl font-bold text-indigo-600">{value}</p>
            <p className="text-xs text-slate-500">{label}</p>
          </div>
        ))}
      </div>

      <div className="mb-6 space-y-2">
        {stats.timeline.map((t) => (
          <div key={t.date} className="flex items-center gap-2 text-xs">
            <span className="w-24 text-slate-500">{t.date}</span>
            <div className="h-3 flex-1 rounded bg-slate-100">
              <div className="h-3 rounded bg-emerald-500" style={{ width: `${Math.min(100, t.count * 10)}%` }} />
            </div>
            <span className="w-8 text-right text-slate-500">{t.count}</span>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        {stats.perQuestion.map((q) => <QuestionCard key={q.questionId} q={q} />)}
      </div>
    </div>
  );
}
