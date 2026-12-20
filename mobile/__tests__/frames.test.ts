import { describe, it, expect } from "vitest";
import { Chunker, Reassembler, encodeFrames, parseFrame, chunkPayloadSize } from "../src/core/frames";

describe("chunking DRTP", () => {
  it("chunk + reassembly de mensagem maior que o MTU", () => {
    const data = new Uint8Array(1000).map((_, i) => i % 251);
    const size = chunkPayloadSize(185);
    const frames = encodeFrames(42, data, size);
    expect(frames.length).toBe(Math.ceil(1000 / size));
    let out: Uint8Array | null = null;
    const re = new Reassembler((d) => { out = d; });
    // fora de ordem de propósito
    for (const f of frames.reverse()) {
      const parsed = parseFrame(f)!;
      expect(parsed).not.toBeNull();
      re.add(parsed);
    }
    expect(out).not.toBeNull();
    expect(Array.from(out!)).toEqual(Array.from(data));
  });

  it("duplicata de chunk é ignorada e não quebra o reassembly", () => {
    const frames = encodeFrames(7, new Uint8Array(300), 100);
    const re = new Reassembler(() => {});
    re.add(parseFrame(frames[0])!);
    expect(re.add(parseFrame(frames[0])!)).toBe(false); // duplicata
    expect(re.missing()).toEqual([1, 2]);
  });

  it("frame corrompido (magic/len) → parseFrame null, nunca crasha", () => {
    const frames = encodeFrames(1, new Uint8Array(50), 100);
    const bad = frames[0].slice();
    bad[0] = 0x00;
    expect(parseFrame(bad)).toBeNull();
    expect(parseFrame(new Uint8Array(3))).toBeNull();
  });

  it("Chunker incrementa msgId por mensagem (para NACK por msg)", () => {
    const c = new Chunker(50);
    const f1 = c.frames(new Uint8Array(120));
    const f2 = c.frames(new Uint8Array(10));
    expect(parseFrame(f1[0])!.msgId).not.toBe(parseFrame(f2[0])!.msgId);
  });
});
