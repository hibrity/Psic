import { Body, Controller, ForbiddenException, Get, Injectable, Param, Post, Query } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsArray, IsIn, IsInt, IsOptional, IsString, Min } from "class-validator";
import { MoreThanOrEqual, Repository } from "typeorm";
import { DeviceEvent, IotSession } from "./iot.entity";
import { AuditService } from "../management/audit.service";

export class DeviceEventDto {
  @IsString() deviceId: string;
  @IsIn(["ITEM_SCANNED", "ITEM_REMOVED", "GATE_ALARM", "HEARTBEAT"]) type: string;
  @IsOptional() @IsString() sku?: string;
  @IsOptional() @IsInt() @Min(1) qty?: number;
  @IsOptional() @IsInt() storeId?: number;
  @IsOptional() @IsInt() sessionId?: number;
  @IsOptional() raw?: Record<string, unknown>;
}

export class StartSessionDto {
  @IsInt() @Min(1) storeId: number;
  @IsArray() items: { sku: string; qty: number }[];
}

export interface Divergence {
  sku: string;
  kind: "FALTANDO" | "EXTRA";
  expected: number;
  seen: number;
}

export interface ValidationResult {
  sessionId: number;
  status: "VALIDATED" | "DIVERGENT" | "MANUAL";
  divergences: Divergence[];
  manualMode: boolean;
}

/**
 * Adaptadores de dispositivos IoT. Cada família de hardware implementa
 * SensorAdapter (normaliza o payload do fabricante para DeviceEventDto).
 * O adaptador NUNCA envia comandos ao hardware: nesta camada o fluxo é
 * somente leitura (eventos → validação).
 */
export interface SensorAdapter {
  readonly vendor: string;
  normalize(payload: Record<string, unknown>): DeviceEventDto | null;
}

@Injectable()
export class GenericSensorAdapter implements SensorAdapter {
  readonly vendor = "generic";
  normalize(payload: Record<string, unknown>): DeviceEventDto | null {
    const type = String(payload.type ?? "").toUpperCase();
    if (!["ITEM_SCANNED", "ITEM_REMOVED", "GATE_ALARM", "HEARTBEAT"].includes(type)) return null;
    return {
      deviceId: String(payload.deviceId ?? "unknown"),
      type: type as DeviceEventDto["type"],
      sku: payload.sku ? String(payload.sku) : undefined,
      qty: payload.qty ? Number(payload.qty) : 1,
      storeId: payload.storeId ? Number(payload.storeId) : undefined,
      sessionId: payload.sessionId ? Number(payload.sessionId) : undefined,
      raw: payload,
    };
  }
}

/**
 * SIMULADOR — somente para desenvolvimento/testes. Gera eventos sintéticos
 * em memória; não tem caminho algum para hardware real (sem serial, sem rede
 * externa). Ativo apenas com SUPERPOS_IOT_SIMULATOR=true.
 */
@Injectable()
export class SimulatorAdapter {
  readonly vendor = "simulator";
  enabled(): boolean {
    return process.env.SUPERPOS_IOT_SIMULATOR === "true";
  }
  synthesize(sku: string, qty = 1): DeviceEventDto {
    return { deviceId: "sim-01", type: "ITEM_SCANNED", sku, qty };
  }
}

@Injectable()
export class IotService {
  /** Janela sem heartbeat que ativa o modo manual seguro (5 min). */
  private static MANUAL_TIMEOUT_MS = 5 * 60 * 1000;

  constructor(
    @InjectRepository(DeviceEvent) private readonly events: Repository<DeviceEvent>,
    @InjectRepository(IotSession) private readonly sessions: Repository<IotSession>,
    private readonly audit: AuditService,
    private readonly generic: GenericSensorAdapter
  ) {}

  private deviceKey(): string {
    return process.env.SUPERPOS_IOT_DEVICE_KEY ?? "dev-device-key";
  }

  authorizeDevice(key: string | undefined): void {
    if (key !== this.deviceKey()) throw new ForbiddenException("chave de dispositivo inválida");
  }

  async ingest(dto: DeviceEventDto): Promise<DeviceEvent> {
    const normalized = this.generic.normalize({ ...dto, raw: dto.raw ?? dto }) ?? dto;
    const event = await this.events.save(
      this.events.create({
        at: new Date(),
        deviceId: normalized.deviceId,
        storeId: normalized.storeId ?? null,
        sessionId: normalized.sessionId ?? null,
        type: normalized.type,
        sku: normalized.sku ?? null,
        qty: normalized.qty ?? 1,
        raw: JSON.stringify(normalized.raw ?? {}).slice(0, 2000),
      })
    );
    if (event.type === "GATE_ALARM") {
      await this.audit.record(null, "iot.gate_alarm", { deviceId: event.deviceId, sessionId: event.sessionId });
    }
    return event;
  }

