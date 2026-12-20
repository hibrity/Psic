import { Body, Controller, Get, Post } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsString } from "class-validator";
import { Repository } from "typeorm";
import { Category } from "./product.entity";

class CreateCategoryDto {
  @IsString()
  name: string;
}

@Controller("categories")
export class CategoryController {
  constructor(@InjectRepository(Category) private readonly repo: Repository<Category>) {}

  @Get()
  list(): Promise<Category[]> {
    return this.repo.find({ order: { name: "ASC" } });
  }

  @Post()
  create(@Body() dto: CreateCategoryDto): Promise<Category> {
    return this.repo.save(this.repo.create(dto));
  }
}
