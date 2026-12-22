import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { SaleItemView } from "@superpos/shared";

@Entity("sales")
export class Sale {
  @PrimaryGeneratedColumn()
  id: number;

  /** Id gerado no PDV/totem — idempotência da fila offline. */
  @Index({ unique: true })
  @Column()
  clientSaleId: string;

  /** Hash canônico do payload — mesma id com payload divergente = conflito. */
  @Column()
  payloadHash: string;

  @Column({ type: "text" })
  origin: "PDV" | "TOTEM" | "SCAN";

  /** Vínculo opcional com loja/totem (Fase 2/3 — Scan & Go). */
  @Index()
  @Column({ type: "integer", nullable: true })
  storeId: number | null;

  @Column({ type: "integer", nullable: true })
  totemId: number | null;

  @Column({ type: "text", default: "CONFIRMED" })
  status: "CONFIRMED" | "CONFLICT";

  @Column({ type: "simple-json" })
  items: SaleItemView[];

  @Column({ type: "integer" })
  subtotalCents: number;

  @Column({ type: "integer" })
  discountCents: number;

  @Column({ type: "integer" })
  totalCents: number;

  @Column({ type: "simple-json", nullable: true })
  payment: { method: string; status: string; authCode?: string } | null;

  @Column({ type: "text", nullable: true })
  conflictReason: string | null;

  @Index()
  @Column()
  receiptCode: string;

  @Column({ type: "datetime" })
  createdAt: Date;

  @Column({ type: "datetime", nullable: true })
  syncedAt: Date | null;
}
