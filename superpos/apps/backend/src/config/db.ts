import type { TypeOrmModuleOptions } from "@nestjs/typeorm";
import { Category, Product } from "../products/product.entity";
import { Promotion } from "../promotions/promotion.entity";
import { Sale } from "../sales/sale.entity";
import { AuditLog, Plan, Store, Totem, User } from "../management/management.entity";
import { DeviceEvent, IotSession } from "../iot/iot.entity";
import { VisionAttempt } from "../vision/vision.entity";
import { ProductPhoto } from "../vision/photo.entity";

const entities = [
  Product, Category, Promotion, Sale,
  Plan, Store, Totem, User, AuditLog,
  DeviceEvent, IotSession, VisionAttempt, ProductPhoto,
];

/**
 * PostgreSQL em produção/Docker (SUPERPOS_DB_TYPE=postgres, padrão).
 * SQLite em memória/disco para testes de integração (SUPERPOS_DB_TYPE=sqlite).
 * As entidades são agnósticas de driver — nenhuma coluna específica de pg.
 */
export function dbConfig(): TypeOrmModuleOptions {
  const type = process.env.SUPERPOS_DB_TYPE ?? "postgres";
  if (type === "sqlite") {
    return {
      type: "better-sqlite3",
      database: process.env.SUPERPOS_SQLITE_PATH ?? ":memory:",
      entities,
      synchronize: true,
    };
  }
  return {
    type: "postgres",
    host: process.env.POSTGRES_HOST ?? "localhost",
    port: Number(process.env.POSTGRES_PORT ?? 5432),
    username: process.env.POSTGRES_USER ?? "superpos",
    password: process.env.POSTGRES_PASSWORD ?? "superpos",
    database: process.env.POSTGRES_DB ?? "superpos",
    entities,
    synchronize: true, // MVP: schema auto-sincronizado; migrations na Fase 2
    extra: { max: 10 },
  };
}