  listEvents(limit = 100): Promise<DeviceEvent[]> {
    return this.events.find({ order: { at: "DESC" }, take: Math.min(limit, 500) });
  }

  async startSession(dto: StartSessionDto): Promise<IotSession> {
    const session = await this.sessions.save(
      this.sessions.create({
        startedAt: new Date(),
        storeId: dto.storeId,
        expectedItems: dto.items,
        status: "OPEN",
      })
    );
    await this.audit.record(null, "iot.session.started", { sessionId: session.id, items: dto.items.length });
    return session;
  }

  /** Coração do antifurto: compara itens esperados × eventos dos sensores. */
  async validate(sessionId: number): Promise<ValidationResult> {
    const session = await this.sessions.findOne({ where: { id: sessionId } });
    if (!session) throw new ForbiddenException("sessão inexistente");

    const manualMode = await this.manualModeActive(session.storeId);
    const seen = new Map<string, number>();
    const evts = await this.events.find({ where: { sessionId } });
    for (const e of evts) {
      if (!e.sku) continue;
      const delta = e.type === "ITEM_REMOVED" ? -e.qty : e.qty;
      seen.set(e.sku, (seen.get(e.sku) ?? 0) + delta);
    }

    const divergences: Divergence[] = [];
    for (const item of session.expectedItems) {
      const got = seen.get(item.sku) ?? 0;
      if (got < item.qty) divergences.push({ sku: item.sku, kind: "FALTANDO", expected: item.qty, seen: got });
    }
    const expectedSkus = new Set(session.expectedItems.map((i) => i.sku));
    for (const [sku, got] of seen) {
      if (!expectedSkus.has(sku) && got > 0) {
        divergences.push({ sku, kind: "EXTRA", expected: 0, seen: got });
      }
    }

    session.status = divergences.length === 0 ? "VALIDATED" : "DIVERGENT";
    if (manualMode) session.status = "MANUAL";
    session.closedAt = new Date();
    await this.sessions.save(session);
    await this.audit.record(null, "iot.session.validated", {
      sessionId, status: session.status, divergences: divergences.length,
    });
    return { sessionId, status: session.status, divergences, manualMode };
  }

  /** Modo manual seguro: sem heartbeat recente (janela de 5 min) na loja. */
  async manualModeActive(storeId: number | null): Promise<boolean> {
    const since = new Date(Date.now() - IotService.MANUAL_TIMEOUT_MS);
    const recent = await this.events.count({
      where: { type: "HEARTBEAT", at: MoreThanOrEqual(since), ...(storeId != null ? { storeId } : {}) },
    });
    return recent === 0;
  }

  listSessions(): Promise<IotSession[]> {
    return this.sessions.find({ order: { startedAt: "DESC" }, take: 50 });
  }
}

@Controller("iot")
export class IotController {
  constructor(private readonly iot: IotService, private readonly simulator: SimulatorAdapter) {}

  /** Ingestão de eventos de sensores — autenticada por chave de dispositivo. */
  @Post("events")
  async event(@Body() dto: DeviceEventDto, @Query("key") key?: string) {
    this.iot.authorizeDevice(key);
    return this.iot.ingest(dto);
  }

  @Get("events")
  events(@Query("limit") limit?: string) {
    return this.iot.listEvents(limit ? Number(limit) : 100);
  }

  @Post("sessions")
  startSession(@Body() dto: StartSessionDto) {
    return this.iot.startSession(dto);
  }

  @Get("sessions")
  sessions() {
    return this.iot.listSessions();
  }

  @Post("sessions/:id/validate")
  async validate(@Param("id") id: string) {
    return this.iot.validate(Number(id));
  }

  /**
   * Simulador de dispositivos — SOMENTE desenvolvimento (env explícita).
   * Gera um evento sintético; não toca em hardware real.
   */
  @Post("simulate")
  simulate(@Body() body: { sku?: string; qty?: number }) {
    if (!this.simulator.enabled()) {
      throw new ForbiddenException("simulador desativado (SUPERPOS_IOT_SIMULATOR!=true)");
    }
    return this.iot.ingest(this.simulator.synthesize(body.sku ?? "7890000000017", body.qty ?? 1));
  }
}
