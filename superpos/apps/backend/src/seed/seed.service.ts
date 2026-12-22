import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Category, Product } from "../products/product.entity";
import { Promotion } from "../promotions/promotion.entity";
import { Plan, Store, Totem, User } from "../management/management.entity";
import { AuthService } from "../management/auth.service";

/** Dados iniciais de demonstração — idempotente (só popula banco vazio). */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Category) private readonly categories: Repository<Category>,
    @InjectRepository(Promotion) private readonly promos: Repository<Promotion>,
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
    @InjectRepository(Store) private readonly stores: Repository<Store>,
    @InjectRepository(Totem) private readonly totems: Repository<Totem>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly auth: AuthService
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.seedManagement();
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

  /** Plano/loja/totem/usuários demo — senha de demonstração, trocar em produção. */
  private async seedManagement(): Promise<void> {
    let plan = await this.plans.findOne({ where: { name: "Plano Demo" } });
    if (!plan) {
      plan = await this.plans.save(
        this.plans.create({
          name: "Plano Demo",
          maxStores: 2,
          maxTotemsPerStore: 3,
          maxUsers: 10,
          monthlyPriceCents: 0,
        })
      );
    }
    let store = await this.stores.findOne({ where: { name: "Loja Demo" } });
    if (!store) {
      store = await this.stores.save(this.stores.create({ name: "Loja Demo", planId: plan.id }));
    }
    const totem = await this.totems.findOne({ where: { name: "Totem 1", storeId: store.id } });
    if (!totem) {
      await this.totems.save(this.totems.create({ name: "Totem 1", storeId: store.id, lastSeenAt: new Date() }));
    }
    const admin = await this.users.findOne({ where: { email: "admin@superpos.local" } });
    if (!admin) {
      await this.users.save(
        this.users.create({
          email: "admin@superpos.local",
          name: "Administrador",
          role: "ADMIN",
          storeId: store.id,
          passwordHash: this.auth.hashPassword("admin123"),
        })
      );
    }
    const operador = await this.users.findOne({ where: { email: "operador@superpos.local" } });
    if (!operador) {
      await this.users.save(
        this.users.create({
          email: "operador@superpos.local",
          name: "Operador Caixa",
          role: "OPERATOR",
          storeId: store.id,
          passwordHash: this.auth.hashPassword("operador123"),
        })
      );
    }
  }
}
