import { Body, Controller, Post } from "@nestjs/common";
import { ArrayMinSize, IsArray, ValidateNested } from "class-validator";
import { Type } from "class-transformer";
import { CreateSaleDto } from "../sales/sales.controller";
import { SalesService } from "../sales/sales.service";

export class SyncBatchDto {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CreateSaleDto)
  sales: CreateSaleDto[];
}

export interface SyncResult {
  clientSaleId: string;
  status: "CONFIRMED" | "DUPLICATED" | "CONFLICT";
  saleId?: number;
  receiptCode?: string;
  conflictReason?: string;
}

@Controller("sync")
export class SyncController {
  constructor(private readonly sales: SalesService) {}

  /**
   * Ingestão da fila offline. Cada venda é processada de forma independente e
   * idempotente; o resultado é por item para o frontend resolver a fila:
   *   CONFIRMED  — criada agora (remove da fila)
   *   DUPLICATED — já existia com o mesmo payload (remove da fila)
   *   CONFLICT   — divergência (vai para a fila de conflitos do admin)
   */
  @Post("batch")
  async batch(@Body() dto: SyncBatchDto): Promise<{ results: SyncResult[] }> {
    const results: SyncResult[] = [];
    for (const input of dto.sales) {
      try {
        const outcome = await this.sales.create({ ...input, live: false });
        const conflicted = outcome.conflict != null || outcome.sale.status === "CONFLICT";
        results.push({
          clientSaleId: input.clientSaleId,
          status: conflicted ? "CONFLICT" : outcome.duplicated ? "DUPLICATED" : "CONFIRMED",
          saleId: outcome.sale.id,
          receiptCode: outcome.sale.receiptCode,
          conflictReason: outcome.conflict ?? outcome.sale.conflictReason ?? undefined,
        });
      } catch (e) {
        results.push({
          clientSaleId: input.clientSaleId,
          status: "CONFLICT",
          conflictReason: String((e as Error).message ?? e).slice(0, 200),
        });
      }
    }
    return { results };
  }
}
