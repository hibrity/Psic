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
import { AuditLog, Plan, Store, Totem, User } from "./management/management.entity";
import { AuditService } from "./management/audit.service";
import { AuthService } from "./management/auth.service";
import {
  AuthController,
  ManagementService,
  PlansController,
  StoresController,
  TotemsController,
  UsersController,
} from "./management/management.controller";
import { DashboardController } from "./management/dashboard.controller";
import { GenericSensorAdapter, IotController, IotService, SimulatorAdapter } from "./iot/iot.controller";
import { DeviceEvent, IotSession } from "./iot/iot.entity";
import { MockVisionProvider, VisionController, VisionService } from "./vision/vision.controller";
import { VisionAttempt } from "./vision/vision.entity";
import { ProductPhoto } from "./vision/photo.entity";
import { PhotoStoreService } from "./vision/photo-store.service";
import { OnnxVisionProvider } from "./vision/onnx.provider";

/** DynamicModule padrão do Nest: AppModule.forRoot(dbConfig()) no main e nos testes e2e. */
export function makeAppModule(db: TypeOrmModuleOptions) {
  @Module({
    imports: [
      TypeOrmModule.forRoot(db),
      TypeOrmModule.forFeature([
        Product, Category, Promotion, Sale,
        Plan, Store, Totem, User, AuditLog,
        DeviceEvent, IotSession, VisionAttempt, ProductPhoto,
      ]),
    ],
    controllers: [
      ProductsController, CategoryController, PromotionsController, SalesController, SyncController,
      AuthController, PlansController, StoresController, TotemsController, UsersController,
      DashboardController, IotController, VisionController,
    ],
    providers: [
      ProductsService,
      SalesService,
      SimulatedPaymentAdapter,
      PaymentRegistry,
      SeedService,
      AuthService,
      AuditService,
      ManagementService,
      GenericSensorAdapter,
      SimulatorAdapter,
      IotService,
      MockVisionProvider,
      OnnxVisionProvider,
      PhotoStoreService,
      VisionService,
    ],
  })
  class ConfiguredAppModule {}

  return ConfiguredAppModule;
}

export const AppModule = makeAppModule;
