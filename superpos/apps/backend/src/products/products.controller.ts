import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from "@nestjs/common";
import { IsBoolean, IsInt, IsOptional, IsString, Min } from "class-validator";
import { Product } from "./product.entity";
import { ProductsService } from "./products.service";

export class CreateProductDto {
  @IsString()
  sku: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsInt()
  categoryId?: number;

  @IsInt()
  @Min(0)
  priceCents: number;

  @IsInt()
  @Min(0)
  stock: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateProductDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsInt() @Min(0) priceCents?: number;
  @IsOptional() @IsInt() @Min(0) stock?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() categoryId?: number;
}

@Controller("products")
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query("search") search?: string): Promise<Product[]> {
    return this.products.list(search);
  }

  @Get("sku/:sku")
  async bySku(@Param("sku") sku: string): Promise<Product> {
    const p = await this.products.bySku(sku);
    if (!p) throw new NotFoundException("produto não encontrado: " + sku);
    return p;
  }

  @Post()
  create(@Body() dto: CreateProductDto): Promise<Product> {
    return this.products.create(dto);
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() dto: UpdateProductDto): Promise<Product> {
    const p = await this.products.update(Number(id), dto);
    if (!p) throw new NotFoundException("produto não existe");
    return p;
  }
}
