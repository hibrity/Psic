// Teste do transporte periférico (POS) — PeripheralBleTransport com módulo
// nativo simulado (mesmos eventos do módulo Android real) contra um central
// simulado. Cobre: pagamento completo central↔POS, hello antes de onData,
// notify antes de subscribe, queda de conexão e double-advertise.
import { describe, it, expect } from "vitest";
import { PeripheralBleTransport, type DroiteBlePeripheralNative, type PeripheralEvent } from "../src/transport/ble-peripheral";
import type { BleConnection, BleTransport } from "../src/core/protocol";
import { toB64, fromB64 } from "../src/core/canonical";
import { payerFlow, merchantFlow } from "../src/core/pay-flow";
import { signPaymentRequest, createPaymentProof, newPaymentId } from "../src/core/payments";
import { generateWallet } from "../src/crypto/keys";

type Listener = (params: { value?: string; device?: string; code?: number }) => void;

/** Simula o módulo nativo Android (DroiteBlePeripheral). */
class FakeNative implements DroiteBlePeripheralNative {
  private listeners = new Map<PeripheralEvent, Listener[]>();
  private notifySink: ((bytes: Uint8Array) => void) | null = null;
  started: string[] = [];
  stopped = false;

  on(event: PeripheralEvent, cb: Listener): () => void {
    const arr = this.listeners.get(event) ?? [];
    arr.push(cb);
    this.listeners.set(event, arr);
    return () => {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter((l) => l !== cb));
    };
  }

  start(name: string, serviceUuid: string, charTx: string, charRx: string): Promise<boolean> {
    this.started = [name, serviceUuid, charTx, charRx];
    return Promise.resolve(true);
  }

  notify(valueB64: string): void {
    this.notifySink?.(fromB64(valueB64));
  }

  stop(): void {
    this.stopped = true;
  }

  // ── eventos simulados do lado nativo ──
  centralWrite(bytes: Uint8Array): void {
    this.emit("WRITE", { value: toB64(bytes) });
  }
  centralSubscribe(device: string): void {
    this.emit("SUBSCRIBED", { device });
  }
  centralUnsubscribe(): void {
    this.emit("UNSUBSCRIBED", {});
  }
  setNotifySink(cb: ((bytes: Uint8Array) => void) | null): void {
    this.notifySink = cb;
  }
  private emit(event: PeripheralEvent, params: { value?: string; device?: string; code?: number }): void {
    for (const l of this.listeners.get(event) ?? []) l(params);
  }
}

/** Simula o celular do pagador (central) escrevendo na RX e monitorando a TX. */
class FakeCentralTransport implements BleTransport {
  private rxBuffer: Uint8Array[] = [];
  private dispatch: ((bytes: Uint8Array) => void) | null = null;
  disconnected = false;

  constructor(private native: FakeNative) {
    this.native.setNotifySink((bytes) => {
      if (this.dispatch) this.dispatch(bytes);
      else this.rxBuffer.push(bytes);
    });
  }

  async advertise(): Promise<{ stop(): Promise<void> }> {
    throw new Error("central não anuncia");
  }

  async discover(): Promise<{ peerId: string; name: string } | null> {
    return { peerId: "pos-01", name: "POS" };
  }

  async connect(peerId: string): Promise<BleConnection> {
    void peerId;
    const conn: BleConnection = {
      write: async (bytes: Uint8Array) => {
        if (this.disconnected) throw new Error("conexão BLE perdida");
        this.native.centralWrite(bytes);
      },
      onData: (cb) => {
        this.dispatch = cb;
        const buffer = this.rxBuffer.splice(0);
        for (const frame of buffer) cb(frame);
      },
      disconnect: async () => {
        this.disconnected = true;
      },
      onDisconnect: (cb) => {
        void cb;
      },
    };
    return conn;
  }
}

const MTU = 160;

