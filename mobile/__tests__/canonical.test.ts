import { describe, it, expect } from "vitest";
import { canonicalJson, canonicalHash, canonicalBytes } from "../src/core/canonical";

describe("payload canônico", () => {
  it("chaves em ordem alfabética, sem espaços — estável entre execuções", () => {
    const a = { b: 1, a: { d: [3, 1], c: "x" } };
    const b = { a: { c: "x", d: [3, 1] }, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalJson(a)).toBe('{"a":{"c":"x","d":[3,1]},"b":1}');
  });

  it("hash idêntico para objetos equivalentes", () => {
    const h1 = Buffer.from(canonicalHash({ z: "1", y: 2 })).toString("hex");
    const h2 = Buffer.from(canonicalHash({ y: 2, z: "1" })).toString("hex");
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
  });

  it("bytes canônicos decodificam de volta para o mesmo JSON", () => {
    const obj = { m: "olá", n: [1, 2, 3] };
    const txt = new TextDecoder().decode(canonicalBytes(obj));
    expect(JSON.parse(txt)).toEqual(obj);
  });

  it("rejeita objetos não-plain e Uint8Array (fonte clássica de assinatura divergente)", () => {
    class X { v = 1; }
    expect(() => canonicalJson(new X() as unknown as object)).toThrow();
    expect(() => canonicalJson({ u: new Uint8Array([1]) } as unknown as object)).toThrow();
  });
});
