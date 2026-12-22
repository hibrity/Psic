import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("device_events")
export class DeviceEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: "datetime" })
  at: Date;

  @Index()
  @Column({ type: "text" })
  deviceId: string;

  @Column({ type: "integer", nullable: true })
  storeId: number | null;

  @Index()
  @Column({ type: "integer", nullable: true })
  sessionId: number | null;

  /** ITEM_SCANNED | ITEM_REMOVED | GATE_ALARM | HEARTBEAT */
  @Column({ type: "text" })
  type: string;

  @Column({ type: "text", nullable: true })
  sku: string | null;

  @Column({ type: "integer", default: 1 })
  qty: number;

  /** Payload original do dispositivo, preservado para auditoria. */
  @Column({ type: "text", nullable: true })
  raw: string | null;
}

@Entity("iot_sessions")
export class IotSession {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: "datetime" })
  startedAt: Date;

  @Column({ type: "datetime", nullable: true })
  closedAt: Date | null;

  @Column({ type: "integer", nullable: true })
  storeId: number | null;

  /** Itens esperados: [{ sku, qty }] — snapshot do carrinho do cliente. */
  @Column({ type: "simple-json" })
  expectedItems: { sku: string; qty: number }[];

  @Column({ type: "text", default: "OPEN" })
  status: "OPEN" | "VALIDATED" | "DIVERGENT" | "MANUAL";
}
