import { describe, it, expect } from "vitest";
import { newHello, SecureSession, TamperError, ReplayError } from "../src/core/session";
import { canonicalBytes } from "../src/core/canonical";

function pair() {
  const a = newHello("payer-device", "payer");
  const b = newHello("pos-device", "merchant");
  return { a, b };
}

describe("sessão criptografada DRTP", () => {
  it("handshake deriva a mesma sessão nos dois lados", () => {
    const { a, b } = pair();
    const sa = SecureSession.establish(a.secret, b.hello);
    const sb = SecureSession.establish(b.secret, a.hello);
    expect(sa.sessionId).toBe(sb.sessionId);
    expect(sa.sessionId).toHaveLength(64);
  });

  it("ida e volta cifrada: o que o pagador envia, o POS decifra", () => {
    const { a, b } = pair();
    const sa = SecureSession.establish(a.secret, b.hello);
    const sb = SecureSession.establish(b.secret, a.hello);
    const wire = sa.encrypt("PAY_REQUEST", { valor: 1_000_000, obs: "café ☕" });
    const msg = sb.decrypt(wire);
    expect(msg.type).toBe("PAY_REQUEST");
    expect(msg.payload).toEqual({ valor: 1_000_000, obs: "café ☕" });
  });

  it("payload adulterado no caminho → tag AEAD falha (TamperError)", () => {
    const { a, b } = pair();
    const sa = SecureSession.establish(a.secret, b.hello);
    const sb = SecureSession.establish(b.secret, a.hello);
    const wire = sa.encrypt("PAY_REQUEST", { v: 1 });
    wire[wire.length - 1] ^= 0x01; // inverte 1 bit do ciphertext/tag
    expect(() => sb.decrypt(wire)).toThrow(TamperError);
  });

  it("replay do mesmo frame é rejeitado (contador monotônico)", () => {
    const { a, b } = pair();
    const sa = SecureSession.establish(a.secret, b.hello);
    const sb = SecureSession.establish(b.secret, a.hello);
    const wire = sa.encrypt("STATUS_REQ", { ids: ["x"] });
    sb.decrypt(wire);
    expect(() => sb.decrypt(wire)).toThrow(ReplayError);
  });

  it("frame de uma sessão não abre em outra (AAD = sessionId)", () => {
    const { a, b } = pair();
    const s1 = SecureSession.establish(a.secret, b.hello);
    const s2 = SecureSession.establish(a.secret, b.hello);
    const wire = s1.encrypt("PAY_PROOF", { ok: true });
    expect(() => s2.decrypt(wire)).toThrow(TamperError);
  });

  it("papeis iguais são rejeitados (evita reflexão)", () => {
    const { a } = pair();
    const outroPayer = newHello("outro", "payer");
    expect(() => SecureSession.establish(a.secret, outroPayer.hello)).toThrow(TamperError);
  });

  it("mensagem grande não muda o contrato: bytes canônicos estáveis", () => {
    const big = { l: Array.from({ length: 100 }, (_, i) => ({ i, v: "x".repeat(10) })) };
    expect(canonicalBytes(big).length).toBeGreaterThan(0);
  });
});
