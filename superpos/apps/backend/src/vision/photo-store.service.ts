import { Injectable, NotFoundException, PayloadTooLargeException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Repository } from "typeorm";
import { Product } from "../products/product.entity";
import { AuditService } from "../management/audit.service";
import { ProductPhoto } from "./photo.entity";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB por foto
const META = { jpeg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47] };

export interface PhotoUpload {
  sku: string;
  storeId?: number;
  imageBase64: string;
}

export interface DatasetStatus {
  sku: string;
  name: string;
  fotos: number;
  prontoParaTreinar: boolean;
}

/**
 * Coleta de fotos de produtos para treinamento do modelo de visão.
 * As imagens são salvas em disco no formato de dataset de classificação
 * do Ultralytics (<dir>/train/<sku>/N.jpg) — o lojista treina apontando
 * o notebook direto para a pasta, sem conversão.
 */
@Injectable()
export class PhotoStoreService {
  constructor(
    @InjectRepository(ProductPhoto) private readonly repo: Repository<ProductPhoto>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    private readonly audit: AuditService
  ) {}

  private photosDir(): string {
    return process.env.SUPERPOS_PHOTOS_DIR ?? path.join(process.cwd(), "photos");
  }

  private skuDir(sku: string): string {
    const safe = sku.replace(/[^A-Za-z0-9_-]/g, "_");
    return path.join(this.photosDir(), "train", safe);
  }

  private decodeAndValidate(imageBase64: string): Buffer {
    const buf = Buffer.from(imageBase64.replace(/^data:image\/(jpeg|png);base64,/, ""), "base64");
    if (buf.length === 0) throw new NotFoundException("imagem vazia");
    if (buf.length > MAX_BYTES) throw new PayloadTooLargeException("imagem acima de 5 MB");
    const isJpeg = META.jpeg.every((b, i) => buf[i] === b);
    const isPng = META.png.every((b, i) => buf[i] === b);
    if (!isJpeg && !isPng) throw new NotFoundException("formato inválido: envie JPEG ou PNG");
    return buf;
  }

  async save(upload: PhotoUpload): Promise<ProductPhoto> {
    const product = await this.products.findOne({ where: { sku: upload.sku, active: true } });
    if (!product) throw new NotFoundException("produto não catalogado: " + upload.sku);
    const buf = this.decodeAndValidate(upload.imageBase64);

    const dir = this.skuDir(upload.sku);
    await mkdir(dir, { recursive: true });
    const ext = buf[0] === 0x89 ? "png" : "jpg";
    const filename = `${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`;
    await writeFile(path.join(dir, filename), buf);

    const photo = await this.repo.save(
      this.repo.create({
        sku: upload.sku,
        storeId: upload.storeId ?? null,
        path: path.join("train", upload.sku.replace(/[^A-Za-z0-9_-]/g, "_"), filename),
        bytes: buf.length,
        at: new Date(),
      })
    );
    await this.audit.record(null, "vision.photo.uploaded", { sku: upload.sku, id: photo.id, bytes: buf.length });
    return photo;
  }

  /** Contagem por produto do catálogo — mostra o que falta fotografar. */
  async status(): Promise<DatasetStatus[]> {
    const products = await this.products.find({ where: { active: true }, order: { name: "ASC" } });
    const counts = await this.repo
      .createQueryBuilder("p")
      .select("p.sku", "sku")
      .addSelect("COUNT(*)", "fotos")
      .groupBy("p.sku")
      .getRawMany<{ sku: string; fotos: string }>();
    const bySku = new Map(counts.map((c) => [c.sku, Number(c.fotos)]));
    const MIN_FOTOS = Number(process.env.SUPERPOS_PHOTOS_MIN ?? 100);
    return products.map((p) => ({
      sku: p.sku,
      name: p.name,
      fotos: bySku.get(p.sku) ?? 0,
      prontoParaTreinar: (bySku.get(p.sku) ?? 0) >= MIN_FOTOS,
    }));
  }

  async remove(photoId: number): Promise<void> {
    const photo = await this.repo.findOne({ where: { id: photoId } });
    if (!photo) throw new NotFoundException("foto inexistente");
    await unlink(path.join(this.photosDir(), photo.path)).catch(() => undefined);
    await this.repo.remove(photo);
    await this.audit.record(null, "vision.photo.deleted", { id: photoId, sku: photo.sku });
  }

  /** Arquivo do dataset em disco (usado pelo provedor ONNX para as classes). */
  async listSkusWithPhotos(): Promise<string[]> {
    const rows = await this.repo
      .createQueryBuilder("p")
      .select("DISTINCT p.sku", "sku")
      .getRawMany<{ sku: string }>();
    return rows.map((r) => r.sku);
  }

  async readPhotoBytes(photo: ProductPhoto): Promise<Buffer> {
    return readFile(path.join(this.photosDir(), photo.path));
  }
}
