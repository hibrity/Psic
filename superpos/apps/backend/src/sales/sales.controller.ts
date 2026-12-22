import { BadRequestException, Body, Controller, ConflictException, Get, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Min, ValidateNested } from "class-validator";
import { Type } from "class-transformer";
import { Sale } from "./sale.entity";
import { SalesService, type CreateSaleInput, type SaleOutcome } from "./sales.service";
import { AuditService } from "../management/audit.service";

export class SaleItemDto {
  @IsInt() productId: number;
  @IsInt() @Min(1) qty: number;
}

export class CreateSaleDto implements CreateSaleInput {
  @IsString() clientSaleId: string;
  @IsIn(["PDV", "TOTEM", "SCAN"]) origin: "PDV" | "TOTEM" | "SCAN";
  @IsOptional() @IsInt() storeId?: number;
  @IsOptional() @IsInt() totemId?: number;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => SaleItemDto)
  items: SaleItemDto[];
  @IsOptional() @IsString() paymentMethod?: string;
}

@Controller("sales")
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly audit: AuditService
  ) {}

  /** Cria venda ao vivo (PDV/totem/scan online). Idempotente por clientSaleId. */
  @Post()
  async create(@Body() dto: CreateSaleDto): Promise<Sale> {
    let outcome: SaleOutcome;
    try {
      outcome = await this.sales.create({ ...dto, live: true });
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (/estoque insuficiente|pagamento recusado/i.test(msg)) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }
    if (outcome.conflict) throw new ConflictException(outcome.conflict);
    await this.audit.record(null, "sale.created", {
      id: outcome.sale.id, origin: outcome.sale.origin, totalCents: outcome.sale.totalCents,
    });
    return outcome.sale;
  }

  @Get()
  list(@Query("limit") limit?: string): Promise<Sale[]> {
    return this.sales.list(limit ? Math.min(Number(limit), 200) : 50);
  }

  @Get(":id")
  get(@Param("id") id: string): Promise<Sale> {
    return this.sales.get(Number(id));
  }

  /** Resolve manualmente um conflito de sincronização (fila de conflitos do admin). */
  @Post(":id/resolve-conflict")
  async resolve(@Param("id") id: string): Promise<Sale> {
    const sale = await this.sales.resolveConflict(Number(id));
    if (!sale) throw new NotFoundException("conflito não existe ou já resolvido");
    await this.audit.record(null, "sale.conflict.resolved", { id: sale.id, receiptCode: sale.receiptCode });
    return sale;
  }
}
