import { Router, type Request, type Response } from "express";
import type { DataSource } from "typeorm";
import { computeStats } from "@opinly/shared";
import { SurveyEntity, toSurveyJson } from "../entities/survey.entity";
import { SurveyResponseEntity, toResponseJson } from "../entities/response.entity";
import { bus } from "../lib/events";

export function statsRouter(ds: DataSource): Router {
  const r = Router();
  const surveys = ds.getRepository(SurveyEntity);
  const responses = ds.getRepository(SurveyResponseEntity);

  r.get("/api/surveys/:id/stats", async (req: Request, res: Response) => {
    const survey = await surveys.findOneBy({ id: Number(req.params.id) });
    if (!survey) return res.status(404).json({ error: "survey não encontrado" });
    const list = await responses.find({ where: { surveyId: survey.id }, order: { submittedAt: "ASC" } });
    res.json(computeStats(toSurveyJson(survey), list.map(toResponseJson)));
  });

  r.get("/api/surveys/:id/responses", async (req: Request, res: Response) => {
    const survey = await surveys.findOneBy({ id: Number(req.params.id) });
    if (!survey) return res.status(404).json({ error: "survey não encontrado" });
    const list = await responses.find({ where: { surveyId: survey.id }, order: { submittedAt: "DESC" } });
    res.json(list.map(toResponseJson));
  });

  // SSE: eventos de nova resposta para o dashboard em tempo real
  r.get("/api/surveys/:id/events", (req: Request, res: Response) => {
    const surveyId = Number(req.params.id);
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ type: "connected", surveyId })}\n\n`);
    const onEvent = (evt: { surveyId: number }) => {
      if (evt.surveyId === surveyId) res.write(`data: ${JSON.stringify({ type: "response" })}\n\n`);
    };
    bus.on("response", onEvent);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      bus.off("response", onEvent);
      clearInterval(ping);
    });
  });

  return r;
}
