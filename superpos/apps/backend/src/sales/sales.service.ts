import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { applyPromotions, type CartItem, type Promotion, type SaleItemView } from "@superpos/shared";
import { Product } from "../products/product.entity";
import { ProductsService } from "../products/products.service";
import { Promotion as PromotionEntity } from "../promotions/promotion.entity";
import { PaymentRegistry } from "../payments/payment-adapter";
import { Sale } from "./sale.entity";

export interface CreateSaleInput {
  clientSaleId: string;
  origin: "PDV" | "TOTEM" | "SCAN";
  items: { productId: number; qty: number }[];
  paymentMethod?: string;
  storeId?: number;
  totemId?: number;
  /** false = chegou pela fila offline: sem estoque vira CONFLICT, não erro. */
  live?: boolean;
}

export interface SaleOutcome {
  sale: Sale;
  duplicated: boolean;
  /** clientSaleId já existe com payload divergente — duplicidade real. */
  conflict?: string;
}

function canonicalPayload(input: CreateSaleInput): string {
  const items = [...input.items]
    .sort((a, b) => a.productId - b.productId || a.qty - b.qty)
    .map((i) => `${i.productId}:${Math.round(i.qty)}`)
    .join("|");
  return `${input.origin}::${items}`;
}

export function payloadHash(input: CreateSaleInput): string {
  const s = canonicalPayload(input);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + s.charCodeAt(i) | 0, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function receiptCode(): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.floor(Math.random() * 46656).toString(36).toUpperCase().padStart(3, "0");
  return "SP-" + t + "-" + r;
}

@Injectable()
export class SalesService {
  constructor(
    @InjectRepository(Sale) private readonly sales: Repository<Sale>,
    private readonly products: ProductsService,
    @InjectRepository(PromotionEntity) private readonly promos: Repository<PromotionEntity>,
    private readonly payments: PaymentRegistry
  ) {}

  private async computeTotals(input: CreateSaleInput): Promise<{
    items: SaleItemView[];
    cart: CartItem[];
    promotions: Promotion[];
    totals: ReturnType<typeof applyPromotions>;
  }> {
    const ids = [...new Set(input.items.map((i) => i.productId))];
    const products = await this.products.byIds(ids);
    const byId = new Map(products.map((p) => [p.id, p]));
    const cart: CartItem[] = [];
    for (const line of input.items) {
      const p = byId.get(line.productId);
      if (!p || !p.active) throw new NotFoundException(`produto inexistente/inativo: ${line.productId}`);
      if (!Number.isInteger(line.qty) || line.qty <= 0) throw new Error(`quantidade inválida para ${p.sku}`);
      cart.push({ productId: p.id, sku: p.sku, name: p.name, unitPriceCents: p.priceCents, qty: line.qty });
    }
    const promotionEntities = await this.promos.find({ where: { active: true } });
    const promotions: Promotion[] = promotionEntities.map((p) => ({
      id: p.id, name: p.name, type: p.type, config: p.config, active: p.active, priority: p.priority,
    }));
    const totals = applyPromotions(cart, promotions);
    const items: SaleItemView[] = cart.map((c) => ({
      productId: c.productId, sku: c.sku, name: c.name,
      unitPriceCents: c.unitPriceCents, qty: c.qty,
      totalCents: Math.round(c.unitPriceCents) * c.qty,
    }));
    return { items, cart, promotions, totals };
  }

  /** Cria a venda de forma idempotente: mesma id + mesmo payload = no-op. */
  async create(input: CreateSaleInput): Promise<SaleOutcome> {
    const hash = payloadHash(input);
    const existing = await this.sales.findOne({ where: { clientSaleId: input.clientSaleId } });
    if (existing) {
      if (existing.payloadHash !== hash) {
        return { duplicated: false, sale: existing, conflict: "clientSaleId repetido com itens divergentes" };
      }
      return { duplicated: true, sale: existing };
    }

    const { items, totals } = await this.computeTotals(input);

    // Estoque: venda ao vivo sem saldo → erro; venda sincronizada → CONFLICT.
    let conflictReason: string | null = null;
    for (const item of items) {
      const ok = await this.products.tryDecrementStock(item.productId, item.qty);
      if (!ok) {
        if (input.live) throw new Error(`estoque insuficiente para ${item.sku}`);
        conflictReason = `estoque insuficiente para ${item.sku} (pedidos ${item.qty})`;
      }
    }

    const payment = await this.processPayment(input, totals.totalCents);
    if (payment.status === "DECLINED" && input.live) {
      throw new Error("pagamento recusado: " + (payment.message ?? "simulado"));
    }

    const sale = await this.sales.save(
      this.sales.create({
        clientSaleId: input.clientSaleId,
        payloadHash: hash,
        origin: input.origin,
        storeId: input.storeId ?? null,
        totemId: input.totemId ?? null,
        status: conflictReason ? "CONFLICT" : "CONFIRMED",
        items,
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        totalCents: totals.totalCents,
        payment: { ...payment, method: input.paymentMethod ?? payment.method },
        conflictReason,
        receiptCode: receiptCode(),
        createdAt: new Date(),
        syncedAt: input.live ? null : new Date(),
      })
    );
    return { duplicated: false, sale };
  }

  private async processPayment(
    input: CreateSaleInput,
    totalCents: number
  ): Promise<{ method: string; status: string; authCode?: string; message?: string }> {
    const adapter = this.payments.resolve(input.paymentMethod ?? "simulado");
    if (!adapter) return { method: input.paymentMethod ?? "?", status: "DECLINED", message: "método não suportado" };
    const res = await adapter.charge(totalCents, input.clientSaleId);
    return { method: adapter.method, ...res };
  }

  async get(id: number): Promise<Sale> {
    const sale = await this.sales.findOne({ where: { id } });
    if (!sale) throw new NotFoundException("venda não existe");
    return sale;
  }

  list(limit = 50): Promise<Sale[]> {
    return this.sales.find({ order: { createdAt: "DESC" }, take: limit });
  }

  async resolveConflict(saleId: number): Promise<Sale | null> {
    const sale = await this.sales.findOne({ where: { id: saleId, status: "CONFLICT" } });
    if (!sale) return null;
    sale.status = "CONFIRMED";
    sale.conflictReason = null;
    return this.sales.save(sale);
  }
}
