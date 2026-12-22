import { useEffect, useRef, useState } from "react";
import { newId, type QuestionType, type Survey, type SurveyQuestion } from "@opinly/shared";
import { api } from "../api";
import { navigate } from "../router";

const PALETTE: { type: QuestionType; label: string }[] = [
  { type: "text", label: "Texto" },
  { type: "singleChoice", label: "Escolha única" },
  { type: "multiChoice", label: "Múltipla escolha" },
  { type: "rating", label: "Nota (1–5)" },
  { type: "nps", label: "NPS (0–10)" },
];

const typeLabel = (t: QuestionType) => PALETTE.find((p) => p.type === t)?.label ?? t;

export function Builder({ id }: { id: number }) {
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const dragIndex = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => {
    api.getSurvey(id).then(setSurvey).catch((e) => setError(String(e.message ?? e)));
  }, [id]);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!survey) return <p className="text-sm text-slate-500">carregando…</p>;

  const save = async (patch: Partial<Survey>) => {
    try {
      setSurvey(await api.updateSurvey(id, patch));
    } catch (e: any) {
      setError(String(e.message ?? e));
    }
  };

  const addQuestion = (type: QuestionType) => {
    const q: SurveyQuestion = {
      id: newId(),
      type,
      headline: `Nova pergunta ${survey.questions.length + 1}`,
      required: false,
      ...(type === "singleChoice" || type === "multiChoice" ? { options: ["Opção 1", "Opção 2"] } : {}),
      ...(type === "rating" ? { scale: 5 } : {}),
    };
    void save({ questions: [...survey.questions, q] });
    setSelected(q.id);
  };

  const updateQuestion = (qid: string, patch: Partial<SurveyQuestion>) => {
    void save({ questions: survey.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)) });
  };

  const removeQuestion = (qid: string) => {
    void save({ questions: survey.questions.filter((q) => q.id !== qid) });
    if (selected === qid) setSelected(null);
  };

  const reorder = (from: number, to: number) => {
    if (from === to) return;
    const qs = [...survey.questions];
    const [moved] = qs.splice(from, 1);
    qs.splice(to, 0, moved);
    void save({ questions: qs });
  };

  const sel = survey.questions.find((q) => q.id === selected) ?? null;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="text-sm text-indigo-600 hover:underline" onClick={() => navigate("/")}>← Dashboard</button>
        <input
          className="min-w-64 flex-1 rounded border border-slate-300 px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none"
          value={survey.title}
          onChange={(e) => void save({ title: e.target.value })}
        />
        <input
          className="w-10 rounded border border-slate-300 px-1 py-2 text-sm"
          value={survey.accentColor}
          onChange={(e) => void save({ accentColor: e.target.value })}
        />
        {survey.status === "DRAFT" && (
          <button
            className="rounded bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
            onClick={async () => {
              try {
                setSurvey(await api.publish(id));
              } catch (e: any) {
                setError(String(e.message ?? e));
              }
            }}
          >
            Publicar
          </button>
        )}
        {survey.status === "PUBLISHED" && (
          <>
            <a className="rounded bg-indigo-50 px-3 py-2 text-sm text-indigo-700 hover:bg-indigo-100" href={`/s/${survey.publicId}`} target="_blank" rel="noreferrer">
              Abrir /s/{survey.publicId}
            </a>
            <button className="rounded border px-3 py-2 text-sm hover:bg-slate-100" onClick={async () => setSurvey(await api.close(id))}>
              Encerrar
            </button>
          </>
        )}
        {survey.status === "PUBLISHED" && (
          <button className="rounded border px-3 py-2 text-sm hover:bg-slate-100" onClick={() => navigate(`/results/${id}`)}>Resultados</button>
        )}
      </div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}

      <div className="grid gap-4 md:grid-cols-[1fr_320px]">
        <section>
          <ul className="space-y-2">
            {survey.questions.map((q, i) => (
              <li
                key={q.id}
                draggable
                onDragStart={() => { dragIndex.current = i; }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(i); }}
                onDragLeave={() => setDragOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(null);
                  if (dragIndex.current !== null) reorder(dragIndex.current, i);
                  dragIndex.current = null;
                }}
                className={`cursor-grab rounded-lg border bg-white p-3 ${dragOver === i ? "border-indigo-400 ring-2 ring-indigo-200" : ""} ${selected === q.id ? "ring-2 ring-indigo-400" : ""}`}
                onClick={() => setSelected(q.id)}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-400">
                      {i + 1}. {typeLabel(q.type)} {q.required && <span className="text-red-400">· obrigatória</span>}
                    </p>
                    <p className="font-medium text-slate-800">{q.headline}</p>
                    {q.options && <p className="text-xs text-slate-500">{q.options.join(" · ")}</p>}
                  </div>
                  <span className="text-slate-300" title="arraste para reordenar">⠿</span>
                </div>
              </li>
            ))}
          </ul>
          {survey.questions.length === 0 && (
            <p className="rounded border border-dashed p-6 text-center text-sm text-slate-500">
              Adicione perguntas pela paleta →
            </p>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-lg border bg-white p-3">
            <p className="mb-2 text-xs font-semibold uppercase text-slate-500">Adicionar pergunta</p>
            <div className="grid grid-cols-2 gap-2">
              {PALETTE.map((p) => (
                <button
                  key={p.type}
                  className="rounded border px-2 py-1.5 text-xs hover:bg-indigo-50 hover:text-indigo-700"
                  onClick={() => addQuestion(p.type)}
                >
                  + {p.label}
                </button>
              ))}
            </div>
          </div>

          {sel && (
            <div className="rounded-lg border bg-white p-3">
              <p className="mb-2 text-xs font-semibold uppercase text-slate-500">Editar pergunta</p>
              <input
                className="mb-2 w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
                value={sel.headline}
                onChange={(e) => updateQuestion(sel.id, { headline: e.target.value })}
              />
              <label className="mb-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={sel.required} onChange={(e) => updateQuestion(sel.id, { required: e.target.checked })} />
                Obrigatória
              </label>
              {(sel.type === "singleChoice" || sel.type === "multiChoice") && (
                <div className="mb-2">
                  <p className="mb-1 text-xs text-slate-500">Opções:</p>
                  {(sel.options ?? []).map((opt, oi) => (
                    <div key={oi} className="mb-1 flex gap-1">
                      <input
                        className="flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
                        value={opt}
                        onChange={(e) => {
                          const options = [...(sel.options ?? [])];
                          options[oi] = e.target.value;
                          updateQuestion(sel.id, { options });
                        }}
                      />
                      <button
                        className="px-2 text-red-400 hover:text-red-600"
                        onClick={() => updateQuestion(sel.id, { options: (sel.options ?? []).filter((_, x) => x !== oi) })}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button className="text-xs text-indigo-600 hover:underline" onClick={() => updateQuestion(sel.id, { options: [...(sel.options ?? []), `Opção ${(sel.options?.length ?? 0) + 1}`] })}>
                    + opção
                  </button>
                </div>
              )}
              {sel.type === "rating" && (
                <label className="mb-2 block text-sm">
                  Escala máxima:
                  <select className="ml-2 rounded border border-slate-300 px-2 py-1" value={sel.scale ?? 5} onChange={(e) => updateQuestion(sel.id, { scale: Number(e.target.value) })}>
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                  </select>
                </label>
              )}
              <button className="text-xs text-red-600 hover:underline" onClick={() => removeQuestion(sel.id)}>
                Apagar pergunta
              </button>
            </div>
          )}

          <div className="rounded-lg border bg-white p-3">
            <p className="mb-2 text-xs font-semibold uppercase text-slate-500">Mensagens</p>
            <input
              className="mb-2 w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
              placeholder="Mensagem de boas-vindas"
              value={survey.welcomeMessage ?? ""}
              onChange={(e) => void save({ welcomeMessage: e.target.value || null })}
            />
            <input
              className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
              placeholder="Mensagem de agradecimento"
              value={survey.thankYouMessage}
              onChange={(e) => void save({ thankYouMessage: e.target.value })}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
