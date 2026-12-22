import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { enqueueSale, allQueued, allConflicts, newClientSaleId, type QueuedSale } from "./db";
import { flushQueue, type SyncDeps } from "./sync";
import type { SyncResult } from "./api";

function sale(overrides: Partial<QueuedSale> = {}): QueuedSale {
  return {
    clientSaleId: newClientSaleId(),
    origin: "PDV",
    items: [{ productId: 1, qty: 1 }],
    queuedAt: Date.now(),
    attempts: 0,
    ...overrides,
  };
}

function depsWith(map: Map<string, SyncResult["status"]>, failFirst?: number): SyncDeps {
  let calls = 0;
  return {
    async send(sales) {
      if (failFirst != null && calls++ < failFirst) throw new Error("network down");
      return sales.map((s) => ({
        clientSaleId: s.clientSaleId,
        status: map.get(s.clientSaleId) ?? "CONFIRMED",
      }));
    },
    online: () => true,
  };
}

beforeEach(async () => {
  for (const s of await allQueued()) await (await import("./db")).removeFromQueue(s.clientSaleId);
  for (const c of await allConflicts()) await (await import("./db")).removeConflict(c.clientSaleId);
});

describe("flushQueue (fila offline)", () => {
  it("CONFIRMED e DUPLICATED saem da fila", async () => {
    const a = sale(), b = sale();
    await enqueueSale(a);
    await enqueueSale(b);
    const report = await flushQueue(depsWith(new Map([
      [a.clientSaleId, "CONFIRMED"],
      [b.clientSaleId, "DUPLICATED"],
    ])));
    expect(report).toMatchObject({ confirmed: 1, duplicated: 1, conflicts: 0, remaining: 0 });
    expect(await allQueued()).toHaveLength(0);
  });

  it("CONFLICT vai para a fila de conflitos com payload preservado", async () => {
    const a = sale({ items: [{ productId: 9, qty: 500 }] });
    await enqueueSale(a);
    const report = await flushQueue(depsWith(new Map([[a.clientSaleId, "CONFLICT"]]), 0));
    expect(report.conflicts).toBe(1);
    const conflicts = await allConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].payload.clientSaleId).toBe(a.clientSaleId);
    expect(conflicts[0].reason).toContain("divergência");
  });

  it("falha de rede: nada é perdido, attempts incrementa", async () => {
    const a = sale();
    await enqueueSale(a);
    const report = await flushQueue(depsWith(new Map(), 1));
    expect(report.remaining).toBe(1);
    expect(report.error).toContain("network down");
    const q = await allQueued();
    expect(q[0].clientSaleId).toBe(a.clientSaleId);
    expect(q[0].attempts).toBe(1);

    const ok = await flushQueue(depsWith(new Map([[a.clientSaleId, "CONFIRMED"]])));
    expect(ok.confirmed).toBe(1);
    expect(await allQueued()).toHaveLength(0);
  });

  it("offline: fila intacta", async () => {
    const a = sale();
    await enqueueSale(a);
    const report = await flushQueue({ ...depsWith(new Map()), online: () => false });
    expect(report.remaining).toBe(1);
    expect(report.error).toBe("offline");
  });

  it("resposta sem resultado para um item: item permanece na fila", async () => {
    const a = sale();
    await enqueueSale(a);
    const deps: SyncDeps = { async send() { return []; }, online: () => true };
    const report = await flushQueue(deps);
    expect(report.remaining).toBe(1);
    expect((await allQueued())[0].attempts).toBe(1);
  });

  it("idempotência de fila: mesmo clientSaleId não duplica entrada", async () => {
    const a = sale();
    await enqueueSale(a);
    await enqueueSale({ ...a, queuedAt: Date.now() + 1 });
    expect(await allQueued()).toHaveLength(1);
  });
});
