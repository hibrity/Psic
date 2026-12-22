import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("categories")
export class Category {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  name: string;
}

@Entity("products")
export class Product {
  @PrimaryGeneratedColumn()
  id: number;

  /** Código de barras (EAN) ou QR — único por produto. */
  @Index({ unique: true })
  @Column()
  sku: string;

  @Column()
  name: string;

  @Column({ type: "integer", nullable: true })
  categoryId: number | null;

  /** Preço em centavos (inteiro) — nada de float em dinheiro. */
  @Column({ type: "integer" })
  priceCents: number;

  @Column({ type: "integer", default: 0 })
  stock: number;

  @Column({ default: true })
  active: boolean;
}
