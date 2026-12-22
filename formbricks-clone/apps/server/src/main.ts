import "reflect-metadata";
import express from "express";
import cors from "cors";
import path from "node:path";
import { DataSource } from "typeorm";
import { dbConfig } from "./config/db";
import { surveysRouter } from "./routes/surveys";
import { publicRouter } from "./routes/public";
import { statsRouter } from "./routes/stats";

export async function createApp() {
  const ds = new DataSource(dbConfig());
  await ds.initialize();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/surveys", surveysRouter(ds));
  app.use("/api/public", publicRouter(ds));
  app.use(statsRouter(ds));

  // widget de embed
  app.get("/embed.js", (_req, res) => {
    res.type("application/javascript").sendFile(path.join(__dirname, "..", "public", "embed.js"));
  });

  return { app, ds };
}

async function bootstrap() {
  const { app } = await createApp();
  const port = Number(process.env.PORT ?? 4001);
  app.listen(port, () => console.log(`formbricks-clone server em http://localhost:${port}`));
}

if (process.env.FB_WORKER !== "test" && !process.env.VITEST) {
  bootstrap().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
