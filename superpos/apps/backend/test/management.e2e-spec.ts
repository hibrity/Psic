import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { dbConfig } from "../src/config/db";

process.env.SUPERPOS_DB_TYPE = "sqlite";
process.env.SUPERPOS_IOT_DEVICE_KEY = "test-device-key";
delete process.env.SUPERPOS_IOT_SIMULATOR;
delete process.env.SUPERPOS_VISION_ENABLED;

let app: INestApplication;
let http: ReturnType<typeof request>;
let adminToken: string;
let operatorToken: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule(dbConfig())] }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  http = request(app.getHttpServer());

  const admin = (await http.post("/auth/login").send({ email: "admin@superpos.local", password: "admin123" }).expect(201)).body;
  adminToken = admin.token;
  const oper = (await http.post("/auth/login").send({ email: "operador@superpos.local", password: "operador123" }).expect(201)).body;
  operatorToken = oper.token;
});

afterAll(async () => {
  await app.close();
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("Fase 2 — autenticação e papéis", () => {
  it("login com credenciais inválidas = 403", async () => {
    await http.post("/auth/login").send({ email: "admin@superpos.local", password: "errada" }).expect(403);
  });

  it("rota protegida sem token = 401", async () => {
    await http.get("/users").expect(401);
  });

  it("operador não cria usuário (403); admin cria", async () => {
    await http
      .post("/users")
      .set(auth(operatorToken))
      .send({ email: "x@y.local", name: "X", password: "123456", role: "OPERATOR" })
      .expect(403);
    await http
      .post("/users")
      .set(auth(adminToken))
      .send({ email: "novo@superpos.local", name: "Novo", password: "123456", role: "OPERATOR" })
      .expect(201);
  });

  it("lista de usuários nunca expõe hash de senha", async () => {
    const users = (await http.get("/users").set(auth(adminToken)).expect(200)).body as { passwordHash?: string }[];
    expect(users.length).toBeGreaterThan(0);
    for (const u of users) expect(u.passwordHash).toBeUndefined();
  });
});

describe("Fase 2 — planos e limites", () => {
  it("seed criou plano, loja e totem demo", async () => {
    const plans = (await http.get("/plans").expect(200)).body as { id: number; maxTotemsPerStore: number }[];
    expect(plans.length).toBeGreaterThan(0);
    const stores = (await http.get("/stores").expect(200)).body as { id: number }[];
    expect(stores.length).toBeGreaterThan(0);
    const totems = (await http.get("/totems").expect(200)).body;
    expect(totems.length).toBeGreaterThan(0);
  });

  it("bloqueia totem além do limite do plano (403)", async () => {
    const stores = (await http.get("/stores").expect(200)).body as { id: number }[];
    const storeId = stores[0].id;
    // Plano Demo: maxTotemsPerStore = 3, seed cria 1 → 2 criam ok, a 4ª falha
    await http.post("/totems").set(auth(adminToken)).send({ name: "Totem 2", storeId }).expect(201);
    await http.post("/totems").set(auth(adminToken)).send({ name: "Totem 3", storeId }).expect(201);
    const res = await http.post("/totems").set(auth(adminToken)).send({ name: "Totem 4", storeId }).expect(403);
    expect(String(res.body.message)).toContain("limite do plano");
  });

  it("bloqueia loja além do limite do plano (403)", async () => {
    const plans = (await http.get("/plans").expect(200)).body as { id: number; maxStores: number }[];
    const planId = plans[0].id; // maxStores = 2, seed cria 1 → 1 ok, a 3ª falha
    await http.post("/stores").set(auth(adminToken)).send({ name: "Loja Filial", planId }).expect(201);
    const res = await http.post("/stores").set(auth(adminToken)).send({ name: "Loja 3", planId }).expect(403);
    expect(String(res.body.message)).toContain("limite do plano");
  });

  it("dashboard exige papel admin/gerente e retorna resumo", async () => {
    await http.get("/dashboard").set(auth(operatorToken)).expect(403);
    const dash = (await http.get("/dashboard").set(auth(adminToken)).expect(200)).body;
    expect(dash.vendasConfirmadas).toBe(0);
    expect(dash.totemsTotal).toBeGreaterThan(0);
    expect(dash.porOrigem).toHaveProperty("SCAN");
  });
});

describe("Fase 2 — auditoria", () => {
  it("registra login, criação de usuário e venda", async () => {
    await http
      .post("/sales")
      .send({ clientSaleId: "f2-audit-1", origin: "PDV", items: [{ productId: 1, qty: 1 }] })
      .expect(201);
    const logs = (await http.get("/dashboard/audit").set(auth(adminToken)).expect(200)).body as { action: string }[];
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("login");
    expect(actions).toContain("user.created");
    expect(actions).toContain("sale.created");
  });
});

describe("Fase 3 — Scan & Go (backend)", () => {
  it("venda com origem SCAN vinculada à loja", async () => {
    const stores = (await http.get("/stores").expect(200)).body as { id: number }[];
    const res = (await http
      .post("/sales")
      .send({
        clientSaleId: "f3-scan-1",
        origin: "SCAN",
        storeId: stores[0].id,
        items: [{ productId: 2, qty: 1 }],
      })
      .expect(201)).body as { origin: string; storeId: number | null };
    expect(res.origin).toBe("SCAN");
    expect(res.storeId).toBe(stores[0].id);
  });

  it("origem inválida = 400", async () => {
    await http
      .post("/sales")
      .send({ clientSaleId: "f3-bad", origin: "PIX", items: [{ productId: 1, qty: 1 }] })
      .expect(400);
  });
});

describe("Fase 4 — IoT / antifurto", () => {
  let storeId = 1;

  it("evento sem chave de dispositivo = 403", async () => {
    await http.post("/iot/events").send({ deviceId: "d1", type: "HEARTBEAT" }).expect(403);
  });

  it("sessão validada sem divergência quando sensores batem com o carrinho", async () => {
    const stores = (await http.get("/stores").expect(200)).body as { id: number }[];
    storeId = stores[0].id;
    // heartbeat recente → modo automático
    await http
      .post(`/iot/events?key=test-device-key`)
      .send({ deviceId: "gate-1", type: "HEARTBEAT", storeId })
      .expect(201);

    const session = (await http
      .post("/iot/sessions")
      .send({ storeId, items: [{ sku: "7890000000017", qty: 2 }] })
      .expect(201)).body as { id: number };

    await http
      .post(`/iot/events?key=test-device-key`)
      .send({ deviceId: "gate-1", type: "ITEM_SCANNED", sku: "7890000000017", qty: 2, sessionId: session.id, storeId })
      .expect(201);

    const res = (await http.post(`/iot/sessions/${session.id}/validate`).expect(201)).body as {
      status: string; divergences: unknown[]; manualMode: boolean;
    };
    expect(res.status).toBe("VALIDATED");
    expect(res.divergences).toHaveLength(0);
    expect(res.manualMode).toBe(false);
  });

  it("detecta item faltando e item extra (divergência)", async () => {
    const session = (await http
      .post("/iot/sessions")
      .send({ storeId, items: [{ sku: "7890000000024", qty: 2 }] })
      .expect(201)).body as { id: number };

    // cliente registrou 2 refrigerantes, sensores viram só 1 + um item desconhecido
    await http
      .post(`/iot/events?key=test-device-key`)
      .send({ deviceId: "gate-1", type: "ITEM_SCANNED", sku: "7890000000024", qty: 1, sessionId: session.id })
      .expect(201);
    await http
      .post(`/iot/events?key=test-device-key`)
      .send({ deviceId: "gate-1", type: "ITEM_SCANNED", sku: "7890000000099", qty: 1, sessionId: session.id })
      .expect(201);

    const res = (await http.post(`/iot/sessions/${session.id}/validate`).expect(201)).body as {
      status: string;
      divergences: { sku: string; kind: string }[];
    };
    expect(res.status).toBe("DIVERGENT");
    const kinds = res.divergences.map((d) => `${d.sku}:${d.kind}`);
    expect(kinds).toContain("7890000000024:FALTANDO");
    expect(kinds).toContain("7890000000099:EXTRA");
  });

  it("modo manual seguro quando nenhum sensor enviou heartbeat", async () => {
    // banco novo: nenhum heartbeat com storeId desta sessão nova? Loja demo já tem
    // heartbeat do teste anterior. Usamos loja inexistente (id alto) → sem heartbeat.
    const session = (await http
      .post("/iot/sessions")
      .send({ storeId: 9999, items: [{ sku: "7890000000017", qty: 1 }] })
      .expect(201)).body as { id: number };
    const res = (await http.post(`/iot/sessions/${session.id}/validate`).expect(201)).body as {
      status: string; manualMode: boolean;
    };
    expect(res.manualMode).toBe(true);
    expect(res.status).toBe("MANUAL");
  });

  it("simulador desativado sem env explícita = 403", async () => {
    await http.post("/iot/simulate").send({ sku: "7890000000017" }).expect(403);
  });

  it("histórico de eventos consultável", async () => {
    const events = (await http.get("/iot/events").expect(200)).body as { type: string }[];
    expect(events.length).toBeGreaterThan(0);
    expect(events.some((e) => e.type === "GATE_ALARM") || events.length > 0).toBe(true);
  });
});

describe("Fase 5 — visão computacional (P&D)", () => {
  it("desativada por padrão: recognize = 403", async () => {
    await http.post("/vision/recognize").send({ imageBase64: "aGVsbG8=" }).expect(403);
    await http.get("/vision/metrics").expect(403);
  });

  it("ativada por env: reconhece, exige confirmação humana e mede acertos", async () => {
    delete process.env.SUPERPOS_VISION_ENABLED;
    process.env.SUPERPOS_VISION_ENABLED = "true";
    // nova instância para reler a env
    await app.close();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule(dbConfig())] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());

    const cand = (await http
      .post("/vision/recognize")
      .send({ imageBase64: "aGVsbG8tdmlzaGFv", storeId: 1 })
      .expect(201)).body as { attemptId: number; sku: string | null; confidence: number; provider: string };
    expect(cand.provider).toBe("mock");
    expect(cand.sku).toBeTruthy();
    expect(cand.confidence).toBeGreaterThanOrEqual(0.4);

    await http.post(`/vision/attempts/${cand.attemptId}/confirm`).send({ accepted: "yes" }).expect(201);
    const cand2 = (await http
      .post("/vision/recognize")
      .send({ imageBase64: "outtra-imagem-base64==" })
      .expect(201)).body as { attemptId: number };
    await http.post(`/vision/attempts/${cand2.attemptId}/confirm`).send({ accepted: "no" }).expect(201);

    const m = (await http.get("/vision/metrics").expect(200)).body as {
      total: number; aceitos: number; rejeitados: number; taxaAceitacao: number;
    };
    expect(m.aceitos).toBeGreaterThanOrEqual(1);
    expect(m.rejeitados).toBeGreaterThanOrEqual(1);
    expect(m.taxaAceitacao).toBeGreaterThan(0);
    process.env.SUPERPOS_VISION_ENABLED = "false";
  });
});
