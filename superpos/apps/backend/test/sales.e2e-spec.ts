import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { dbConfig } from "../src/config/db";

// e2e roda com SQLite em memória — sem PostgreSQL no ambiente de teste.
process.env.SUPERPOS_DB_TYPE = "sqlite";

/** SKU do seed (ver src/seed/seed.service.ts). */
const SKUS = {
  agua: "7890000000017",
  refri: "7890000000024",
  cafe: "7890000000086",
};

let app: INestApplication;
let http: ReturnType<typeof request>;
const ids: Record<string, number> = {};

interface ProductJson {
  id: number; sku: string; name: string; priceCents: number; stock: number;
}
interface SaleJson {
  id: number; clientSaleId: string; status: string; totalCents: number;
  subtotalCents: number; discountCents: number; receiptCode: string; conflictReason: string | null;
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule(dbConfig())],
  }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  http = request(app.getHttpServer());

  const products = (await http.get("/products").expect(200)).body as ProductJson[];
  for (const p of products) {
    for (const [key, sku] of Object.entries(SKUS)) if (p.sku === sku) ids[key] = p.id;
  }
  expect(ids.agua).toBeDefined();
  expect(ids.refri).toBeDefined();
  expect(ids.cafe).toBeDefined();
});

afterAll(async () => {
  await app.close();
});

async function productBySku(sku: string): Promise<ProductJson> {
  const products = (await http.get("/products").expect(200)).body as ProductJson[];
  const p = products.find((x) => x.sku === sku);
  expect(p).toBeDefined();
  return p as ProductJson;
}

describe("Fase 1 — MVP PDV (e2e)", () => {
  it("seed popula catálogo com 10 produtos", async () => {
    const products = (await http.get("/products").expect(200)).body as ProductJson[];
    expect(products.length).toBeGreaterThanOrEqual(10);
  });

  it("venda ao vivo simples: total, recibo e baixa de estoque", async () => {
    const antes = await productBySku(SKUS.agua);
    const res = (await http
      .post("/sales")
      .send({ clientSaleId: "e2e-simples", origin: "PDV", items: [{ productId: ids.agua, qty: 2 }] })
      .expect(201)).body as SaleJson;
    expect(res.status).toBe("CONFIRMED");
    expect(res.totalCents).toBe(2 * antes.priceCents);
    expect(res.receiptCode).toMatch(/^SP-/);
    const depois = await productBySku(SKUS.agua);
    expect(depois.stock).toBe(antes.stock - 2);
  });

  it("idempotência: mesmo clientSaleId + mesmo payload = mesma venda", async () => {
    const payload = { clientSaleId: "e2e-idem", origin: "PDV", items: [{ productId: ids.cafe, qty: 1 }] };
    const a = (await http.post("/sales").send(payload).expect(201)).body as SaleJson;
    const b = (await http.post("/sales").send(payload).expect(201)).body as SaleJson;
    expect(b.id).toBe(a.id);
  });

  it("duplicidade: mesmo clientSaleId com payload divergente = 409", async () => {
    const payload = { clientSaleId: "e2e-conf", origin: "PDV", items: [{ productId: ids.agua, qty: 1 }] };
    await http.post("/sales").send(payload).expect(201);
    await http
      .post("/sales")
      .send({ ...payload, items: [{ productId: ids.agua, qty: 5 }] })
      .expect(409);
  });

  it("promoção leve 3 pague 2: 3 refrigerantes saem pelo preço de 2", async () => {
    const refri = await productBySku(SKUS.refri);
    const res = (await http
      .post("/sales")
      .send({ clientSaleId: "e2e-promo", origin: "TOTEM", items: [{ productId: ids.refri, qty: 3 }] })
      .expect(201)).body as SaleJson;
    expect(res.subtotalCents).toBe(3 * refri.priceCents);
    expect(res.discountCents).toBe(refri.priceCents);
    expect(res.totalCents).toBe(2 * refri.priceCents);
  });

  it("promoção 10% no café aplicada junto com a do refrigerante", async () => {
    const cafe = await productBySku(SKUS.cafe);
    const res = (await http
      .post("/sales")
      .send({
        clientSaleId: "e2e-promo2",
        origin: "PDV",
        items: [
          { productId: ids.cafe, qty: 1 },
          { productId: ids.refri, qty: 3 },
        ],
      })
      .expect(201)).body as SaleJson;
    const subtotal = cafe.priceCents + 3 * (await productBySku(SKUS.refri)).priceCents;
    expect(res.subtotalCents).toBe(subtotal);
    // desconto = 10% café (floor) + 1 refrigerante grátis
    const esperado = Math.floor(cafe.priceCents * 0.1) + (await productBySku(SKUS.refri)).priceCents;
    expect(res.discountCents).toBe(esperado);
  });

  it("estoque insuficiente ao vivo = 409 e nada é gravado", async () => {
    const antes = (await http.get("/sales?limit=200").expect(200)).body.length;
    await http
      .post("/sales")
      .send({ clientSaleId: "e2e-sem-estoque", origin: "PDV", items: [{ productId: ids.agua, qty: 99999 }] })
      .expect(409);
    expect((await http.get("/sales?limit=200").expect(200)).body.length).toBe(antes);
  });

  it("pagamento recusado (simulado) ao vivo = 409", async () => {
    await http
      .post("/sales")
      .send({
        clientSaleId: "e2e-decline-decline",
        origin: "PDV",
        items: [{ productId: ids.agua, qty: 1 }],
      })
      .expect(409);
  });
});

