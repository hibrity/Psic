// Driver do pagamento Droite Pay — orquestra os dois papéis sobre qualquer
// transporte (BLE GATT, QR ou memória nos testes).
// IMPORTANTE: este módulo nunca toca em chave privada. O comprovante chega aqui
// já assinado pelo chamador (UI/vault), que é quem protege a chave.
import { PayLink, type BleTransport } from "./protocol";
import {
  type PaymentRequest, type PaymentProof, type PaymentMsg,
  verifyPaymentRequest, verifyPaymentProof,
} from "./payments";
import { newHello } from "./session";

export interface PayerFlowResult {
  paymentId: string;
  accepted: boolean;
  reasons: string[];
  warnings: string[];
}

export interface PayerFlowOptions {
  conn: import("./protocol").BleConnection;
  myDeviceId: string;
  mtu: number;
  /** Valida e pede confirmação do usuário (PIN/biometria) — decide se assina. */
  onRequest: (req: PaymentRequest) => Promise<{ approved: boolean; proof?: PaymentProof }>;
  onClosed?: () => void;
}

/** Pagador: handshake → PAY_REQUEST → confirmação → PAY_PROOF → RECEIPT_OK. */
export async function payerFlow(opts: PayerFlowOptions): Promise<PayerFlowResult> {
  const link = await PayLink.open(opts.conn, opts.myDeviceId, "payer", opts.mtu);
  try {
    const reqMsg = (await link.receive("PAY_REQUEST", 20_000)) as Extract<PaymentMsg, { type: "PAY_REQUEST" }>;
    verifyPaymentRequest(reqMsg.payload);
    const decision = await opts.onRequest(reqMsg.payload);
    if (!decision.approved || !decision.proof) {
      return { paymentId: reqMsg.payload.paymentId, accepted: false, reasons: ["recusado pelo usuário"], warnings: [] };
    }
    await link.send({ type: "PAY_PROOF", payload: decision.proof });
    const receipt = (await link.receive("RECEIPT_OK", 20_000)) as Extract<PaymentMsg, { type: "RECEIPT_OK" }>;
    return {
      paymentId: receipt.payload.paymentId,
      accepted: receipt.payload.accepted,
      reasons: receipt.payload.reasons,
      warnings: receipt.payload.warnings,
    };
  } finally {
    link.close();
  }
}

export interface MerchantFlowOptions {
  conn: import("./protocol").BleConnection;
  myDeviceId: string;
  mtu: number;
  request: PaymentRequest;
  /** Valida comprovante + risco (PosRiskGuard) e decide se aceita. */
  onProof: (req: PaymentRequest, proof: PaymentProof) => Promise<{ accepted: boolean; reasons: string[]; warnings: string[] }>;
}

/** Comerciante: handshake → PAY_REQUEST → aguarda PAY_PROOF → RECEIPT_OK. */
export async function merchantFlow(opts: MerchantFlowOptions): Promise<PaymentProof | null> {
  const link = await PayLink.open(opts.conn, opts.myDeviceId, "merchant", opts.mtu);
  try {
    await link.send({ type: "PAY_REQUEST", payload: opts.request });
    const proofMsg = (await link.receive("PAY_PROOF", 60_000)) as Extract<PaymentMsg, { type: "PAY_PROOF" }>;
    verifyPaymentProof(proofMsg.payload, {
      paymentId: opts.request.paymentId,
      merchantAddr: opts.request.merchantAddr,
      amountUdrt: opts.request.amountUdrt,
    });
    const verdict = await opts.onProof(opts.request, proofMsg.payload);
    await link.send({
      type: "RECEIPT_OK",
      payload: { paymentId: opts.request.paymentId, ...verdict },
    });
    return verdict.accepted ? proofMsg.payload : null;
  } finally {
    link.close();
  }
}

/** Consulta de estado pós-reconexão: "paguei você?" → STATUS_RES. */
export async function queryStatus(
  conn: import("./protocol").BleConnection,
  myDeviceId: string,
  mtu: number,
  paymentIds: string[]
): Promise<Record<string, "pending" | "proof" | "settled" | "unknown">> {
  const link = await PayLink.open(conn, myDeviceId, "payer", mtu);
  try {
    await link.send({ type: "STATUS_REQ", payload: { paymentIds } });
    const res = (await link.receive("STATUS_RES", 15_000)) as Extract<PaymentMsg, { type: "STATUS_RES" }>;
    return res.payload.states;
  } finally {
    link.close();
  }
}

export { newHello };
export type { BleTransport };
