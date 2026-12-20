// Mensagens de pagamento do Droite Pay (canônica + assinada).
// Fluxo: comerciante envia PaymentRequest assinada → pagador confere, assina a
// transação da chain e devolve PaymentProof assinado → comerciante guarda.
// A assinatura do pagador cobre paymentId + valor + comerciante + hash do corpo
// da tx — não dá para trocar o destino nem reaproveitar o comprovante em outro
// pagamento. A assinatura do comerciante vincula o endereço dele à chave.
import { canonicalBytes, fromB64, toB64 } from "./canonical";
import { addressFromPubKey, signBytes, verifyBytes } from "../crypto/keys";

export interface PaymentRequest {
  v: 1;
  paymentId: string;
  merchantName: string;
  merchantAddr: string;
  merchantPub: string;
  amountUdrt: string;
  ts: number;
  ttlSec: number;
  sig?: string;
}

export interface PaymentProof {
  v: 1;
  paymentId: string;
  payerAddr: string;
  payerPub: string;
  merchantAddr: string;
  amountUdrt: string;
  txB64: string;
  signedAt: number;
  sig?: string;
}

export type PaymentMsg =
  | { type: "PAY_REQUEST"; payload: PaymentRequest }
  | { type: "PAY_PROOF"; payload: PaymentProof }
  | { type: "RECEIPT_OK"; payload: { paymentId: string; accepted: boolean; reasons: string[]; warnings: string[] } }
  | { type: "STATUS_REQ"; payload: { paymentIds: string[] } }
  | { type: "STATUS_RES"; payload: { states: Record<string, "pending" | "proof" | "settled" | "unknown"> } };

export function newPaymentId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toB64(b).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c] ?? c));
}

function unsignedOf<T extends { sig?: string }>(msg: T): unknown {
  const { sig, ...rest } = msg;
  void sig;
  return rest;
}

export function signPaymentRequest(req: PaymentRequest, privKey: Uint8Array): PaymentRequest {
  const bytes = canonicalBytes(unsignedOf(req));
  return { ...req, sig: toB64(signBytes(privKey, bytes)) };
}

export class PaymentError extends Error {}

export function verifyPaymentRequest(req: PaymentRequest, now = Date.now()): void {
  if (req.v !== 1) throw new PaymentError("versão desconhecida");
  if (!req.sig) throw new PaymentError("request sem assinatura");
  const pub = fromB64(req.merchantPub);
  if (addressFromPubKey(pub) !== req.merchantAddr) throw new PaymentError("chave não corresponde ao endereço do comerciante");
  if (!verifyBytes(pub, fromB64(req.sig), canonicalBytes(unsignedOf(req)))) throw new PaymentError("assinatura do comerciante inválida");
  const age = (now - req.ts) / 1000;
  if (age > req.ttlSec) throw new PaymentError("request expirado");
  if (age < -30) throw new PaymentError("request com relógio no futuro");
  if (!/^\d+$/.test(req.amountUdrt) || BigInt(req.amountUdrt) <= 0n) throw new PaymentError("valor inválido");
}

export function createPaymentProof(
  parts: Omit<PaymentProof, "v" | "sig">,
  privKey: Uint8Array
): PaymentProof {
  const proof: PaymentProof = { ...parts, v: 1 };
  proof.sig = toB64(signBytes(privKey, canonicalBytes(unsignedOf(proof))));
  return proof;
}

export function verifyPaymentProof(proof: PaymentProof, expected: {
  paymentId: string;
  merchantAddr: string;
  amountUdrt: string;
}): void {
  if (proof.v !== 1) throw new PaymentError("versão desconhecida");
  if (!proof.sig) throw new PaymentError("proof sem assinatura");
  if (proof.paymentId !== expected.paymentId) throw new PaymentError("paymentId divergente");
  if (proof.merchantAddr !== expected.merchantAddr) throw new PaymentError("comerciante divergente");
  if (proof.amountUdrt !== expected.amountUdrt) throw new PaymentError("valor divergente");
  const pub = fromB64(proof.payerPub);
  if (addressFromPubKey(pub) !== proof.payerAddr) throw new PaymentError("chave não corresponde ao pagador");
  if (!verifyBytes(pub, fromB64(proof.sig), canonicalBytes(unsignedOf(proof)))) throw new PaymentError("assinatura do pagador inválida");
  if (!fromB64(proof.txB64).length) throw new PaymentError("transação vazia");
}
