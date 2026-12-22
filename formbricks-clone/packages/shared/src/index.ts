/** Tipos e utilitários compartilhados — Formbricks Clone. */

export type QuestionType = "text" | "singleChoice" | "multiChoice" | "rating" | "nps";

export interface SurveyQuestion {
  id: string;
  type: QuestionType;
  headline: string;
  required: boolean;
  /** singleChoice/multiChoice */
  options?: string[];
  /** rating: escala máxima (5 ou 10); nps: 0..10 */
  scale?: number;
}

export interface Survey {
  id: number;
  publicId: string;
  title: string;
  description: string | null;
  status: "DRAFT" | "PUBLISHED" | "CLOSED";
  questions: SurveyQuestion[];
  welcomeMessage: string | null;
  thankYouMessage: string;
  accentColor: string;
  views: number;
  createdAt: string;
  publishedAt: string | null;
}

export interface Answer {
  questionId: string;
  value: string | number | string[];
}

export interface SurveyResponse {
  id: number;
  surveyId: number;
  answers: Answer[];
  meta: { userAgent: string | null; completed: boolean };
  submittedAt: string;
  durationMs: number | null;
}

/** Contadores agregados por pergunta — idioma-agnóstico, pronto para UI/gráfico. */
export interface QuestionStats {
  questionId: string;
  headline: string;
  type: QuestionType;
  answered: number;
  skipped: number;
  /** singleChoice/multiChoice: contagem por opção */
  distribution?: { option: string; count: number }[];
  /** rating: média e histograma 1..scale */
  average?: number;
  histogram?: { value: number; count: number }[];
  /** nps: promotores/passivos/detratores e NPS score (-100..100) */
  nps?: { promoters: number; passives: number; detractors: number; score: number };
}

export interface SurveyStats {
  views: number;
  responses: number;
  completed: number;
  completionRate: number;
  responseRate: number;
  perQuestion: QuestionStats[];
  timeline: { date: string; count: number }[];
}

export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "").slice(0, 16);
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** Valida respostas contra o survey: exigidas presentes, tipos e valores plausíveis. */
export function validateAnswers(
  questions: SurveyQuestion[],
  answers: Answer[]
): { ok: true } | { ok: false; error: string } {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  for (const a of answers) {
    const q = byId.get(a.questionId);
    if (!q) return { ok: false, error: `pergunta inexistente: ${a.questionId}` };
    if (seen.has(a.questionId)) return { ok: false, error: `pergunta duplicada: ${a.questionId}` };
    seen.add(a.questionId);
    switch (q.type) {
      case "text":
        if (typeof a.value !== "string" || a.value.trim().length === 0) {
          if (q.required) return { ok: false, error: `resposta obrigatória: ${q.headline}` };
        } else if (a.value.length > 5000) {
          return { ok: false, error: "resposta de texto muito longa (máx. 5000)" };
        }
        break;
      case "singleChoice": {
        const opts = q.options ?? [];
        if (typeof a.value !== "string" || (!opts.includes(a.value) && a.value !== "")) {
          return { ok: false, error: `opção inválida em: ${q.headline}` };
        }
        if (q.required && a.value === "") return { ok: false, error: `resposta obrigatória: ${q.headline}` };
        break;
      }
      case "multiChoice": {
        if (!Array.isArray(a.value)) return { ok: false, error: `resposta deve ser lista em: ${q.headline}` };
        const opts = q.options ?? [];
        if (a.value.some((v) => !opts.includes(v))) {
          return { ok: false, error: `opção inválida em: ${q.headline}` };
        }
        if (q.required && a.value.length === 0) return { ok: false, error: `resposta obrigatória: ${q.headline}` };
        break;
      }
      case "rating": {
        const scale = q.scale ?? 5;
        const n = Number(a.value);
        if (!Number.isInteger(n) || n < 1 || n > scale) {
          return { ok: false, error: `nota deve ser 1..${scale} em: ${q.headline}` };
        }
        break;
      }
      case "nps": {
        const n = Number(a.value);
        if (!Number.isInteger(n) || n < 0 || n > 10) {
          return { ok: false, error: `NPS deve ser 0..10 em: ${q.headline}` };
        }
        break;
      }
    }
  }
  for (const q of questions) {
    if (q.required && !seen.has(q.id)) {
      // respostas parciais são permitidas só se nada foi enviado? Não: exigidas devem vir
      if (answers.length > 0 || questions.every((x) => x.required)) {
        return { ok: false, error: `resposta obrigatória: ${q.headline}` };
      }
    }
  }
  return { ok: true };
}

/** Motor de analytics puro — usado pelo servidor e pelo dashboard. */
export function computeStats(survey: Survey, responses: SurveyResponse[]): SurveyStats {
  const views = survey.views ?? 0;
  const completed = responses.filter((r) => r.meta.completed).length;
  const perQuestion: QuestionStats[] = survey.questions.map((q) => {
    const given = responses
      .map((r) => r.answers.find((a) => a.questionId === q.id))
      .filter((a): a is Answer => a != null && !isEmptyAnswer(a));
    const stats: QuestionStats = {
      questionId: q.id,
      headline: q.headline,
      type: q.type,
      answered: given.length,
      skipped: responses.length - given.length,
    };
    if (q.type === "singleChoice" || q.type === "multiChoice") {
      const counts = new Map<string, number>();
      for (const a of given) {
        const values = Array.isArray(a.value) ? a.value : [a.value as string];
        for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
      }
      stats.distribution = (q.options ?? [])
        .map((option) => ({ option, count: counts.get(option) ?? 0 }));
    }
    if (q.type === "rating") {
      const scale = q.scale ?? 5;
      const hist = new Map<number, number>();
      let sum = 0;
      for (const a of given) {
        const n = Number(a.value);
        hist.set(n, (hist.get(n) ?? 0) + 1);
        sum += n;
      }
      stats.histogram = Array.from({ length: scale }, (_, i) => ({ value: i + 1, count: hist.get(i + 1) ?? 0 }));
      stats.average = given.length === 0 ? 0 : Number((sum / given.length).toFixed(2));
    }
    if (q.type === "nps") {
      let promoters = 0, passives = 0, detractors = 0;
      for (const a of given) {
        const n = Number(a.value);
        if (n >= 9) promoters++;
        else if (n >= 7) passives++;
        else detractors++;
      }
      const total = promoters + passives + detractors;
      stats.nps = {
        promoters, passives, detractors,
        score: total === 0 ? 0 : Math.round(((promoters - detractors) / total) * 100),
      };
    }
    return stats;
  });

  const byDay = new Map<string, number>();
  for (const r of responses) {
    const day = (r.submittedAt ?? "").slice(0, 10);
    if (day) byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  return {
    views,
    responses: responses.length,
    completed,
    completionRate: responses.length === 0 ? 0 : Number((completed / responses.length).toFixed(2)),
    responseRate: views === 0 ? 0 : Number((responses.length / views).toFixed(2)),
    perQuestion,
    timeline: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count })),
  };
}

function isEmptyAnswer(a: Answer): boolean {
  if (typeof a.value === "string") return a.value.trim() === "";
  if (Array.isArray(a.value)) return a.value.length === 0;
  return false;
}
