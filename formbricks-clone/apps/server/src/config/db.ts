import type { DataSourceOptions } from "typeorm";
import { SurveyEntity } from "../entities/survey.entity";
import { SurveyResponseEntity } from "../entities/response.entity";

const entities = [SurveyEntity, SurveyResponseEntity];

/** Postgres em Docker/prod (padrão); SQLite para testes/dev sem Postgres. */
export function dbConfig(): DataSourceOptions {
  const type = process.env.FB_DB_TYPE ?? "postgres";
  if (type === "sqlite") {
    return {
      type: "better-sqlite3",
      database: process.env.FB_SQLITE_PATH ?? ":memory:",
      entities,
      synchronize: true,
    };
  }
  return {
    type: "postgres",
    host: process.env.POSTGRES_HOST ?? "localhost",
    port: Number(process.env.POSTGRES_PORT ?? 5432),
    username: process.env.POSTGRES_USER ?? "formbricks",
    password: process.env.POSTGRES_PASSWORD ?? "formbricks",
    database: process.env.POSTGRES_DB ?? "formbricks",
    entities,
    synchronize: true,
  };
}
