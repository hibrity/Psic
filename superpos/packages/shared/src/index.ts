// SuperPOS — pacote compartilhado entre backend e frontend.
// Tudo que precisa ser idêntico nos dois lados vive aqui: tipos do domínio,
// aritmética de dinheiro em centavos e o motor de promoções.

export interface CartItem {
  productId: number;
  sku: string;
  name: string;
  unitPriceCents: number;
  qty: number;
}

export type PromotionType = "LEVE_X_PAGUE_Y" | "PERCENT_OFF" | "FLAT_OFF";

export interface Promotion {
  id: number;
  name: string;
  type: PromotionType;
  /** LEVE_X_PAGUE_Y: { x, y, sku? } | PERCENT_OFF: { percent, sku? } | FLAT_OFF: { cents, sku? } */
  config: Record<string, number | string | undefined>;
  active: boolean;
  priority: number;
}

export interface DiscountLine {
  promotionId: number;
  promotionName: string;
  sku?: string;
  description: string;
  discountCents: number;
}

export interface CartTotals {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  lines: DiscountLine[];
}

/** Dinheiro é sempre inteiro de centavos — nada de float em valor monetário. */
export function sumCents(values: number[]): number {
  return values.reduce((acc, v) => acc + Math.round(v), 0);
}

function itemSubtotalCents(item: CartItem): number {
  return Math.round(item.unitPriceCents) * item.qty;
}

/**
 * LEVE_X_PAGUE_Y — sobre um produto (sku no config) ou sobre todos os itens
 * se config.sku for undefined. Estratégia: para cada grupo completo de X
 * unidades, o cliente paga Y e as (X - Y) unidades mais baratas do grupo são
 * gratuitas. Unidades restantes fora dos grupos completos não recebem desconto.
 */
function applyLeveXPagueY(items: CartItem[], promo: Promotion): DiscountLine[] {
  const x = Number(promo.config.x);
  const y = Number(promo.config.y);
  const sku = promo.config.sku as string | undefined;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 1 || y < 0 || y >= x) return [];

  const lines: DiscountLine[] = [];
  for (const item of items) {
    if (sku && item.sku !== sku) continue;
    if (item.qty < x) continue;
    const groups = Math.floor(item.qty / x);
    const freeUnits = groups * (x - y);
    const discount = freeUnits * Math.round(item.unitPriceCents);
    if (discount <= 0) continue;
    lines.push({
      promotionId: promo.id,
      promotionName: promo.name,
      sku: item.sku,
      description: `${item.name}: leve ${x}, pague ${y} (x${groups})`,
      discountCents: discount,
    });
  }
  return lines;
}

function applyPercentOff(items: CartItem[], promo: Promotion): DiscountLine[] {
  const percent = Number(promo.config.percent);
  const sku = promo.config.sku as string | undefined;
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return [];
  const factor = percent / 100;
  const lines: DiscountLine[] = [];
  for (const item of items) {
    if (sku && item.sku !== sku) continue;
    const discount = Math.floor(itemSubtotalCents(item) * factor);
    if (discount <= 0) continue;
    lines.push({
      promotionId: promo.id,
      promotionName: promo.name,
      sku: item.sku,
      description: `${item.name}: ${percent}% off`,
      discountCents: discount,
    });
  }
  return lines;
}

function applyFlatOff(items: CartItem[], promo: Promotion): DiscountLine[] {
  const cents = Number(promo.config.cents);
  const sku = promo.config.sku as string | undefined;
  if (!Number.isInteger(cents) || cents <= 0) return [];
  const lines: DiscountLine[] = [];
  for (const item of items) {
    if (sku && item.sku !== sku) continue;
    const discount = Math.min(cents, itemSubtotalCents(item));
    lines.push({
      promotionId: promo.id,
      promotionName: promo.name,
      sku: item.sku,
      description: `${item.name}: R$ ${(cents / 100).toFixed(2)} off`,
      discountCents: discount,
    });
  }
  return lines;
}

/**
 * Motor de promoções — função pura, usada pelo backend (checkout) e pelo
 * frontend (offline, para mostrar o total antes de sincronizar). A mesma
 * entrada produz sempre a mesma saída; maior priority desempata antes.
 */
export function applyPromotions(items: CartItem[], promotions: Promotion[]): CartTotals {
  const active = [...promotions]
    .filter((p) => p.active)
    .sort((a, b) => b.priority - a.priority || a.id - b.id);
  const lines: DiscountLine[] = [];
  for (const promo of active) {
    switch (promo.type) {
      case "LEVE_X_PAGUE_Y":
        lines.push(...applyLeveXPagueY(items, promo));
        break;
      case "PERCENT_OFF":
        lines.push(...applyPercentOff(items, promo));
        break;
      case "FLAT_OFF":
        lines.push(...applyFlatOff(items, promo));
        break;
    }
  }
  const subtotalCents = sumCents(items.map(itemSubtotalCents));
  // O desconto total nunca pode ultrapassar o subtotal.
  const discountCents = Math.min(sumCents(lines.map((l) => l.discountCents)), subtotalCents);
  return {
    subtotalCents,
    discountCents,
    totalCents: subtotalCents - discountCents,
    lines,
  };
}

export interface SaleInput {
  clientSaleId: string;
  origin: "PDV" | "TOTEM";
  items: { productId: number; qty: number }[];
}

export interface SaleItemView {
  productId: number;
  sku: string;
  name: string;
  unitPriceCents: number;
  qty: number;
  totalCents: number;
}

export interface SaleView {
  id: number | null;
  clientSaleId: string;
  origin: "PDV" | "TOTEM";
  status: "CONFIRMED" | "CONFLICT" | "PENDING_SYNC";
  items: SaleItemView[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  payment?: { method: string; status: string; authCode?: string };
  conflictReason?: string;
  createdAt: string;
  receiptCode?: string;
}

export function formatBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
