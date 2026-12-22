import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { dbConfig } from "./config/db";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule(dbConfig()));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({ origin: true });
  await app.listen(Number(process.env.PORT ?? 4000));
}
void bootstrap();
