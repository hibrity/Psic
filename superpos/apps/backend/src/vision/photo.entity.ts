import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Foto de produto para treinamento do modelo de visão (Fase 5).
 * O arquivo JPEG fica em disco no layout de dataset do Ultralytics:
 *   <photosDir>/train/<sku>/<arquivo>.jpg
 * Assim o lojista aponta o notebook de treino direto para a pasta —
 * nenhuma conversão é necessária. A imagem original NUNCA vai para o
 * banco; aqui só há metadados (LGPD: as fotos são do catálogo do lojista,
 * sem pessoas, e ficam sob controle dele).
 */
@Entity("product_photos")
export class ProductPhoto {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  sku: string;

  @Column({ type: "integer", nullable: true })
  storeId: number | null;

  /** Caminho relativo ao diretório de fotos (não absoluto). */
  @Column()
  path: string;

  @Column({ type: "integer" })
  bytes: number;

  @Index()
  @Column({ type: "datetime" })
  at: Date;
}
