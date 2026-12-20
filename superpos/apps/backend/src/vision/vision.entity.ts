import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Tentativa de reconhecimento visual (Fase 5 — P&D).
 * A IMAGEM BRUTA NUNCA É ARMAZENADA: só o resultado (SKU candidata,
 * confiança e aceite humano) persiste, para métricas de acerto/erro.
 */
@Entity("vision_attempts")
export class VisionAttempt {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: "datetime" })
  at: Date;

  @Column({ type: "integer", nullable: true })
  storeId: number | null;

  @Column({ type: "text", nullable: true })
  skuGuess: string | null;

  /** 0..1 — score do provedor de visão. */
  @Column({ type: "real" })
  confidence: number;

  @Column({ type: "text" })
  provider: string;

  /** null = ainda sem confirmação humana. */
  @Column({ type: "text", nullable: true })
  accepted: "yes" | "no" | null;
}
