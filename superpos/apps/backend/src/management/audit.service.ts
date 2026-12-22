import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { AuditLog } from "./management.entity";
import type { AuthUser } from "./auth.service";

/** Registro de auditoria das operações importantes (quem, o quê, quando). */
@Injectable()
export class AuditService {
  constructor(@InjectRepository(AuditLog) private readonly repo: Repository<AuditLog>) {}

  async record(user: AuthUser | null, action: string, detail?: unknown): Promise<void> {
    await this.repo.save(
      this.repo.create({
        at: new Date(),
        userEmail: user?.email ?? null,
        action,
        detail: detail == null ? null : JSON.stringify(detail).slice(0, 2000),
      })
    );
  }

  list(limit = 100): Promise<AuditLog[]> {
    return this.repo.find({ order: { at: "DESC" }, take: Math.min(limit, 500) });
  }
}
