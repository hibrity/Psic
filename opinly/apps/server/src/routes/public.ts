import { Router, type Request, type Response } from "express";
import type { DataSource } from "typeorm";
import { validateAnswers, type Answer } from "@opinly/shared";
import { SurveyEntity, toSurveyJson } from "../entities/survey.entity";
import { SurveyResponseEntity, toResponseJson } from "../entities/response.entity";
import { emitResponse } from "../lib/events";

export function publicRouter(ds: DataSource): Router {
  const r = Router();
  const surveys = ds.getRepository(SurveyEntity);
  const responses = ds.getRepository(SurveyResponseEntity);

  r.get("/s/:publicId", async (req: Request, res: Response) => {
    const survey = await surveys.findOneBy({ publicId: String(req.params.publicId) });
    if (!survey || survey.status !== "PUBLISHED") {
      return res.status(404).json({ error: "survey indisponível" });
    }
    if (req.query.view === "1") {
      await surveys.increment({ id: survey.id }, "views", 1);
      survey.views += 1;
    }
    res.json(toSurveyJson(survey));
  });

  r.post("/s/:publicId/responses", async (req: Request, res: Response) => {
    const survey = await surveys.findOneBy({ publicId: String(req.params.publicId) });
    if (!survey || survey.status !== "PUBLISHED") {
      return res.status(404).json({ error: "survey indisponível" });
    }
    const answers: Answer[] = Array.isArray(req.body?.answers) ? req.body.answers : [];
    const verdict = validateAnswers(survey.questions, answers);
    if (!verdict.ok) return res.status(400).json({ error: verdict.error });

    const startedAt = typeof req.body?.startedAt === "number" ? req.body.startedAt : null;
    const completed = survey.questions.every((q) => {
      const a = answers.find((x) => x.questionId === q.id);
      if (!a) return false;
      if (Array.isArray(a.value)) return a.value.length > 0;
      if (typeof a.value === "string") return a.value.trim().length > 0;
      return true;
    });

    const response = responses.create({
      surveyId: survey.id,
      answers,
      meta: { userAgent: req.header("user-agent") ?? null, completed },
      submittedAt: new Date(),
      durationMs: startedAt ? Math.max(0, Date.now() - startedAt) : null,
    });
    await responses.save(response);
    emitResponse(survey.id);
    res.status(201).json(toResponseJson(response));
  });

  return r;
}
