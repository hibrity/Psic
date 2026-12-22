import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Sale } from "../sales/sale.entity";
import { Totem } from "./management.entity";
import { AuditService } from "./audit.service";
import { Roles, RolesGuard } from "./roles.guard";

/** Resumo operacional: vendas, faturamento, totens ativos, conflitos. */
@Controller("dashboard")
@UseGuards(RolesGuard)
export class DashboardController {
  constructor(
    @InjectRepository(Sale) private readonly sales: Repository<Sale>,
    @InjectRepository(Totem) private readonly totems: Repository<Totem>,
    private readonly audit: AuditService
  ) {}

  @Get()
  @Roles("ADMIN", "MANAGER")
  async summary(@Query("storeId") storeId?: string) {
    const sales = await this.sales.find();
    const confirmadas = sales.filter((s) => s.status === "CONFIRMED");
    const now = Date.now();
    const ativoLimiteMs = 5 * 60 * 1000;
    const totems = await this.totems.find();
    return {
      vendasConfirmadas: confirmadas.length,
      faturamentoCents: confirmadas.reduce((acc, s) => acc + s.totalCents, 0),
      descontosCents: sales.reduce((acc, s) => acc + s.discountCents, 0),
      conflitos: sales.filter((s) => s.status === "CONFLICT").length,
      porOrigem: {
        PDV: confirmadas.filter((s) => s.origin === "PDV").length,
        TOTEM: confirmadas.filter((s) => s.origin === "TOTEM").length,
        SCAN: confirmadas.filter((s) => s.origin === "SCAN").length,
      },
      totemsAtivos: totems.filter(
        (t) => t.active && t.lastSeenAt != null && now - new Date(t.lastSeenAt).getTime() < ativoLimiteMs
      ).length,
      totemsTotal: totems.length,
      storeId: storeId ? Number(storeId) : null,
    };
  }

  @Get("audit")
  @Roles("ADMIN", "MANAGER")
  auditLog() {
    return this.audit.list();
  }
}
