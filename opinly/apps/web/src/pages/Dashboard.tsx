import { useEffect, useState } from "react";
import type { Survey } from "@opinly/shared";
import { api } from "../api";
import { navigate } from "../router";

export function Dashboard() {
  const [surveys, setSurveys] = useState<Survey[] | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  const reload = () => api.listSurveys().then(setSurveys).catch((e) => setError(String(e.message ?? e)));
  useEffect(() => { void reload(); }, []);

  const create = async () => {
    setError(null);
    try {
      const s = await api.createSurvey(title.trim() || "Novo survey");
      navigate(`/builder/${s.id}`);
    } catch (e: any) {
      setError(String(e.message ?? e));
    }
  };

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          placeholder="Título do novo survey"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void create()}
        />
        <button className="rounded bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700" onClick={() => void create()}>
          Criar survey
        </button>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>

      {surveys === null && <p className="text-sm text-slate-500">carregando…</p>}
      {surveys?.length === 0 && <p className="text-sm text-slate-500">Nenhum survey ainda — crie o primeiro acima.</p>}
      <ul className="space-y-2">
        {surveys?.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-4">
            <div>
              <p className="font-medium text-slate-900">{s.title}</p>
              <p className="text-xs text-slate-500">
                {s.questions.length} pergunta(s) · {s.views} visualização(ões) ·{" "}
                <span className={s.status === "PUBLISHED" ? "text-green-600" : s.status === "CLOSED" ? "text-red-500" : "text-amber-600"}>
                  {s.status}
                </span>
              </p>
            </div>
            <div className="flex gap-2 text-sm">
              <button className="rounded border px-3 py-1.5 hover:bg-slate-100" onClick={() => navigate(`/builder/${s.id}`)}>Editar</button>
              <button className="rounded border px-3 py-1.5 hover:bg-slate-100" onClick={() => navigate(`/results/${s.id}`)}>Resultados</button>
              <button className="rounded border px-3 py-1.5 hover:bg-slate-100" onClick={() => navigate(`/embed/${s.id}`)}>Embed</button>
              {s.status === "PUBLISHED" && (
                <a className="rounded bg-indigo-50 px-3 py-1.5 text-indigo-700 hover:bg-indigo-100" href={`/s/${s.publicId}`} target="_blank" rel="noreferrer">
                  Abrir link
                </a>
              )}
              <button
                className="rounded border border-red-200 px-3 py-1.5 text-red-600 hover:bg-red-50"
                onClick={async () => { await api.remove(s.id); void reload(); }}
              >
                Apagar
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
