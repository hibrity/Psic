import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

export type Role = "ADMIN" | "MANAGER" | "OPERATOR" | "CUSTOMER";

@Entity("plans")
export class Plan {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  name: string;

  @Column({ type: "integer", default: 1 })
  maxStores: number;

  @Column({ type: "integer", default: 2 })
  maxTotemsPerStore: number;

  @Column({ type: "integer", default: 5 })
  maxUsers: number;

  /** Preço mensal do plano em centavos (0 = demo). */
  @Column({ type: "integer", default: 0 })
  monthlyPriceCents: number;

  @Column({ default: true })
  active: boolean;
}

@Entity("stores")
export class Store {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Index()
  @Column({ type: "integer" })
  planId: number;

  @Column({ default: true })
  active: boolean;
}

@Entity("totems")
export class Totem {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Index()
  @Column({ type: "integer" })
  storeId: number;

  @Column({ default: true })
  active: boolean;

  @Column({ type: "datetime", nullable: true })
  lastSeenAt: Date | null;
}

@Entity("users")
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  email: string;

  @Column()
  name: string;

  /** scrypt: "salt:hash" — senha nunca em texto puro. */
  @Column()
  passwordHash: string;

  @Column({ type: "text", default: "OPERATOR" })
  role: Role;

  @Index()
  @Column({ type: "integer", nullable: true })
  storeId: number | null;

  @Column({ default: true })
  active: boolean;
}

@Entity("audit_logs")
export class AuditLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: "datetime" })
  at: Date;

  @Column({ type: "text", nullable: true })
  userEmail: string | null;

  @Column({ type: "text" })
  action: string;

  @Column({ type: "text", nullable: true })
  detail: string | null;
}