describe("Fase 1 — sincronização offline (e2e)", () => {
  it("batch: CONFIRMED, DUPLICATED e CONFLICT por item", async () => {
    const agua = await productBySku(SKUS.agua);
    const offline = {
      clientSaleId: "e2e-off-1",
      origin: "PDV" as const,
      items: [{ productId: ids.agua, qty: 1 }],
    };
    const lotada = {
      clientSaleId: "e2e-off-2",
      origin: "PDV" as const,
      items: [{ productId: ids.agua, qty: agua.stock + 1000 }],
    };

    // primeira passada: uma confirma, outra vira CONFLICT por estoque
    let res = (await http.post("/sync/batch").send({ sales: [offline, lotada] }).expect(201)).body;
    expect(res.results).toHaveLength(2);
    const r1 = res.results.find((r: { clientSaleId: string }) => r.clientSaleId === "e2e-off-1");
    const r2 = res.results.find((r: { clientSaleId: string }) => r.clientSaleId === "e2e-off-2");
    expect(r1.status).toBe("CONFIRMED");
    expect(r2.status).toBe("CONFLICT");

    // reenvio da mesma fila (retry do app): mesma id = DUPLICATED, sem duplicar venda
    res = (await http.post("/sync/batch").send({ sales: [offline, lotada] }).expect(201)).body;
    expect(res.results[0].status).toBe("DUPLICATED");
    expect(res.results[1].status).toBe("CONFLICT");

    // venda confirmada existe exatamente 1 vez
    const vendas = (await http.get("/sales?limit=200").expect(200)).body as SaleJson[];
    expect(vendas.filter((s) => s.clientSaleId === "e2e-off-1")).toHaveLength(1);
  });

  it("admin resolve conflito manualmente", async () => {
    const agua = await productBySku(SKUS.agua);
    const criada = (await http
      .post("/sync/batch")
      .send({
        sales: [{
          clientSaleId: "e2e-off-resolve",
          origin: "PDV",
          items: [{ productId: ids.agua, qty: agua.stock + 500 }],
        }],
      })
      .expect(201)).body.results[0];
    expect(criada.status).toBe("CONFLICT");

    const venda = (await http.get(`/sales/${criada.saleId}`).expect(200)).body as SaleJson;
    expect(venda.status).toBe("CONFLICT");
    expect(venda.conflictReason).toContain("estoque");

    const resolvida = (await http
      .post(`/sales/${criada.saleId}/resolve-conflict`)
      .expect(201)).body as SaleJson;
    expect(resolvida.status).toBe("CONFIRMED");
    expect(resolvida.conflictReason).toBeNull();
  });
});