describe("transporte periférico (POS via GATT server)", () => {
  it("anuncia o serviço com os UUIDs do CONFIG e respeita stop()", async () => {
    const native = new FakeNative();
    const transport = new PeripheralBleTransport(() => native);
    const handle = await transport.advertise({ deviceName: "Droite POS" });
    expect(native.started[0]).toBe("Droite POS");
    expect(native.started[1]).toBeTruthy();
    await handle.stop();
    expect(native.stopped).toBe(true);
  });

  it("double-advertise é bloqueado", async () => {
    const native = new FakeNative();
    const transport = new PeripheralBleTransport(() => native);
    const handle = await transport.advertise({ deviceName: "Droite POS" });
    await expect(transport.advertise({ deviceName: "x" })).rejects.toThrow(/já está aberta/);
    await handle.stop();
  });

  it("pagamento completo: pagador (central) paga no POS (periférico)", async () => {
    const native = new FakeNative();
    const pos = new PeripheralBleTransport(() => native);
    const central = new FakeCentralTransport(native);
    const merchWallet = generateWallet();
    const payerWallet = generateWallet();

    await pos.advertise({ deviceName: "Droite POS" });

    const req = signPaymentRequest(
      {
        v: 1,
        paymentId: newPaymentId(),
        merchantName: "Padaria do Zé",
        merchantAddr: merchWallet.address,
        merchantPub: toB64(merchWallet.pubKey),
        amountUdrt: "1200000",
        ts: Date.now(),
        ttlSec: 300,
      },
      merchWallet.privKey
    );

    // POS: espera o central e roda o merchantFlow
    const centralPeer = await pos.waitForCentral(1000);
    expect(centralPeer).toBeNull(); // ainda não conectou

    const merchantPromise = (async () => {
      const peer = await (async () => {
        const p = await pos.waitForCentral(2000);
        if (p) return p;
        throw new Error("nenhum central conectou");
      })();
      const conn = await pos.connect(peer.peerId);
      return merchantFlow({
        conn,
        myDeviceId: "pos-01",
        mtu: MTU,
        request: req,
        onProof: async (_r, proof) => {
          // comprovante aceito offline (risco avaliado em pos-risk.ts)
          void proof;
          return { accepted: true, reasons: [], warnings: [] };
        },
      });
    })();

    // Pagador conecta, assina o hello; POS recebe WRITE antes de onData — buffer cobre
    const conn = await central.connect("pos-01");
    await new Promise((r) => setTimeout(r, 10));
    native.centralSubscribe("AA:BB:CC:DD:EE:FF");

    const payResult = await payerFlow({
      conn,
      myDeviceId: "cel-01",
      mtu: MTU,
      onRequest: async (r) => ({
        approved: true,
        proof: createPaymentProof(
          {
            paymentId: r.paymentId,
            payerAddr: payerWallet.address,
            payerPub: toB64(payerWallet.pubKey),
            merchantAddr: r.merchantAddr,
            amountUdrt: r.amountUdrt,
            txB64: toB64(new Uint8Array([1, 2, 3])),
            signedAt: Date.now(),
          },
          payerWallet.privKey
        ),
      }),
    });

    const proof = await merchantPromise;
    expect(payResult.accepted).toBe(true);
    expect(proof).not.toBeNull();
    expect(proof!.paymentId).toBe(req.paymentId);
  });

  it("queda de conexão (unsubscribe): merchantFlow falha sem pendurar", async () => {
    const native = new FakeNative();
    const pos = new PeripheralBleTransport(() => native);
    const central = new FakeCentralTransport(native);
    const merchWallet = generateWallet();

    await pos.advertise({ deviceName: "Droite POS" });
    const req = signPaymentRequest(
      {
        v: 1,
        paymentId: newPaymentId(),
        merchantName: "Padaria",
        merchantAddr: merchWallet.address,
        merchantPub: toB64(merchWallet.pubKey),
        amountUdrt: "500000",
        ts: Date.now(),
        ttlSec: 300,
      },
      merchWallet.privKey
    );

    const merchantPromise = (async () => {
      const peer = await pos.waitForCentral(2000);
      if (!peer) throw new Error("nenhum central");
      const conn = await pos.connect(peer.peerId);
      return merchantFlow({
        conn,
        myDeviceId: "pos-01",
        mtu: MTU,
        request: req,
        onProof: async () => ({ accepted: true, reasons: [], warnings: [] }),
      });
    })();

    const conn = await central.connect("pos-01");
    await new Promise((r) => setTimeout(r, 10));
    native.centralSubscribe("AA:BB:CC:DD:EE:FF");

    // o central some (Bluetooth desligado): nativo emite UNSUBSCRIBED
    const payPromise = payerFlow({
      conn,
      myDeviceId: "cel-01",
      mtu: MTU,
      onRequest: async () => ({ approved: false }),
    }).catch((e) => e);

    await new Promise((r) => setTimeout(r, 20));
    native.centralUnsubscribe();

    const merchantErr = await merchantPromise.then(() => null, (e) => e);
    expect(merchantErr).toBeInstanceOf(Error);
  });

  it("frames escritos antes de onData e notificados antes de subscribe não se perdem", async () => {
    const native = new FakeNative();
    const pos = new PeripheralBleTransport(() => native);

    await pos.advertise({ deviceName: "Droite POS" });

    // central escreve o hello ANTES do merchantFlow abrir a conexão
    const hello = new Uint8Array([9, 8, 7, 6]);
    native.centralWrite(hello);

    // POS escreve o hello ANTES do central assinar (SUBSCRIBED)
    const conn = await pos.connect("AA:BB");
    const txHello = new Uint8Array([1, 1, 2, 3]);
    await conn.write(txHello);

    // central assina agora: notify em buffer deve ser entregue ao sink
    const received: Uint8Array[] = [];
    const central = new FakeCentralTransport(native);
    const centralConn = await central.connect("pos-01");
    centralConn.onData((b) => received.push(b));
    native.centralSubscribe("AA:BB");
    await new Promise((r) => setTimeout(r, 10));

    expect(received.some((b) => b.every((v, i) => v === txHello[i]))).toBe(true);

    // e o hello antigo do central é entregue quando onData do POS registra
    const posReceived: Uint8Array[] = [];
    conn.onData((b) => posReceived.push(b));
    expect(posReceived.some((b) => b.every((v, i) => v === hello[i]))).toBe(true);
  });
});
