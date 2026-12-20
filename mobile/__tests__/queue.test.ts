import { describe, it, expect } from "vitest";
import { PaymentQueue, MemoryKV, assertTransition } from "../src/core/queue";

const payer = "droite1qyqszqgpqyqszqgpqyqszqgpqyqszqgp8xw2ry";

function rec(paymentId: string, over: Record<string, unknown> = {}) {
  return {
    paymentId,
    role: "payer" as const,
    counterparty: "droite1merchant",
    amountUdrt: "1000000",
    state: "PENDING_SIGN" as const,
    ...over,
  };
}

describe("fila offline", () => {
  it("enqueue é idempotente (mesmo paymentId não duplica)", async () => {
    const q = new PaymentQueue(new MemoryKV());
    const a = await q.enqueue(rec("p1"));
    const b = await q.enqueue(rec("p1", { state: "SIGNED" as const }));
    expect(b.createdAt).toBe(a.createdAt);
    expect((await q.listByState(["PENDING_SIGN", "SIGNED"])).length).toBe(1);
  });

  it("transições válidas e inválidas", () => {
    expect(() => assertTransition("PENDING_SIGN", "SIGNED")).not.toThrow();
    expect(() => assertTransition("SIGNED", "SUBMITTED")).not.toThrow();
    expect(() => assertTransition("SUBMITTED", "CONFIRMED")).not.toThrow();
    expect(() => assertTransition("CONFIRMED", "SIGNED")).toThrow();
    expect(() => assertTransition("PENDING_SIGN", "CONFIRMED")).toThrow();
  });

  it("um nonce pendente por vez: canSignNew bloqueia o segundo pagamento offline", async () => {
    const q = new PaymentQueue(new MemoryKV());
    await q.setAccountSnapshot(payer, { accountNumber: "0", sequence: "5", fetchedAt: Date.now() });
    expect(await q.canSignNew(payer)).toBe(true);
    const r1 = await q.enqueue(rec("p1", { counterparty: payer, state: "SIGNED" as const, sequence: "5" }));
    // registro de papel pagador com counterparty = merchant… usamos recordPayer(): counterparty aqui é o pagador
    void r1;
    expect(await q.canSignNew(payer)).toBe(false);
    const r2 = await q.enqueue(rec("p2", { counterparty: payer, state: "SIGNED" as const, sequence: "6" }));
    expect(await q.canSignNew(payer)).toBe(false);
    await q.update("p2", { state: "CONFIRMED" as const });
    await q.update("p1", { state: "CONFIRMED" as const });
    expect(await q.canSignNew(payer)).toBe(true);
  });

  it("nextSequence avança com pendências offline (nonce local único)", async () => {
    const q = new PaymentQueue(new MemoryKV());
    await q.setAccountSnapshot(payer, { accountNumber: "0", sequence: "10", fetchedAt: Date.now() });
    expect(await q.nextSequence(payer)).toBe("10");
    await q.enqueue(rec("p1", { counterparty: payer, state: "SIGNED" as const, sequence: "10" }));
    expect(await q.nextSequence(payer)).toBe("11");
  });

  it("replay: markProcessed só aceita a primeira vez", async () => {
    const q = new PaymentQueue(new MemoryKV());
    expect(await q.markProcessed("pay1")).toBe(true);
    expect(await q.markProcessed("pay1")).toBe(false);
    expect(await q.wasProcessed("pay1")).toBe(true);
  });

  it("update exige registro existente", async () => {
    const q = new PaymentQueue(new MemoryKV());
    await expect(q.update("fantasma", { state: "SIGNED" as const })).rejects.toThrow();
  });
});
