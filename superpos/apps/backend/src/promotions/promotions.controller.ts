import { Body, Controller, Get, Post } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsBoolean, IsInt, IsObject, IsOptional, IsString } from "class-validator";
import { Repository } from "typeorm";
import type { PromotionType } from "@superpos/shared";
import { Promotion } from "./promotion.entity";

class CreatePromotionDto {
  @IsString() name: string;
  @IsString() type: PromotionType;
  @IsObject() config: Record<string, number | string | undefined>;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() priority?: number;
}

@Controller("promotions")
export class PromotionsController {
  constructor(@InjectRepository(Promotion) private readonly repo: Repository<Promotion>) {}

  @Get()
  list(): Promise<Promotion[]> {
    return this.repo.find({ order: { priority: "DESC" } });
  }

  @Post()
  create(@Body() dto: CreatePromotionDto): Promise<Promotion> {
    return this.repo.save(this.repo.create({ active: true, priority: 0, ...dto }));
  }
}
