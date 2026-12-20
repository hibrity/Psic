// Teste de integração Droite Pay — dois "aparelhos" no InMemoryAir rodando o
// fluxo completo payerFlow ↔ merchantFlow. Cobre: caminho feliz, queda de
// conexão no meio do pagamento, replay de comprovante e payload adulterado.
import { describe, it, expect } from "vitest";
import { InMemoryAir, InMemoryBleTransport } from "../src/transport/memory";
import { payerFlow, merchantFlow } from "../src/core/pay-flow";
import { signPaymentRequest, verifyPaymentProof, verifyPaymentRequest, newPaymentId, createPaymentProof } from "../src/core/payments";
import { verifyBytes } from "../src/crypto/keys";
import { fromB64, canonicalBytes } from "../src/core/canonical";
import { generateWallet } from "../src/crypto/keys";
import { MemoryKV, PaymentQueue } from "../src/core/queue";
import { PosRiskGuard } from "../src/core/pos-risk";

const MTU = 160;

function pair(air: InMemoryAir) {
  const merchant = new InMemoryBleTransport(air, "pos-01", "POS do Zé");
  const payer = new InMemoryBleTransport(air, "cel-01", "Celular do João");
  return { merchant, payer };
}

describe("integração: pagamento completo via transporte em memória", () => {
  it("caminho feliz: cobrança → confirmação → comprovante aceito e deduplicado", async () => {
    const air = new InMemoryAir();
    const { merchant, payer } = pair(air);
    const merchWallet = generateWallet();
    const payerWallet = generateWallet();
    const store = new MemoryKV();
    const queue = new PaymentQueue(store);
    const risk = new PosRiskGuard();
    const processed = new Set<string>();

    await merchant.advertise({ deviceName: "POS do Zé" });
    const peer = await payer.discover({ serviceUuid: "x", timeoutMs: 1000 });
    expect(peer).not.toBeNull();

    const req = signPaymentRequest(
      {
        v: 1,
        paymentId: newPaymentId(),
        merchantName: "Padaria do Zé",
        merchantAddr: merchWallet.address,
        merchantPub: b64(merchWallet.pubKey),
        amountUdrt: "1500000", // 1,5 DRT
        ts: Date.now(),
        ttlSec: 300,
      },
      merchWallet.privKey
    );

    const [payResult, proof] = await Promise.all([
      payerFlow({
        conn: await payer.connect(peer!.peerId),
        myDeviceId: "cel-01",
        mtu: MTU,
        onRequest: async (r) => {
          verifyPaymentRequest(r);
          const pub = fromB64(r.merchantPub);
          const { sig, ...unsignedReq } = r;
          void sig;
          expect(verifyBytes(pub, fromB64(r.sig!), canonicalBytes(unsignedReq))).toBe(true);
          const proof = createPaymentProof(
            {
              paymentId: r.paymentId,
              payerAddr: payerWallet.address,
              payerPub: b64(payerWallet.pubKey),
              merchantAddr: r.merchantAddr,
              amountUdrt: r.amountUdrt,
              txB64: b64(new Uint8Array([1, 2, 3, 4])),
              signedAt: Date.now(),
            },
            payerWallet.privKey
          );
          return { approved: true, proof };
        },
      }),
      merchantFlow({
        conn: await merchant.connect("cel-01"),
        myDeviceId: "pos-01",
        mtu: MTU,
        request: req,
        onProof: async (r, p) => {
          verifyPaymentProof(p, { paymentId: r.paymentId, merchantAddr: r.merchantAddr, amountUdrt: r.amountUdrt });
          const verdict = risk.evaluate(r, p);
          if (!verdict.accept) return { accepted: false, reasons: verdict.reasons, warnings: verdict.warnings };
          if (processed.has(r.paymentId)) return { accepted: false, reasons: ["replay"], warnings: [] };
          processed.add(r.paymentId);
          return { accepted: true, reasons: [], warnings: [] };
        },
      }),
    ]);

    expect(payResult.accepted).toBe(true);
    expect(proof).not.toBeNull();
    expect(payResult.paymentId).toBe(req.paymentId);

    await queue.markProcessed(req.paymentId);
    expect(await queue.wasProcessed(req.paymentId)).toBe(true);
  });

  it("queda de conexão no meio do pagamento: os dois lados falham sem pendurar", async () => {
    const air = new InMemoryAir();
    const { merchant, payer } = pair(air);
    const merchWallet = generateWallet();
    const payerWallet = generateWallet();

    await merchant.advertise({ deviceName: "POS do Zé" });
    const peer = await payer.discover({ serviceUuid: "x", timeoutMs: 1000 });
    expect(peer).not.toBeNull();

    const req = signPaymentRequest(
      {
        v: 1,
        paymentId: newPaymentId(),
        merchantName: "Padaria do Zé",
        merchantAddr: merchWallet.address,
        merchantPub: b64(merchWallet.pubKey),
        amountUdrt: "1000000",
        ts: Date.now(),
        ttlSec: 300,
      },
      merchWallet.privKey
    );

    merchant.disconnectAfterFrames = 0;
    payer.disconnectAfterFrames = 2; // cai no meio: hello + PAY_PROOF

    await expect(
      Promise.all([
        payerFlow({
          conn: await payer.connect(peer!.peerId),
          myDeviceId: "cel-01",
          mtu: MTU,
          onRequest: async (r) => ({
            approved: true,
            proof: createPaymentProof(
              {
                paymentId: r.paymentId,
                payerAddr: payerWallet.address,
                payerPub: b64(payerWallet.pubKey),
                merchantAddr: r.merchantAddr,
                amountUdrt: r.amountUdrt,
                txB64: b64(new Uint8Array([7])),
                signedAt: Date.now(),
              },
              payerWallet.privKey
            ),
          }),
        }),
        merchantFlow({
          conn: await merchant.connect("cel-01"),
          myDeviceId: "pos-01",
          mtu: MTU,
          request: req,
          onProof: async () => ({ accepted: true, reasons: [], warnings: [] }),
        }),
      ])
    ).rejects.toThrow(/BLE|handshake|perdida|timeout/i);
  });

  it("replay do mesmo comprovante: segunda tentativa é rejeitada (anti double-spend)", async () => {
    const air = new InMemoryAir();
    const merchWallet = generateWallet();
    const payerWallet = generateWallet();
    const processed = new Set<string>();
    const risk = new PosRiskGuard();

    const req = signPaymentRequest(
      {
        v: 1,
        paymentId: newPaymentId(),
        merchantName: "Padaria do Zé",
        merchantAddr: merchWallet.address,
        merchantPub: b64(merchWallet.pubKey),
        amountUdrt: "500000",
        ts: Date.now(),
        ttlSec: 300,
      },
      merchWallet.privKey
    );
    const proof = createPaymentProof(
      {
        paymentId: req.paymentId,
        payerAddr: payerWallet.address,
        payerPub: b64(payerWallet.pubKey),
        merchantAddr: req.merchantAddr,
        amountUdrt: req.amountUdrt,
        txB64: b64(new Uint8Array([9, 9, 9])),
        signedAt: Date.now(),
      },
      payerWallet.privKey
    );

    const attempt = async () => {
      const a2 = new InMemoryAir();
      const { merchant, payer } = pair(a2);
      await merchant.advertise({ deviceName: "POS do Zé" });
      const peer = await payer.discover({ serviceUuid: "x", timeoutMs: 1000 });
      return Promise.all([
        payerFlow({
          conn: await payer.connect(peer!.peerId),
          myDeviceId: "cel-01",
          mtu: MTU,
          onRequest: async () => ({ approved: true, proof }),
        }),
        merchantFlow({
          conn: await merchant.connect("cel-01"),
          myDeviceId: "pos-01",
          mtu: MTU,
          request: req,
          onProof: async (r, p) => {
            verifyPaymentProof(p, { paymentId: r.paymentId, merchantAddr: r.merchantAddr, amountUdrt: r.amountUdrt });
            const verdict = risk.evaluate(r, p);
            if (processed.has(r.paymentId) || !verdict.accept) {
              return { accepted: false, reasons: ["comprovante repetido", ...verdict.reasons], warnings: [] };
            }
            processed.add(r.paymentId);
            return { accepted: true, reasons: [], warnings: [] };
          },
        }),
      ]);
    };

    const first = await attempt();
    expect(first[0].accepted).toBe(true);
    const second = await attempt();
    expect(second[0].accepted).toBe(false);
    expect(second[0].reasons).toContain("comprovante repetido");
    const replayVerdict = risk.evaluate(req, proof);
    expect(replayVerdict.accept).toBe(false);
    expect(replayVerdict.reasons.join(" ")).toMatch(/repetido/);
  });

  it("payload adulterado (valor trocado no comprovante): verificação falha", async () => {
    const merchWallet = generateWallet();
    const payerWallet = generateWallet();
    const req = signPaymentRequest(
      {
        v: 1,
        paymentId: newPaymentId(),
        merchantName: "Padaria do Zé",
        merchantAddr: merchWallet.address,
        merchantPub: b64(merchWallet.pubKey),
        amountUdrt: "500000",
        ts: Date.now(),
        ttlSec: 300,
      },
      merchWallet.privKey
    );
    const proof = createPaymentProof(
      {
        paymentId: req.paymentId,
        payerAddr: payerWallet.address,
        payerPub: b64(payerWallet.pubKey),
        merchantAddr: req.merchantAddr,
        amountUdrt: req.amountUdrt,
        txB64: b64(new Uint8Array([1])),
        signedAt: Date.now(),
      },
      payerWallet.privKey
    );

    const forged = { ...proof, amountUdrt: "95000000" };
    expect(() =>
      verifyPaymentProof(forged, { paymentId: req.paymentId, merchantAddr: req.merchantAddr, amountUdrt: req.amountUdrt })
    ).toThrow(/valor divergente|assinatura/);
  });
});

function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
