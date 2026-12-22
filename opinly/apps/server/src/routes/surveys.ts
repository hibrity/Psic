import { Router, type Request, type Response } from "express";
import type { DataSource } from "typeorm";
import { randomBytes } from "node:crypto";
import type { SurveyQuestion } from "@opinly/shared";
import { SurveyEntity, toSurveyJson } from "../entities/survey.entity";
import { requireAdmin } from "../lib/auth";

export function surveysRouter(ds: DataSource): Router {
  const r = Router();
  const repo = ds.getRepository(SurveyEntity);

  const newPublicId = () => randomBytes(6).toString("hex");

  r.use("/", requireAdmin);

  r.get("/", async (_req: Request, res: Response) => {
    const all = await repo.find({ order: { createdAt: "DESC" } });
    res.json(all.map(toSurveyJson));
  });

  r.post("/", async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const questions: SurveyQuestion[] = Array.isArray(body.questions) ? body.questions : [];
    const survey = repo.create({
      publicId: newPublicId(),
      title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : "Novo survey",
      description: typeof body.description === "string" ? body.description : null,
      status: "DRAFT",
      questions,
      welcomeMessage: typeof body.welcomeMessage === "string" ? body.welcomeMessage : null,
      thankYouMessage: typeof body.thankYouMessage === "string" ? body.thankYouMessage : "Obrigado pela sua resposta!",
      accentColor: typeof body.accentColor === "string" ? body.accentColor : "#6366f1",
      createdAt: new Date(),
    });
    await repo.save(survey);
    res.status(201).json(toSurveyJson(survey));
  });

  r.get("/:id", async (req: Request, res: Response) => {
    const survey = await repo.findOneByOrFail({ id: Number(req.params.id) }).catch(() => null);
    if (!survey) return res.status(404).json({ error: "survey não encontrado" });
    res.json(toSurveyJson(survey));
  });

  r.put("/:id", async (req: Request, res: Response) => {
    const survey = await repo.findOneByOrFail({ id: Number(req.params.id) }).catch(() => null);
    if (!survey) return res.status(404).json({ error: "survey não encontrado" });
    const b = req.body ?? {};
    if (typeof b.title === "string") survey.title = b.title;
    if (typeof b.description === "string" || b.description === null) survey.description = b.description;
    if (Array.isArray(b.questions)) survey.questions = b.questions;
    if (typeof b.welcomeMessage === "string" || b.welcomeMessage === null) survey.welcomeMessage = b.welcomeMessage;
    if (typeof b.thankYouMessage === "string") survey.thankYouMessage = b.thankYouMessage;
    if (typeof b.accentColor === "string") survey.accentColor = b.accentColor;
    await repo.save(survey);
    res.json(toSurveyJson(survey));
  });

  r.post("/:id/publish", async (req: Request, res: Response) => {
    const survey = await repo.findOneByOrFail({ id: Number(req.params.id) }).catch(() => null);
    if (!survey) return res.status(404).json({ error: "survey não encontrado" });
    if (survey.questions.length === 0) return res.status(400).json({ error: "survey sem perguntas" });
    survey.status = "PUBLISHED";
    survey.publishedAt = survey.publishedAt ?? new Date();
    await repo.save(survey);
    res.json(toSurveyJson(survey));
  });

  r.post("/:id/close", async (req: Request, res: Response) => {
    const survey = await repo.findOneByOrFail({ id: Number(req.params.id) }).catch(() => null);
    if (!survey) return res.status(404).json({ error: "survey não encontrado" });
    survey.status = "CLOSED";
    await repo.save(survey);
    res.json(toSurveyJson(survey));
  });

  r.delete("/:id", async (req: Request, res: Response) => {
    const result = await repo.delete(Number(req.params.id));
    if (!result.affected) return res.status(404).json({ error: "survey não encontrado" });
    res.status(204).end();
  });

  return r;
}
