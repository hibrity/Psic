import { describe, it, expect } from "vitest";
import {
  newPaymentId, signPaymentRequest, verifyPaymentRequest,
  createPaymentProof, verifyPaymentProof, PaymentError,
} from "../src/core/payments";
import { generateWallet, fromMnemonic, addressFromPubKey } from "../src/crypto/keys";
import { toB64, fromB64 } from "../src/core/canonical";

const merchant = generateWallet();
const payer = generateWallet();

function request(over: Partial<Record<string, any>> = {}) {
  const base: any = {
    v: 1 as const,
    paymentId: newPaymentId(),
    merchantName: "Padaria do Zé",
    merchantAddr: merchant.address,
    merchantPub: toB64(merchant.pubKey),
    amountUdrt: "1500000", // 1,5 DRT
    ts: Date.now(),
    ttlSec: 120,
  };
  return signPaymentRequest({ ...base, ...over }, merchant.privKey);
}

describe("mensagens de pagamento", () => {
  it("request bem formada passa na verificação", () => {
    expect(() => verifyPaymentRequest(request())).not.toThrow();
  });

  it("valor adulterado invalida a assinatura do comerciante", () => {
    const req = request();
    const forged = { ...req, amountUdrt: "99000000" };
    expect(() => verifyPaymentRequest(forged)).toThrow(PaymentError);
  });

  it("request expirada é rejeitada", () => {
    const req = request({ ts: Date.now() - 10_000, ttlSec: 5 });
    expect(() => verifyPaymentRequest(req)).toThrow(/expirado/);
  });

  it("chave que não corresponde ao endereço é rejeitada (binding pubkey↔endereço)", () => {
    const req = request({ merchantAddr: payer.address });
    expect(() => verifyPaymentRequest(req)).toThrow(/corresponde/);
  });

  it("proof íntegro verifica; valor/comerciante/pagador divergentes não", () => {
    const req = request();
    const txBytes = new Uint8Array(200).fill(7);
    const proof = createPaymentProof({
      paymentId: req.paymentId,
      payerAddr: payer.address,
      payerPub: toB64(payer.pubKey),
      merchantAddr: req.merchantAddr,
      amountUdrt: req.amountUdrt,
      txB64: toB64(txBytes),
      signedAt: Date.now(),
    }, payer.privKey);
    expect(() => verifyPaymentProof(proof, { paymentId: req.paymentId, merchantAddr: req.merchantAddr, amountUdrt: req.amountUdrt })).not.toThrow();

    expect(() => verifyPaymentProof(proof, { paymentId: "outro", merchantAddr: req.merchantAddr, amountUdrt: req.amountUdrt })).toThrow(/divergente/);
    expect(() => verifyPaymentProof(proof, { paymentId: req.paymentId, merchantAddr: merchant.address === payer.address ? payer.address : "droite1outro", amountUdrt: req.amountUdrt })).toThrow();
    expect(() => verifyPaymentProof(proof, { paymentId: req.paymentId, merchantAddr: req.merchantAddr, amountUdrt: "1" })).toThrow(/valor/);
  });

  it("proof assinado por outra chave é rejeitado", () => {
    const req = request();
    const proof = createPaymentProof({
      paymentId: req.paymentId,
      payerAddr: payer.address,
      payerPub: toB64(payer.pubKey),
      merchantAddr: req.merchantAddr,
      amountUdrt: req.amountUdrt,
      txB64: toB64(new Uint8Array(200)),
      signedAt: Date.now(),
    }, merchant.privKey); // assinada com a chave do COMERCIANTE
    expect(() => verifyPaymentProof(proof, { paymentId: req.paymentId, merchantAddr: req.merchantAddr, amountUdrt: req.amountUdrt })).toThrow(/inválida|corresponde/);
  });

  it("derivação de endereço é determinística e autoconsistente", () => {
    const kp = fromMnemonic(payer.mnemonic);
    expect(kp.address).toBe(payer.address);
    expect(addressFromPubKey(payer.pubKey)).toBe(payer.address);
    expect(payer.address.startsWith("droite1")).toBe(true);
  });

  it("paymentId é único e url-safe", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newPaymentId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).not.toMatch(/[+/=]/);
    expect(fromB64("AAAA")).toHaveLength(3); // saneamento do helper
  });
});
