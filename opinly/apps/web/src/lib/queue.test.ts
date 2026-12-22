import { describe, expect, it, vi } from "vitest";
import { enqueue, flush, type QueuedResponse } from "./queue";

describe("fila de respostas offline", () => {
  it("enfileira com id único por item", () => {
    let q = enqueue([], "abc", [{ questionId: "q1", value: "oi" }], 1);
    q = enqueue(q, "abc", [{ questionId: "q1", value: "de novo" }], 2);
    expect(q).toHaveLength(2);
    expect(q[0].clientResponseId).not.toBe(q[1].clientResponseId);
  });

  it("flush remove confirmadas e mantém falhas com attempts incrementado", async () => {
    const q: QueuedResponse[] = [
      { clientResponseId: "a", publicId: "p", answers: [], startedAt: 1, queuedAt: 1, attempts: 0 },
      { clientResponseId: "b", publicId: "p", answers: [], startedAt: 1, queuedAt: 1, attempts: 0 },
    ];
    const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("offline"));
    const rest = await flush(q, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(rest.map((r) => r.clientResponseId)).toEqual(["b"]);
    expect(rest[0].attempts).toBe(1);
  });
});
