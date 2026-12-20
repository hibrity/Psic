import { Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Product } from "../products/product.entity";
import type { VisionProvider } from "./vision.controller";

export interface VisionPrediction {
  skuGuess: string | null;
  confidence: number;
}

const IMG = 224;
const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD = [0.229, 0.224, 0.225];

/**
 * Provedor REAL de visão computacional: roda um modelo ONNX exportado
 * (classificação YOLO — ex.: yolov8n-cls treinado com as fotos coletadas
 * pelo próprio app). Ativo quando SUPERPOS_VISION_MODEL aponta para o
 * arquivo .onnx; caso contrário o sistema usa o mock.
 *
 * Pré-processamento idêntico ao treino padrão: JPEG → RGB 224×224
 * (resize bilinear) → normalização ImageNet. A ordem das classes do
 * modelo é a alfabética das pastas train/<sku> do dataset.
 */
@Injectable()
export class OnnxVisionProvider implements VisionProvider {
  readonly name = "onnx";
  private session: import("onnxruntime-node").InferenceSession | null = null;

  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  modelPath(): string | null {
    return process.env.SUPERPOS_VISION_MODEL ?? null;
  }

  async available(): Promise<boolean> {
    const p = this.modelPath();
    if (!p) return false;
    try {
      const fs = await import("node:fs/promises");
      await fs.access(p);
      return true;
    } catch {
      return false;
    }
  }

  private async getSession(): Promise<import("onnxruntime-node").InferenceSession> {
    if (!this.session) {
      const ort = await import("onnxruntime-node");
      this.session = await ort.InferenceSession.create(this.modelPath() as string, {
        executionProviders: ["cpu"],
      });
    }
    return this.session;
  }

  async recognize(imageBase64: string): Promise<VisionPrediction> {
    if (!(await this.available())) {
      throw new ServiceUnavailableException(
        "modelo ONNX não configurado: defina SUPERPOS_VISION_MODEL com o caminho do .onnx treinado"
      );
    }
    const ort = await import("onnxruntime-node");
    const session = await this.getSession();
    const input = this.preprocess(imageBase64);

    const feeds: Record<string, import("onnxruntime-common").Tensor> = {
      [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, IMG, IMG]),
    };
    const results = await session.run(feeds);
    const output = results[session.outputNames[0]];
    const logits = output.data as Float32Array;

    // softmax estável → classe com maior probabilidade
    let max = -Infinity;
    for (const v of logits) if (v > max) max = v;
    let sum = 0;
    const exps = Array.from(logits, (v) => Math.exp(v - max));
    for (const e of exps) sum += e;

    let bestIdx = 0;
    for (let i = 1; i < exps.length; i++) if (exps[i] > exps[bestIdx]) bestIdx = i;
    const confidence = exps[bestIdx] / sum;

    // Classes do modelo seguem a ordem alfabética das pastas train/<sku>
    const skus = (await this.listDatasetClasses()).sort();
    const skuGuess = skus[bestIdx] ?? null;
    if (!skuGuess) throw new NotFoundException("modelo sem classes conhecidas");
    return { skuGuess, confidence: Number(confidence.toFixed(4)) };
  }

  private async listDatasetClasses(): Promise<string[]> {
    const rows = await this.products.query("SELECT DISTINCT sku FROM product_photos");
    return (rows as { sku: string }[]).map((r) => r.sku);
  }

  /** JPEG → RGB 224×224 normalizado (ImageNet), layout CHW. */
  private preprocess(imageBase64: string): Float32Array {
    const buf = Buffer.from(imageBase64.replace(/^data:image\/\w+;base64,/, ""), "base64");
    let decoded: { width: number; height: number; data: Uint8Array };
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const jpeg = require("jpeg-js") as typeof import("jpeg-js");
      decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
    } catch {
      throw new NotFoundException("imagem JPEG inválida");
    }
    if (decoded.width < 8 || decoded.height < 8) throw new NotFoundException("imagem pequena demais");

    const tensor = new Float32Array(3 * IMG * IMG);
    for (let y = 0; y < IMG; y++) {
      const sy = Math.min(decoded.height - 1, Math.floor((y * decoded.height) / IMG));
      for (let x = 0; x < IMG; x++) {
        const sx = Math.min(decoded.width - 1, Math.floor((x * decoded.width) / IMG));
        const src = (sy * decoded.width + sx) * 4; // RGBA
        const dst = y * IMG + x;
        tensor[0 * IMG * IMG + dst] = (decoded.data[src] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
        tensor[1 * IMG * IMG + dst] = (decoded.data[src + 1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
        tensor[2 * IMG * IMG + dst] = (decoded.data[src + 2] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
      }
    }
    return tensor;
  }
}
