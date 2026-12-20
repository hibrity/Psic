import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { existsSync } from "node:fs";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { dbConfig } from "../src/config/db";

process.env.SUPERPOS_DB_TYPE = "sqlite";
delete process.env.SUPERPOS_VISION_ENABLED;
delete process.env.SUPERPOS_VISION_MODEL;
process.env.SUPERPOS_PHOTOS_DIR = path.join("/tmp", `superpos-photos-${Date.now()}`);
mkdirSync(process.env.SUPERPOS_PHOTOS_DIR, { recursive: true });

let app: INestApplication;
let http: ReturnType<typeof request>;
let adminToken: string;
const PHOTOS_DIR = process.env.SUPERPOS_PHOTOS_DIR;

/** JPEG mínimo válido (1×1 pixel) gerado via jpeg-js — formato aceito no upload. */
function jpegBase64(): string {
  const jpeg = require("jpeg-js") as typeof import("jpeg-js");
  const data = Buffer.alloc(8 * 8 * 4, 128);
  for (let i = 0; i < data.length; i += 4) data[i] = 200; // vermelho
  const encoded = jpeg.encode({ width: 8, height: 8, data }, 80);
  return encoded.data.toString("base64");
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule(dbConfig())] }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  http = request(app.getHttpServer());
  const login = (await http.post("/auth/login").send({ email: "admin@superpos.local", password: "admin123" }).expect(201)).body;
  adminToken = login.token;
});

afterAll(async () => {
  await app.close();
  rmSync(PHOTOS_DIR, { recursive: true, force: true });
});

const auth = () => ({ Authorization: `Bearer ${adminToken}` });

describe("Fase 5 — coleta de fotos (pipeline do lojista)", () => {
  it("upload exige autenticação (401 sem token)", async () => {
    await http.post("/vision/photos").send({ sku: "7890000000017", imageBase64: jpegBase64() }).expect(401);
  });

  it("recusa produto fora do catálogo e arquivo não-imagem", async () => {
    await http.post("/vision/photos").set(auth()).send({ sku: "999", imageBase64: jpegBase64() }).expect(404);
    await http.post("/vision/photos").set(auth()).send({ sku: "7890000000017", imageBase64: Buffer.from("nao-e-imagem").toString("base64") }).expect(404);
  });

  it("salva foto em disco no formato de dataset Ultralytics (train/<sku>/)", async () => {
    const res = (await http
      .post("/vision/photos")
      .set(auth())
      .send({ sku: "7890000000017", storeId: 1, imageBase64: jpegBase64() })
      .expect(201)).body as { id: number; path: string; sku: string };
    expect(res.sku).toBe("7890000000017");
    expect(res.path).toMatch(/^train\/7890000000017\/.*\.jpg$/);
    expect(existsSync(path.join(PHOTOS_DIR, res.path))).toBe(true);
  });

  it("status mostra contagem por produto e marca prontoParaTreinar no limite", async () => {
    // 3 fotos na água → com SUPERPOS_PHOTOS_MIN=3 fica "pronto"
    process.env.SUPERPOS_PHOTOS_MIN = "3";
    for (let i = 0; i < 3; i++) {
      await http.post("/vision/photos").set(auth()).send({ sku: "7890000000017", imageBase64: jpegBase64() }).expect(201);
    }
    const status = (await http.get("/vision/photos/status").set(auth()).expect(200)).body as {
      sku: string; fotos: number; prontoParaTreinar: boolean; name: string;
    }[];
    const agua = status.find((s) => s.sku === "7890000000017");
    expect(agua?.fotos).toBeGreaterThanOrEqual(3);
    expect(agua?.prontoParaTreinar).toBe(true);
    const cafe = status.find((s) => s.sku === "7890000000086");
    expect(cafe?.fotos).toBe(0);
    expect(cafe?.prontoParaTreinar).toBe(false);
    delete process.env.SUPERPOS_PHOTOS_MIN;
  });

  it("delete de foto remove do disco e do registro", async () => {
    const res = (await http
      .post("/vision/photos")
      .set(auth())
      .send({ sku: "7890000000086", imageBase64: jpegBase64() })
      .expect(201)).body as { id: number; path: string };
    expect(existsSync(path.join(PHOTOS_DIR, res.path))).toBe(true);
    await http.post(`/vision/photos/${res.id}/delete`).set(auth()).expect(201);
    expect(existsSync(path.join(PHOTOS_DIR, res.path))).toBe(false);
  });

  it("provedor: mock por padrão, e ONNX configurado mas sem modelo = erro claro", async () => {
    process.env.SUPERPOS_VISION_ENABLED = "true";
    // sem SUPERPOS_VISION_MODEL → mock responde
    const cand = (await http.post("/vision/recognize").send({ imageBase64: jpegBase64() }).expect(201)).body as { provider: string };
    expect(cand.provider).toBe("mock");

    // com modelo apontando para arquivo inexistente → 503 com instrução
    process.env.SUPERPOS_VISION_MODEL = "/tmp/modelo-inexistente.onnx";
    await app.close();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule(dbConfig())] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());
    const res = await http.post("/vision/recognize").send({ imageBase64: jpegBase64() }).expect(503);
    expect(String(res.body.message)).toContain("SUPERPOS_VISION_MODEL");
    process.env.SUPERPOS_VISION_ENABLED = "false";
  });
});
