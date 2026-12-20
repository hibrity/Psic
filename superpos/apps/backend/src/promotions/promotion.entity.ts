import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";
import type { PromotionType } from "@superpos/shared";

@Entity("promotions")
export class Promotion {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ type: "text" })
  type: PromotionType;

  @Column({ type: "simple-json" })
  config: Record<string, number | string | undefined>;

  @Column({ default: true })
  active: boolean;

  @Column({ type: "integer", default: 0 })
  priority: number;
}
