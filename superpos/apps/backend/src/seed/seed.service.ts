import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Category, Product } from "../products/product.entity";
import { Promotion } from "../promotions/promotion.entity";

/** Dados iniciais de demonstração — idempotente (só popula banco vazio). */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Category) private readonly categories: Repository<Category>,
    @InjectRepository(Promotion) private readonly promos: Repository<Promotion>
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const count = await this.products.count();
    if (count > 0) return;

    const cats = await this.categories.save([
      this.categories.create({ name: "Bebidas" }),
      this.categories.create({ name: "Padaria" }),
      this.categories.create({ name: "Mercearia" }),
    ]);
    const [bebidas, padaria, mercearia] = cats;

    await this.products.save([
      { sku: "7890000000017", name: "Água Mineral 500ml", categoryId: bebidas.id, priceCents: 299, stock: 120 },
      { sku: "7890000000024", name: "Refrigerante Cola 350ml", categoryId: bebidas.id, priceCents: 549, stock: 80 },
      { sku: "7890000000031", name: "Cerveja Lata 350ml", categoryId: bebidas.id, priceCents: 799, stock: 60 },
      { sku: "7890000000048", name: "Pão Francês (un)", categoryId: padaria.id, priceCents: 125, stock: 200 },
      { sku: "7890000000055", name: "Bolo de Cenoura (fatia)", categoryId: padaria.id, priceCents: 890, stock: 30 },
      { sku: "7890000000062", name: "Arroz 5kg", categoryId: mercearia.id, priceCents: 2790, stock: 40 },
      { sku: "7890000000079", name: "Feijão 1kg", categoryId: mercearia.id, priceCents: 899, stock: 55 },
      { sku: "7890000000086", name: "Café 500g", categoryId: mercearia.id, priceCents: 1890, stock: 45 },
      { sku: "7890000000093", name: "Açúcar 1kg", categoryId: mercearia.id, priceCents: 549, stock: 70 },
      { sku: "7890000000109", name: "Leite Integral 1L", categoryId: mercearia.id, priceCents: 649, stock: 90 },
    ]);

    await this.promos.save([
      this.promos.create({
        name: "Leve 3 Refrigerantes, pague 2",
        type: "LEVE_X_PAGUE_Y",
        config: { x: 3, y: 2, sku: "7890000000024" },
        active: true,
        priority: 10,
      }),
      this.promos.create({
        name: "10% off no Café",
        type: "PERCENT_OFF",
        config: { percent: 10, sku: "7890000000086" },
        active: true,
        priority: 5,
      }),
    ]);
  }
}
