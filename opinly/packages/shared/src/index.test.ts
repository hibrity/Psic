import { describe, expect, it } from "vitest";
import { computeStats, newId, validateAnswers, type Answer, type Survey, type SurveyQuestion, type SurveyResponse } from "./index";

const q = (over: Partial<SurveyQuestion> = {}): SurveyQuestion => ({
  id: "q1", type: "text", headline: "Pergunta", required: false, ...over,
});

describe("validateAnswers", () => {
  it("aceita texto opcional vazio e exige quando required", () => {
    expect(validateAnswers([q()], [])).toEqual({ ok: true });
    expect(validateAnswers([q({ required: true })], [])).toMatchObject({ ok: false });
    expect(validateAnswers([q({ required: true })], [{ questionId: "q1", value: "oi" }])).toEqual({ ok: true });
  });

  it("singleChoice: só aceita opções existentes", () => {
    const s = [q({ id: "c", type: "singleChoice", options: ["A", "B"], required: true })];
    expect(validateAnswers(s, [{ questionId: "c", value: "A" }])).toEqual({ ok: true });
    expect(validateAnswers(s, [{ questionId: "c", value: "Z" }])).toMatchObject({ ok: false });
    expect(validateAnswers(s, [{ questionId: "c", value: "" }])).toMatchObject({ ok: false });
  });

  it("multiChoice: lista válida e required exige pelo menos 1", () => {
    const s = [q({ id: "m", type: "multiChoice", options: ["A", "B"] })];
    expect(validateAnswers(s, [{ questionId: "m", value: ["A", "B"] }])).toEqual({ ok: true });
    expect(validateAnswers(s, [{ questionId: "m", value: [] }])).toEqual({ ok: true });
    expect(validateAnswers(s, [{ questionId: "m", value: ["X"] }])).toMatchObject({ ok: false });
    expect(validateAnswers(s, [{ questionId: "m", value: "A" }])).toMatchObject({ ok: false });
  });

  it("rating: 1..scale inteiro", () => {
    const s = [q({ id: "r", type: "rating", scale: 5 })];
    expect(validateAnswers(s, [{ questionId: "r", value: 5 }])).toEqual({ ok: true });
    expect(validateAnswers(s, [{ questionId: "r", value: 6 }])).toMatchObject({ ok: false });
    expect(validateAnswers(s, [{ questionId: "r", value: 0 }])).toMatchObject({ ok: false });
    expect(validateAnswers(s, [{ questionId: "r", value: 2.5 }])).toMatchObject({ ok: false });
  });

  it("nps: 0..10", () => {
    const s = [q({ id: "n", type: "nps" })];
    expect(validateAnswers(s, [{ questionId: "n", value: 0 }])).toEqual({ ok: true });
    expect(validateAnswers(s, [{ questionId: "n", value: 10 }])).toEqual({ ok: true });
    expect(validateAnswers(s, [{ questionId: "n", value: 11 }])).toMatchObject({ ok: false });
  });

  it("rejeita pergunta inexistente e duplicada", () => {
    expect(validateAnswers([q()], [{ questionId: "x", value: "a" }])).toMatchObject({ ok: false });
    const dup: Answer[] = [
      { questionId: "q1", value: "a" },
      { questionId: "q1", value: "b" },
    ];
    expect(validateAnswers([q()], dup)).toMatchObject({ ok: false });
  });
});

const surveyOf = (questions: SurveyQuestion[], views = 100): Survey => ({
  id: 1, publicId: "pub1", title: "T", description: null, status: "PUBLISHED",
  questions, welcomeMessage: null, thankYouMessage: "obrigado", accentColor: "#000",
  views, createdAt: "2025-01-01T00:00:00Z", publishedAt: null,
});

const resp = (answers: Answer[], completed = true, at = "2025-03-01T10:00:00Z"): SurveyResponse => ({
  id: Math.random(), surveyId: 1, answers, meta: { userAgent: null, completed },
  submittedAt: at, durationMs: 5000,
});

describe("computeStats", () => {
  const questions = [
    q({ id: "c", type: "singleChoice", options: ["A", "B"] }),
    q({ id: "r", type: "rating", scale: 5 }),
    q({ id: "n", type: "nps" }),
  ];

  it("taxa de resposta e conclusão", () => {
    const responses = [
      resp([{ questionId: "c", value: "A" }, { questionId: "r", value: 5 }, { questionId: "n", value: 10 }]),
      resp([{ questionId: "c", value: "B" }, { questionId: "r", value: 1 }, { questionId: "n", value: 3 }], false),
    ];
    const s = computeStats(surveyOf(questions), responses);
    expect(s.views).toBe(100);
    expect(s.responses).toBe(2);
    expect(s.completed).toBe(1);
    expect(s.completionRate).toBe(0.5);
    expect(s.responseRate).toBe(0.02);
  });

  it("distribuição de escolha, média de rating e NPS", () => {
    const responses = [
      resp([{ questionId: "c", value: "A" }, { questionId: "r", value: 5 }, { questionId: "n", value: 9 }]),
      resp([{ questionId: "c", value: "A" }, { questionId: "r", value: 3 }, { questionId: "n", value: 7 }]),
      resp([{ questionId: "c", value: "B" }, { questionId: "r", value: 1 }, { questionId: "n", value: 2 }]),
    ];
    const s = computeStats(surveyOf(questions), responses);
    const [choice, rating, nps] = s.perQuestion;
    expect(choice.distribution).toEqual([{ option: "A", count: 2 }, { option: "B", count: 1 }]);
    expect(rating.average).toBe(3);
    expect(rating.histogram?.find((h) => h.value === 1)?.count).toBe(1);
    expect(nps.nps).toEqual({ promoters: 1, passives: 1, detractors: 1, score: 0 });
  });

  it("respostas vazias contam como skipped, não answered", () => {
    const responses = [
      resp([{ questionId: "c", value: "" }, { questionId: "r", value: 4 }, { questionId: "n", value: 8 }]),
    ];
    const s = computeStats(surveyOf(questions), responses);
    expect(s.perQuestion[0].answered).toBe(0);
    expect(s.perQuestion[0].skipped).toBe(1);
  });

  it("timeline agrupa por dia", () => {
    const responses = [
      resp([], true, "2025-03-01T10:00:00Z"),
      resp([], true, "2025-03-01T11:00:00Z"),
      resp([], true, "2025-03-02T09:00:00Z"),
    ];
    const s = computeStats(surveyOf(questions), responses);
    expect(s.timeline).toEqual([
      { date: "2025-03-01", count: 2 },
      { date: "2025-03-02", count: 1 },
    ]);
  });

  it("survey sem respostas não divide por zero", () => {
    const s = computeStats(surveyOf(questions, 0), []);
    expect(s.responseRate).toBe(0);
    expect(s.completionRate).toBe(0);
  });
});

describe("newId", () => {
  it("gera ids únicos", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()));
    expect(ids.size).toBe(200);
  });
});
