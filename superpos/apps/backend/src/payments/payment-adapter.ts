import { Injectable } from "@nestjs/common";

export interface PaymentResult {
  status: "APPROVED" | "DECLINED";
  authCode?: string;
  message?: string;
}

/**
 * Contrato de pagamento — Fase 1 só usa o adaptador simulado. Gateways reais
 * (Pix, cartão) entram implementando esta interface, sem tocar no checkout.
 */
export interface PaymentAdapter {
  method: string;
  charge(amountCents: number, saleRef: string): Promise<PaymentResult>;
}

@Injectable()
export class SimulatedPaymentAdapter implements PaymentAdapter {
  readonly method = "simulado";

  async charge(amountCents: number, saleRef: string): Promise<PaymentResult> {
    if (amountCents <= 0) return { status: "DECLINED", message: "valor inválido" };
    // Determinístico para testes: referência terminando em "-decline" recusa.
    if (saleRef.endsWith("-decline")) {
      return { status: "DECLINED", message: "recusado pelo adquirente (simulado)" };
    }
    const authCode = "SIM-" + Math.abs(hash(saleRef + amountCents)).toString(36).toUpperCase().slice(0, 8);
    return { status: "APPROVED", authCode };
  }
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

@Injectable()
export class PaymentRegistry {
  private adapters = new Map<string, PaymentAdapter>();

  constructor(simulated: SimulatedPaymentAdapter) {
    this.register(simulated);
  }

  register(adapter: PaymentAdapter): void {
    this.adapters.set(adapter.method, adapter);
  }

  resolve(method: string): PaymentAdapter | null {
    return this.adapters.get(method) ?? null;
  }

  methods(): string[] {
    return [...this.adapters.keys()];
  }
}
