import { useEffect, useMemo, useState, type ReactNode } from "react";
import { validateAnswers, type Answer, type Survey } from "@opinly/shared";
import { api } from "../api";

export function Renderer({ publicId, embedded }: { publicId: string; embedded: boolean }) {
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(-1); // -1 = boas-vindas
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [done, setDone] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const startedAt = useMemo(() => Date.now(), []);

  useEffect(() => {
    api.getPublicSurvey(publicId).then(setSurvey).catch((e) => setError(String(e.message ?? e)));
  }, [publicId]);

  if (error) {
    return <div className="flex min-h-screen items-center justify-center p-6 text-center text-slate-600">{error}</div>;
  }
  if (!survey) return <div className="flex min-h-screen items-center justify-center text-slate-400">carregando…</div>;

  const accent = survey.accentColor || "#6366f1";
  const q = step >= 0 ? survey.questions[step] : null;
  const answerFor = (qid: string) => answers.find((a) => a.questionId === qid);
  const setAnswer = (value: Answer["value"]) => {
    const a = { questionId: q!.id, value };
    setAnswers((prev) => [...prev.filter((x) => x.questionId !== q!.id), a]);
  };

  const next = async () => {
    const current = q!;
    const given = answerFor(current.id);
    if (current.required && (given == null || (typeof given.value === "string" && given.value.trim() === "") || (Array.isArray(given.value) && given.value.length === 0))) {
      setSubmitError("Esta pergunta é obrigatória.");
      return;
    }
    setSubmitError(null);
    if (step + 1 < survey.questions.length) {
      setStep(step + 1);
      return;
    }
    const filled = answers.filter((a) => (Array.isArray(a.value) ? a.value.length > 0 : typeof a.value === "string" ? a.value.trim() !== "" : true));
    const verdict = validateAnswers(survey.questions, filled);
    if (!verdict.ok) {
      setSubmitError(verdict.error);
      return;
    }
    try {
      await api.submitResponse(publicId, filled, startedAt);
      setDone(true);
    } catch (e: any) {
      setSubmitError(String(e.message ?? e));
    }
  };

  if (done) {
    return (
      <Shell embedded={embedded} accent={accent}>
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full text-2xl text-white" style={{ background: accent }}>✓</div>
          <p className="text-lg font-medium text-slate-800">{survey.thankYouMessage}</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell embedded={embedded} accent={accent}>
      {step === -1 ? (
        <div className="text-center">
          <h1 className="mb-2 text-2xl font-bold text-slate-900">{survey.title}</h1>
          {survey.description && <p className="mb-6 text-slate-600">{survey.description}</p>}
          {survey.welcomeMessage && <p className="mb-6 text-sm text-slate-500">{survey.welcomeMessage}</p>}
          <button className="rounded px-6 py-2.5 font-medium text-white" style={{ background: accent }} onClick={() => setStep(0)}>
            Começar
          </button>
          <p className="mt-6 text-xs text-slate-400">{survey.questions.length} pergunta(s) · leva menos de 1 minuto</p>
        </div>
      ) : (
        <div>
          <div className="mb-6 h-1 w-full rounded bg-slate-100">
            <div className="h-1 rounded transition-all" style={{ width: `${((step + 1) / survey.questions.length) * 100}%`, background: accent }} />
          </div>
          <p className="mb-1 text-xs uppercase tracking-wide text-slate-400">
            Pergunta {step + 1} de {survey.questions.length} {q!.required && <span className="text-red-400">· obrigatória</span>}
          </p>
          <h2 className="mb-4 text-xl font-semibold text-slate-900">{q!.headline}</h2>

          {q!.type === "text" && (
            <textarea
              autoFocus
              className="w-full rounded border border-slate-300 p-3 text-sm focus:outline-none"
              style={{ borderColor: accent }}
              rows={4}
              value={(answerFor(q!.id)?.value as string) ?? ""}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Digite sua resposta…"
            />
          )}

          {(q!.type === "singleChoice" || q!.type === "multiChoice") && (
            <div className="space-y-2">
              {(q!.options ?? []).map((opt) => {
                const current = answerFor(q!.id)?.value;
                const checked = q!.type === "singleChoice" ? current === opt : Array.isArray(current) && current.includes(opt);
                return (
                  <label
                    key={opt}
                    className={`block cursor-pointer rounded border p-3 text-sm ${checked ? "border-transparent text-white" : "border-slate-300 hover:border-slate-400"}`}
                    style={checked ? { background: accent } : {}}
                  >
                    <input
                      type={q!.type === "singleChoice" ? "radio" : "checkbox"}
                      className="mr-2"
                      name={q!.id}
                      checked={checked}
                      onChange={() => {
                        if (q!.type === "singleChoice") setAnswer(opt);
                        else {
                          const list = Array.isArray(current) ? [...current] : [];
                          const i = list.indexOf(opt);
                          if (i >= 0) list.splice(i, 1);
                          else list.push(opt);
                          setAnswer(list);
                        }
                      }}
                    />
                    {opt}
                  </label>
                );
              })}
            </div>
          )}

          {q!.type === "rating" && (
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: q!.scale ?? 5 }, (_, i) => i + 1).map((n) => {
                const checked = answerFor(q!.id)?.value === n;
                return (
                  <button
                    key={n}
                    className={`h-11 w-11 rounded-full border text-sm font-medium ${checked ? "border-transparent text-white" : "border-slate-300 hover:border-slate-400"}`}
                    style={checked ? { background: accent } : {}}
                    onClick={() => setAnswer(n)}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
          )}

          {q!.type === "nps" && (
            <div>
              <div className="mb-1 flex justify-between text-xs text-slate-400"><span>Pouco provável</span><span>Muito provável</span></div>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: 11 }, (_, i) => i).map((n) => {
                  const checked = answerFor(q!.id)?.value === n;
                  const color = n <= 6 ? "#ef4444" : n <= 8 ? "#f59e0b" : "#10b981";
                  return (
                    <button
                      key={n}
                      className={`h-10 w-10 rounded border text-sm font-medium ${checked ? "border-transparent text-white" : "border-slate-300 hover:border-slate-400"}`}
                      style={checked ? { background: color } : {}}
                      onClick={() => setAnswer(n)}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {submitError && <p className="mt-3 text-sm text-red-600">{submitError}</p>}

          <div className="mt-6 flex justify-between">
            <button className="text-sm text-slate-500 hover:underline" onClick={() => setStep(Math.max(-1, step - 1))} disabled={step === 0 && false}>
              ← Voltar
            </button>
            <button className="rounded px-6 py-2 font-medium text-white" style={{ background: accent }} onClick={() => void next()}>
              {step + 1 === survey.questions.length ? "Enviar" : "Próxima →"}
            </button>
          </div>
        </div>
      )}
    </Shell>
  );
}

function Shell({ children, embedded, accent }: { children: ReactNode; embedded: boolean; accent: string }) {
  return (
    <div className={embedded ? "min-h-screen p-4" : "flex min-h-screen items-center justify-center p-6"}>
      <div className={`w-full ${embedded ? "" : "max-w-lg rounded-2xl border bg-white p-8 shadow-sm"}`}>
        <div className="mb-4 h-1 w-12 rounded" style={{ background: accent }} />
        {children}
      </div>
    </div>
  );
}
