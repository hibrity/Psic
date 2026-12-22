// Guarda de risco do POS (comerciante) — camadas A e B do design de segurança:
// A) valida o pagamento offline contra um snapshot em cache da conta do pagador
//    (saldo e sequência vistos na última sincronização);
// B) aplica limites configuráveis por transação/dia e por pagador desconhecido.
// Nada aqui aprova pagamento sozinho: cada camada pode bloquear, nunca liberar
// além do que a assinatura criptográfica já garante.
import type { PaymentRequest, PaymentProof } from "./payments";

export interface RiskConfig {
  maxPerTxUdrt: string;
  maxPerDayUdrt: string;
  unknownPayerMaxUdrt: string;
  requireKnownPayer: boolean;
}

export const DEFAULT_RISK: RiskConfig = {
  maxPerTxUdrt: "50000000",          // 50 DRT
  maxPerDayUdrt: "200000000",        // 200 DRT
  unknownPayerMaxUdrt: "5000000",    // 5 DRT
  requireKnownPayer: false,
};

export interface PayerSnapshot {
  balanceUdrt: string;
  lastSequence: string;
  seenAt: number;
}

export interface RiskDecision {
  accept: boolean;
  reasons: string[];
  warnings: string[];
}

export class PosRiskGuard {
  private dayTotal = new Map<string, { day: string; udrt: bigint }>();
  private processed = new Set<string>();
  private snapshots = new Map<string, PayerSnapshot>();

  constructor(private config: RiskConfig = DEFAULT_RISK) {}

  private dayKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  /** Chamado quando o POS tem rede (ou logo após um pagamento confirmado): atualiza o snapshot do pagador. */
  learnPayer(payerAddr: string, snap: PayerSnapshot): void {
    this.snapshots.set(payerAddr, snap);
  }

  /** Avalia um pagamento offline antes do comerciante aceitar o comprovante. */
  evaluate(req: PaymentRequest, proof: PaymentProof, now = Date.now()): RiskDecision {
    const reasons: string[] = [];
    const warnings: string[] = [];
    const amount = BigInt(req.amountUdrt);

    if (this.processed.has(req.paymentId)) reasons.push("pagamento repetido (replay)");

    if (amount > BigInt(this.config.maxPerTxUdrt)) reasons.push("acima do limite por transação");

    const day = this.dayKey();
    const acc = this.dayTotal.get(proof.payerAddr);
    const todayTotal = acc && acc.day === day ? acc.udrt : 0n;
    if (todayTotal + amount > BigInt(this.config.maxPerDayUdrt)) reasons.push("acima do limite diário do pagador");

    const snap = this.snapshots.get(proof.payerAddr);
    if (!snap) {
      if (amount > BigInt(this.config.unknownPayerMaxUdrt)) reasons.push("pagador desconhecido acima do limite");
      if (this.config.requireKnownPayer) reasons.push("política exige pagador conhecido");
      warnings.push("pagador sem histórico neste POS — risco de crédito maior");
    } else {
      if (BigInt(snap.balanceUdrt) < amount) reasons.push("saldo em cache do pagador insuficiente");
      const ageMin = Math.round((now - snap.seenAt) / 60000);
      warnings.push(`pagador conhecido (snapshot de ${ageMin} min atrás)`);
    }

    if (reasons.length === 0) {
      this.processed.add(req.paymentId);
      this.dayTotal.set(proof.payerAddr, { day, udrt: todayTotal + amount });
    }
    return { accept: reasons.length === 0, reasons, warnings };
  }
}
