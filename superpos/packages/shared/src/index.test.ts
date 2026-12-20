import { describe, it, expect } from "vitest";
import { applyPromotions, type CartItem, type Promotion } from "./index";

const item = (sku: string, unitPriceCents: number, qty: number): CartItem => ({
  productId: 1,
  sku,
  name: "Prod " + sku,
  unitPriceCents,
  qty,
});

const promo = (type: Promotion["type"], config: Promotion["config"], priority = 0): Promotion => ({
  id: 1,
  name: "promo",
  type,
  config,
  active: true,
  priority,
});

describe("aritmética de dinheiro", () => {
  it("não usa float: subtotal com centavos exatos", () => {
    const totals = applyPromotions([item("A", 349, 3)], []);
    expect(totals.subtotalCents).toBe(1047);
    expect(totals.totalCents).toBe(1047);
  });
});

describe("LEVE_X_PAGUE_Y", () => {
  it("leve 3 pague 2: desconta as unidades mais baratas dos grupos completos", () => {
    const totals = applyPromotions([item("A", 1000, 7)], [promo("LEVE_X_PAGUE_Y", { x: 3, y: 2 })]);
    expect(totals.subtotalCents).toBe(7000);
    // 2 grupos completos → 2 unidades grátis
    expect(totals.discountCents).toBe(2000);
    expect(totals.totalCents).toBe(5000);
  });

  it("unidades fora do grupo completo não recebem desconto", () => {
    const totals = applyPromotions([item("A", 1000, 5)], [promo("LEVE_X_PAGUE_Y", { x: 3, y: 2 })]);
    expect(totals.discountCents).toBe(1000);
  });

  it("regra por sku: outros produtos não são afetados", () => {
    const totals = applyPromotions(
      [item("A", 1000, 6), item("B", 500, 6)],
      [promo("LEVE_X_PAGUE_Y", { x: 2, y: 1, sku: "A" })]
    );
    expect(totals.discountCents).toBe(3000);
    expect(totals.totalCents).toBe(1000 * 6 + 500 * 6 - 3000);
  });

  it("config inválida (y >= x) não aplica nada", () => {
    const totals = applyPromotions([item("A", 1000, 9)], [promo("LEVE_X_PAGUE_Y", { x: 2, y: 2 })]);
    expect(totals.discountCents).toBe(0);
  });
});

describe("PERCENT_OFF e FLAT_OFF", () => {
  it("percentual desconta o subtotal do item", () => {
    const totals = applyPromotions([item("A", 999, 2)], [promo("PERCENT_OFF", { percent: 10 })]);
    expect(totals.subtotalCents).toBe(1998);
    expect(totals.discountCents).toBe(199); // floor
    expect(totals.totalCents).toBe(1799);
  });

  it("desconto fixo nunca supera o valor do item", () => {
    const totals = applyPromotions([item("A", 100, 1)], [promo("FLAT_OFF", { cents: 500 })]);
    expect(totals.discountCents).toBe(100);
    expect(totals.totalCents).toBe(0);
  });
});

describe("combinações e limites", () => {
  it("soma descontos de promoções diferentes e respeita priority na ordem", () => {
    const totals = applyPromotions(
      [item("A", 1000, 4)],
      [
        promo("PERCENT_OFF", { percent: 10, sku: "A" }, 5),
        { ...promo("LEVE_X_PAGUE_Y", { x: 4, y: 3 }, 1), id: 2, name: "l4p3" },
      ]
    );
    expect(totals.subtotalCents).toBe(4000);
    expect(totals.lines.map((l) => l.promotionName)).toEqual(["promo", "l4p3"]);
    // 10% = 400 + 1 unidade grátis = 1000
    expect(totals.discountCents).toBe(1400);
    expect(totals.totalCents).toBe(2600);
  });

  it("promoção inativa não aplica; desconto total é limitado ao subtotal", () => {
    const inactive = { ...promo("PERCENT_OFF", { percent: 50 }), active: false };
    const big = promo("FLAT_OFF", { cents: 999999 });
    const totals = applyPromotions([item("A", 200, 2)], [inactive, big]);
    expect(totals.discountCents).toBe(400);
    expect(totals.totalCents).toBe(0);
  });

  it("carrinho vazio", () => {
    const totals = applyPromotions([], [promo("PERCENT_OFF", { percent: 10 })]);
    expect(totals.subtotalCents).toBe(0);
    expect(totals.totalCents).toBe(0);
  });
});
