// Transporte BLE em memória — mesmo contrato do GATT real, para testes de
// integração no CI: entrega frames entre dois "aparelhos" com perda opcional
// de frames e desconexão simulada. Nada de hardware aqui.
import type { BleConnection, BleTransport } from "../core/protocol";

class Radio {
  constructor(
    readonly peerId: string,
    readonly name: string
  ) {}
  disconnected = false;
  dropNext = 0;
  onDown: (() => void) | null = null;
  private pending: Uint8Array[] = [];
  private cb: ((bytes: Uint8Array) => void) | null = null;

  /** Frames que chegaram antes de onData: entregues na ordem quando registrar. */
  get dispatch(): ((bytes: Uint8Array) => void) | null {
    return this.cb;
  }
  set dispatch(cb: ((bytes: Uint8Array) => void) | null) {
    this.cb = cb;
    if (cb) {
      const q = this.pending.splice(0);
      for (const f of q) cb(f);
    }
  }
  hold(bytes: Uint8Array): void {
    if (this.pending.length < 256) this.pending.push(bytes);
  }
}

export class InMemoryAir {
  readonly radios = new Map<string, Radio>();

  add(peerId: string, name: string): Radio {
    const r = new Radio(peerId, name);
    this.radios.set(peerId, r);
    return r;
  }

  remove(peerId: string): void {
    const r = this.radios.get(peerId);
    if (r) r.disconnected = true;
    this.radios.delete(peerId);
  }

  clear(): void {
    this.radios.clear();
  }

  /** Um lado caiu: o peer recebe onDown, como no GATT real. */
  goDown(from: string, to: string): void {
    this.radios.get(from)?.onDown?.();
    this.radios.get(to)?.onDown?.();
  }

  send(from: string, to: string, bytes: Uint8Array): void {
    const src = this.radios.get(from);
    const dst = this.radios.get(to);
    if (!src || src.disconnected) throw new Error("conexão BLE perdida");
    if (!dst || dst.disconnected) {
      src.onDown?.();
      throw new Error("peer indisponível");
    }
    if (dst.dropNext > 0) {
      dst.dropNext--;
      return;
    }
    if (dst.dispatch) dst.dispatch(bytes);
    else dst.hold(bytes);
  }
}

export class InMemoryBleTransport implements BleTransport {
  constructor(
    private air: InMemoryAir,
    private selfId: string,
    private selfName: string
  ) {}

  private radio: Radio | null = null;
  disconnectAfterFrames = 0;

  async advertise(opts: { deviceName: string }): Promise<{ stop(): Promise<void> }> {
    this.radio = this.air.add(this.selfId, opts.deviceName || this.selfName);
    return { stop: async () => this.air.remove(this.selfId) };
  }

  async discover(opts: { serviceUuid: string; timeoutMs: number }): Promise<{ peerId: string; name: string } | null> {
    void opts;
    for (const [id, r] of this.air.radios) {
      if (id !== this.selfId && !r.disconnected) return { peerId: id, name: r.name };
    }
    return null;
  }

  async connect(peerId: string): Promise<BleConnection> {
    const existing = this.air.radios.get(this.selfId);
    this.radio = existing && !existing.disconnected ? existing : this.air.add(this.selfId, this.selfName);
    let framesWritten = 0;
    let dead = false;

    const conn: BleConnection = {
      write: async (bytes: Uint8Array) => {
        if (dead) throw new Error("conexão BLE perdida");
        framesWritten++;
        if (this.disconnectAfterFrames > 0 && framesWritten >= this.disconnectAfterFrames) {
          dead = true;
          this.air.goDown(this.selfId, peerId);
          throw new Error("conexão BLE perdida");
        }
        try {
          this.air.send(this.selfId, peerId, bytes);
        } catch (e) {
          dead = true;
          this.air.goDown(this.selfId, peerId);
          throw e;
        }
      },
      onData: (cb) => {
        this.radio!.dispatch = cb;
      },
      disconnect: async () => {
        dead = true;
      },
      onDisconnect: (cb) => {
        this.radio!.onDown = cb;
      },
    };
    return conn;
  }
}
