process.env.FB_DB_TYPE = "sqlite";
process.env.FB_SQLITE_PATH = ":memory:";

import supertest from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/main";
import type { Answer } from "@opinly/shared";

let app: any;
let ds: any;

beforeEach(async () => {
  const created = await createApp();
  app = created.app;
  ds = created.ds;
  return async () => {
    await ds.destroy();
  };
});

const textQ = { id: "q1", type: "text", headline: "Como podemos melhorar?", required: true };
const choiceQ = { id: "q2", type: "singleChoice", headline: "Qual seu plano?", required: false, options: ["Free", "Pro"] };
const ratingQ = { id: "q3", type: "rating", headline: "Nota do produto", required: false, scale: 5 };
const npsQ = { id: "q4", type: "nps", headline: "Recomendaria?", required: false };

async function createSurvey(questions = [textQ, choiceQ, ratingQ, npsQ]) {
  const res = await supertest(app).post("/api/surveys").send({ title: "Feedback beta", questions });
  return res.body;
}

async function publish(surveyId: number) {
  await supertest(app).post(`/api/surveys/${surveyId}/publish`);
}

describe("API de surveys", () => {
  it("cria survey com publicId e status DRAFT", async () => {
    const res = await supertest(app).post("/api/surveys").send({ title: "NPS mensal" });
    expect(res.status).toBe(201);
    expect(res.body.publicId).toMatch(/^[a-f0-9]{12}$/);
    expect(res.body.status).toBe("DRAFT");
  });

  it("lista, lê, atualiza e apaga", async () => {
    const s = await createSurvey();
    const list = await supertest(app).get("/api/surveys");
    expect(list.body).toHaveLength(1);
    const got = await supertest(app).get(`/api/surveys/${s.id}`);
    expect(got.body.title).toBe("Feedback beta");
    const upd = await supertest(app).put(`/api/surveys/${s.id}`).send({ title: "Feedback v2", accentColor: "#10b981" });
    expect(upd.body.title).toBe("Feedback v2");
    expect(upd.body.accentColor).toBe("#10b981");
    const del = await supertest(app).delete(`/api/surveys/${s.id}`);
    expect(del.status).toBe(204);
    expect((await supertest(app).get(`/api/surveys/${s.id}`)).status).toBe(404);
  });

  it("publish exige perguntas; DRAFT não aparece publicamente", async () => {
    const empty = await supertest(app).post("/api/surveys").send({ title: "vazio" });
    const fail = await supertest(app).post(`/api/surveys/${empty.body.id}/publish`);
    expect(fail.status).toBe(400);

    const s = await createSurvey();
    await supertest(app).get(`/api/public/s/${s.publicId}`).expect(404);
    await publish(s.id);
    const pub = await supertest(app).get(`/api/public/s/${s.publicId}?view=1`);
    expect(pub.status).toBe(200);
    expect(pub.body.views).toBe(1);
  });

  it("aceita resposta válida e marca completed; CLOSED recusa", async () => {
    const s = await createSurvey();
    await publish(s.id);
    const answers: Answer[] = [
      { questionId: "q1", value: "A UI está ótima" },
      { questionId: "q2", value: "Pro" },
      { questionId: "q3", value: 5 },
      { questionId: "q4", value: 9 },
    ];
    const ok = await supertest(app).post(`/api/public/s/${s.publicId}/responses`).send({ answers, startedAt: Date.now() - 5000 });
    expect(ok.status).toBe(201);
    expect(ok.body.meta.completed).toBe(true);
    expect(ok.body.durationMs).toBeGreaterThanOrEqual(4000);

    await supertest(app).post(`/api/surveys/${s.id}/close`);
    const closed = await supertest(app).post(`/api/public/s/${s.publicId}/responses`).send({ answers });
    expect(closed.status).toBe(404);
  });

  it("recusa respostas inválidas (required vazio, opção inexistente, rating fora da escala)", async () => {
    const s = await createSurvey();
    await publish(s.id);
    await supertest(app)
      .post(`/api/public/s/${s.publicId}/responses`)
      .send({ answers: [{ questionId: "q2", value: "Pro" }] })
      .expect(400);
    await supertest(app)
      .post(`/api/public/s/${s.publicId}/responses`)
      .send({ answers: [{ questionId: "q1", value: "ok" }, { questionId: "q2", value: "Enterprise" }] })
      .expect(400);
    await supertest(app)
      .post(`/api/public/s/${s.publicId}/responses`)
      .send({ answers: [{ questionId: "q1", value: "ok" }, { questionId: "q3", value: 9 }] })
      .expect(400);
  });

  it("stats: views, taxa de conclusão, distribuição, rating e NPS", async () => {
    const s = await createSurvey();
    await publish(s.id);
    await supertest(app).get(`/api/public/s/${s.publicId}?view=1`);
    await supertest(app).get(`/api/public/s/${s.publicId}?view=1`);
    await supertest(app).get(`/api/public/s/${s.publicId}?view=1`);
    await supertest(app).post(`/api/public/s/${s.publicId}/responses`).send({
      answers: [
        { questionId: "q1", value: "bom" },
        { questionId: "q2", value: "Pro" },
        { questionId: "q3", value: 4 },
        { questionId: "q4", value: 9 },
      ],
    });
    await supertest(app).post(`/api/public/s/${s.publicId}/responses`).send({
      answers: [
        { questionId: "q1", value: "ruim" },
        { questionId: "q2", value: "Free" },
        { questionId: "q3", value: 2 },
        { questionId: "q4", value: 3 },
      ],
    });
    const stats = await supertest(app).get(`/api/surveys/${s.id}/stats`);
    expect(stats.status).toBe(200);
    expect(stats.body.views).toBe(3);
    expect(stats.body.responses).toBe(2);
    expect(stats.body.completed).toBe(2);
    expect(stats.body.completionRate).toBe(1);
    expect(stats.body.responseRate).toBeCloseTo(2 / 3);
    const byId = Object.fromEntries(stats.body.perQuestion.map((q: any) => [q.questionId, q]));
    expect(byId.q2.distribution).toEqual([
      { option: "Free", count: 1 },
      { option: "Pro", count: 1 },
    ]);
    expect(byId.q3.average).toBe(3);
    expect(byId.q4.nps.score).toBe(0); // 1 promotor, 1 detrator
    expect(stats.body.timeline.length).toBeGreaterThan(0);
  });

  it("respostas listáveis por survey", async () => {
    const s = await createSurvey([textQ]);
    await publish(s.id);
    await supertest(app).post(`/api/public/s/${s.publicId}/responses`).send({ answers: [{ questionId: "q1", value: "x" }] });
    const list = await supertest(app).get(`/api/surveys/${s.id}/responses`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].answers[0].value).toBe("x");
  });

  it("SSE emite evento quando chega resposta nova", async () => {
    const server = await new Promise<import("node:http").Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    const s = await createSurvey([textQ]);
    await publish(s.id);
    try {
      const stream = await fetch(`http://127.0.0.1:${port}/api/surveys/${s.id}/events`);
      const reader = stream.body!.getReader();
      const decoder = new TextDecoder();
      let received = "";
      const readPromise = (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          received += decoder.decode(value, { stream: true });
          if (received.includes('"type":"response"')) break;
        }
      })();
      await supertest(app).post(`/api/public/s/${s.publicId}/responses`).send({ answers: [{ questionId: "q1", value: "oi" }] });
      await Promise.race([readPromise, new Promise((_, rej) => setTimeout(() => rej(new Error("SSE timeout")), 5000))]);
      expect(received).toContain('"type":"connected"');
      expect(received).toContain('"type":"response"');
      reader.cancel().catch(() => {});
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
