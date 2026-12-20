import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Like, Repository } from "typeorm";
import { Product } from "./product.entity";
import type { CreateProductDto, UpdateProductDto } from "./products.controller";

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product) private readonly repo: Repository<Product>
  ) {}

  list(search?: string): Promise<Product[]> {
    if (search) {
      return this.repo.find({
        where: [
          { sku: Like("%" + search + "%") },
          { name: Like("%" + search + "%") },
        ],
        order: { name: "ASC" },
      });
    }
    return this.repo.find({ order: { name: "ASC" } });
  }

  bySku(sku: string): Promise<Product | null> {
    return this.repo.findOne({ where: { sku } });
  }

  byIds(ids: number[]): Promise<Product[]> {
    return this.repo.findByIds(ids);
  }

  async create(dto: CreateProductDto): Promise<Product> {
    const existing = await this.repo.findOne({ where: { sku: dto.sku } });
    if (existing) throw new Error("SKU já cadastrado: " + dto.sku);
    return this.repo.save(this.repo.create({ active: true, ...dto }));
  }

  async update(id: number, dto: UpdateProductDto): Promise<Product | null> {
    await this.repo.update(id, dto);
    return this.repo.findOne({ where: { id } });
  }

  /** Baixa de estoque atômica: só decresce se houver saldo suficiente. */
  async tryDecrementStock(productId: number, qty: number): Promise<boolean> {
    const res = await this.repo
      .createQueryBuilder()
      .update(Product)
      .set({ stock: () => "stock - " + Math.round(qty) })
      .where("id = :id AND stock >= :qty", { id: productId, qty })
      .execute();
    return (res.affected ?? 0) > 0;
  }
}
