import "reflect-metadata";
import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import type { TypeOrmModuleOptions } from "@nestjs/typeorm";
import { Category, Product } from "./products/product.entity";
import { ProductsController } from "./products/products.controller";
import { ProductsService } from "./products/products.service";
import { CategoryController } from "./products/category.controller";
import { Promotion } from "./promotions/promotion.entity";
import { PromotionsController } from "./promotions/promotions.controller";
import { Sale } from "./sales/sale.entity";
import { SalesController } from "./sales/sales.controller";
import { SalesService } from "./sales/sales.service";
import { SyncController } from "./sync/sync.controller";
import { PaymentRegistry, SimulatedPaymentAdapter } from "./payments/payment-adapter";
import { SeedService } from "./seed/seed.service";

/** DynamicModule padrão do Nest: AppModule.forRoot(dbConfig()) no main e nos testes e2e. */
export function makeAppModule(db: TypeOrmModuleOptions) {
  @Module({
    imports: [
      TypeOrmModule.forRoot(db),
      TypeOrmModule.forFeature([Product, Category, Promotion, Sale]),
    ],
    controllers: [ProductsController, CategoryController, PromotionsController, SalesController, SyncController],
    providers: [
      ProductsService,
      SalesService,
      SimulatedPaymentAdapter,
      PaymentRegistry,
      SeedService,
    ],
  })
  class ConfiguredAppModule {}

  return ConfiguredAppModule;
}

export const AppModule = makeAppModule;
