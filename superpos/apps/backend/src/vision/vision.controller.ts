import { Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Post } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsIn, IsInt, IsOptional, IsString } from "class-validator";
import { Repository } from "typeorm";
import { VisionAttempt } from "./vision.entity";
import { Product } from "../products/product.entity";
import { AuditService } from "../management/audit.service";
import { OnnxVisionProvider } from "./onnx.provider";
import { PhotoStoreService, type DatasetStatus, type PhotoUpload } from "./photo-store.service";
import { ProductPhoto } from "./photo.entity";
import { Roles, RolesGuard } from "../management/roles.guard";
import { UseGuards } from "@nestjs/common";

export class RecognizeDto {
  /** Frame JPEG/PNG em base64 — processado em memória e descartado. */
  @IsString() imageBase64: string;
  @IsOptional() @IsInt() storeId?: number;
}

export class ConfirmDto {
  @IsIn(["yes", "no"]) accepted: "yes" | "no";
  @IsOptional() @IsString() sku?: string;
}

export interface VisionCandidate {
  attemptId: number;
  sku: string | null;
  name: string | null;
  confidence: number;
  provider: string;
}

/**
 * Provedor de visão computacional — P&D. Implementações reais (YOLO/ONNX,
 * API externa) entram aqui, atrás da interface, sem tocar no resto.
 */
export interface VisionProvider {
  readonly name: string;
  recognize(imageBase64: string): Promise<{ skuGuess: string | null; confidence: number }>;
}

/**
 * Provedor MOCK determinístico — para desenvolvimento e testes de fluxo.
 * Deriva uma "assinatura" do hash da imagem e escolhe um produto do catálogo;
 * a confiança varia para exercitar a confirmação humana. NÃO reconhece nada
 * de verdade e nunca deve habilitado em produção.
 */
@Injectable()
export class MockVisionProvider implements VisionProvider {
  readonly name = "mock";

  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  async recognize(imageBase64: string): Promise<{ skuGuess: string | null; confidence: number }> {
    let h = 0;
    for (let i = 0; i < Math.min(imageBase64.length, 4096); i++) {
      h = (Math.imul(31, h) + imageBase64.charCodeAt(i)) | 0;
    }
    const products = await this.products.find({ where: { active: true } });
    if (products.length === 0) return { skuGuess: null, confidence: 0 };
    const pick = products[Math.abs(h) % products.length];
    const confidence = 0.4 + (Math.abs(h >> 8) % 100) / 166; // ~0.4..1.0
    return { skuGuess: pick.sku, confidence: Number(confidence.toFixed(2)) };
  }
}

/**
 * Módulo isolado e OPCIONAL (P&D). Desativado por padrão:
 * só funciona com SUPERPOS_VISION_ENABLED=true. Sem confirmação humana
 * o item não entra no carrinho; imagens brutas não são persistidas.
 */
@Injectable()
export class VisionService {
  constructor(
    private readonly mock: MockVisionProvider,
    private readonly onnx: OnnxVisionProvider,
    @InjectRepository(VisionAttempt) private readonly attempts: Repository<VisionAttempt>,
    private readonly audit: AuditService
  ) {}

  enabled(): boolean {
    return process.env.SUPERPOS_VISION_ENABLED === "true";
  }

  /** Provedor ativo: ONNX real quando SUPERPOS_VISION_MODEL está definido; mock caso contrário. */
  private provider(): VisionProvider {
    return this.onnx.modelPath() ? this.onnx : this.mock;
  }

  async recognize(dto: RecognizeDto): Promise<VisionCandidate> {
    const activeProvider = this.provider();
    const result = await activeProvider.recognize(dto.imageBase64);
    const attempt = await this.attempts.save(
      this.attempts.create({
        at: new Date(),
        storeId: dto.storeId ?? null,
        skuGuess: result.skuGuess,
        confidence: result.confidence,
        provider: activeProvider.name,
        accepted: null,
      })
    );
    return {
      attemptId: attempt.id,
      sku: result.skuGuess,
      confidence: result.confidence,
      provider: await this.providerName(),
      name: null,
    };
  }

  private async providerName(): Promise<string> {
    return this.onnx.modelPath() ? this.onnx.name : this.mock.name;
  }

  async confirm(attemptId: number, dto: ConfirmDto): Promise<VisionAttempt> {
    const attempt = await this.attempts.findOne({ where: { id: attemptId } });
    if (!attempt) throw new NotFoundException("tentativa inexistente");
    attempt.accepted = dto.accepted;
    if (dto.accepted === "yes" && dto.sku) attempt.skuGuess = dto.sku;
    const saved = await this.attempts.save(attempt);
    await this.audit.record(null, "vision.attempt.confirmed", {
      attemptId, accepted: dto.accepted, confidence: attempt.confidence,
    });
    return saved;
  }

  async metrics(): Promise<{ total: number; aceitos: number; rejeitados: number; pendentes: number; taxaAceitacao: number }> {
    const all = await this.attempts.find();
    const aceitos = all.filter((a) => a.accepted === "yes").length;
    const rejeitados = all.filter((a) => a.accepted === "no").length;
    const pendentes = all.filter((a) => a.accepted == null).length;
    const decididos = aceitos + rejeitados;
    return {
      total: all.length,
      aceitos,
      rejeitados,
      pendentes,
      taxaAceitacao: decididos === 0 ? 0 : Number((aceitos / decididos).toFixed(2)),
    };
  }
}

@Controller("vision")
export class VisionController {
  constructor(
    private readonly vision: VisionService,
    private readonly photos: PhotoStoreService
  ) {}

  /**
   * Coleta de fotos do catálogo para treinamento (pipeline 100% do lojista).
   * Fotos vão para disco em formato de dataset Ultralytics: train/<sku>/*.jpg
   * Exige papel ADMIN/GERENTE/OPERADOR (não é pública).
   */
  @Post("photos")
  @UseGuards(RolesGuard)
  @Roles("ADMIN", "MANAGER", "OPERATOR")
  async uploadPhoto(@Body() dto: PhotoUpload): Promise<ProductPhoto> {
    return this.photos.save(dto);
  }

  @Get("photos/status")
  @UseGuards(RolesGuard)
  @Roles("ADMIN", "MANAGER", "OPERATOR")
  async photoStatus(): Promise<DatasetStatus[]> {
    return this.photos.status();
  }

  @Post("photos/:id/delete")
  @UseGuards(RolesGuard)
  @Roles("ADMIN", "MANAGER")
  async deletePhoto(@Param("id") id: string): Promise<{ ok: true }> {
    await this.photos.remove(Number(id));
    return { ok: true };
  }

  @Post("recognize")
  async recognize(@Body() dto: RecognizeDto): Promise<VisionCandidate> {
    if (!this.vision.enabled()) {
      throw new ForbiddenException("visão computacional desativada (SUPERPOS_VISION_ENABLED!=true) — módulo P&D");
    }
    return this.vision.recognize(dto);
  }

  @Post("attempts/:id/confirm")
  async confirm(@Param("id") id: string, @Body() body: ConfirmDto) {
    if (!this.vision.enabled()) throw new ForbiddenException("módulo P&D desativado");
    return this.vision.confirm(Number(id), body);
  }

  @Get("metrics")
  async metrics() {
    if (!this.vision.enabled()) throw new ForbiddenException("módulo P&D desativado");
    return this.vision.metrics();
  }
}
