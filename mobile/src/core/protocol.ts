// Camada de protocolo sobre o transporte: junta chunking (frames) + criptografia
// (sessão) + mensagens de pagamento. Independente de BLE — usa BleConnection,
// então os testes rodam com transporte em memória e o app com GATT real.
import { Chunker, Reassembler, chunkPayloadSize, parseFrame } from "./frames";
import { SecureSession, newHello, type HelloMsg, type Role, type SessionSecret } from "./session";
import { canonicalBytes } from "./canonical";
import type { PaymentMsg } from "./payments";

export interface BleConnection {
  write(bytes: Uint8Array): Promise<void>;
  onData(cb: (bytes: Uint8Array) => void): void;
  disconnect(): Promise<void>;
  onDisconnect(cb: () => void): void;
}

export interface BleTransport {
  advertise?(opts: { deviceName: string }): Promise<{ stop(): Promise<void> }>;
  discover(opts: { serviceUuid: string; timeoutMs: number }): Promise<{ peerId: string; name: string } | null>;
  connect(peerId: string, opts?: any): Promise<BleConnection>;
}

export class LinkClosedError extends Error {}

export class PayLink {
  private session: SecureSession;
  private chunker: Chunker;
  private reassembler: Reassembler;
  private queue: PaymentMsg[] = [];
  private waiter: { type: string | null; resolve: (m: PaymentMsg) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  private closed = false;
  readonly peerHello: HelloMsg;

  private constructor(
    private conn: BleConnection,
    session: SecureSession,
    mtu: number,
    peerHello: HelloMsg
  ) {
    this.session = session;
    this.peerHello = peerHello;
    this.chunker = new Chunker(chunkPayloadSize(mtu));
    this.reassembler = new Reassembler(async (data) => {
      const msg = session.decrypt(data) as unknown as PaymentMsg;
      this.deliver(msg);
    });
    conn.onData((bytes) => {
      if (this.closed) return;
      const frame = parseFrame(bytes);
      if (!frame) return;
      this.reassembler.add(frame);
    });
    conn.onDisconnect(() => this.close());
  }

  /** Handshake DRTP: troca hellos em claro, estabelece a sessão criptografada. */
  static async open(conn: BleConnection, deviceId: string, role: Role, mtu: number): Promise<PayLink> {
    const { hello, secret } = newHello(deviceId, role);
    const raw = new Chunker(chunkPayloadSize(mtu));
    for (const frame of raw.frames(canonicalBytes(hello))) await conn.write(frame);
    const peerHello = await PayLink.awaitHello(conn, mtu);
    return new PayLink(conn, SecureSession.establish(secret, peerHello), mtu, peerHello);
  }

  private static awaitHello(conn: BleConnection, mtu: number): Promise<HelloMsg> {
    return new Promise((resolve, reject) => {
      const re = new Reassembler((data) => {
        try {
          resolve(JSON.parse(new TextDecoder().decode(data)) as HelloMsg);
        } catch (e) {
          reject(e as Error);
        }
      });
      conn.onData((bytes) => {
        const frame = parseFrame(bytes);
        if (frame) re.add(frame);
      });
      setTimeout(() => reject(new Error("timeout no handshake BLE")), Math.max(5_000, mtu * 20));
    });
  }

  private deliver(msg: PaymentMsg): void {
    if (this.waiter && (!this.waiter.type || this.waiter.type === msg.type)) {
      const w = this.waiter;
      clearTimeout(w.timer);
      this.waiter = null;
      w.resolve(msg);
    } else {
      this.queue.push(msg);
    }
  }

  async send(msg: PaymentMsg): Promise<void> {
    if (this.closed) throw new LinkClosedError("conexão fechada");
    const data = this.session.encrypt(msg.type, msg.payload);
    for (const frame of this.chunker.frames(data)) await this.conn.write(frame);
  }

  async receive(expectedType: string | null, timeoutMs = 30_000): Promise<PaymentMsg> {
    const idx = this.queue.findIndex((m) => !expectedType || m.type === expectedType);
    if (idx >= 0) return this.queue.splice(idx, 1)[0];
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new LinkClosedError("conexão fechada")); return; }
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error(`timeout esperando ${expectedType ?? "mensagem"}`));
      }, timeoutMs);
      this.waiter = { type: expectedType, resolve, reject, timer };
    });
  }

  get remote(): { deviceId: string; role: Role } {
    return { deviceId: this.peerHello.deviceId, role: this.peerHello.role };
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.waiter?.reject(new LinkClosedError("conexão fechada"));
    this.waiter = null;
    void this.conn.disconnect();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}

export type { SessionSecret };
