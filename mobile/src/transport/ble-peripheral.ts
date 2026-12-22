// Transporte BLE do lado PERIFÉRICO (POS) — GATT server + advertise.
// O POS anuncia o serviço Droite Pay, o celular do pagador (central, via
// react-native-ble-plx) conecta, escreve os frames na char RX e escuta a
// char TX. Mesma interface BleTransport do transporte central: o núcleo
// (pay-flow, protocolo) não sabe a diferença.
//
// Módulo nativo: react-native-droite-ble-peripheral (Android, Java — GATT
// server + BLE advertise). iOS não tem implementação nativa neste MVP: o
// createNativeApi() lança erro e a UI cai para o QR automaticamente.
//
// O módulo nativo aceita UM central por vez (MVP). O evento WRITE não
// identifica o central — tudo vai para a conexão ativa.
//
// Buffering (mesma lógica do transporte central): frames que chegam antes
// de onData (hello do pagador) ou escritos antes do SUBSCRIBED (hello do
// POS) ficam em fila e são entregues na ordem quando o lado registrar.
import type { BleConnection, BleTransport } from "../core/protocol";
import { toB64, fromB64 } from "../core/canonical";
import { CONFIG } from "../config/env";

export type PeripheralEvent = "WRITE" | "SUBSCRIBED" | "UNSUBSCRIBED" | "ADV_FAILED";

export interface DroiteBlePeripheralNative {
  start(name: string, serviceUuid: string, charTxUuid: string, charRxUuid: string): Promise<boolean>;
  notify(valueB64: string): void;
  stop(): void;
  on(event: PeripheralEvent, cb: (params: { value?: string; device?: string; code?: number }) => void): () => void;
}

/** Adquire o módulo nativo real (Android). Lança erro claro onde não existe. */
export function createNativeApi(): DroiteBlePeripheralNative {
  let native: DroiteBlePeripheralNative | null = null;
  try {
    const mod = require("react-native-droite-ble-peripheral");
    native = (mod && (mod.default ?? mod)) as DroiteBlePeripheralNative | null;
  } catch {
    native = null;
  }
  if (!native) {
    throw new Error(
      "módulo BLE periférico indisponível (requer build dev client no Android) — use o modo QR"
    );
  }
  const { NativeEventEmitter } = require("react-native");
  const emitter = new NativeEventEmitter(native);
  const EVENTS: Record<PeripheralEvent, string> = {
    WRITE: "DROITE_BLE_WRITE",
    SUBSCRIBED: "DROITE_BLE_SUBSCRIBED",
    UNSUBSCRIBED: "DROITE_BLE_UNSUBSCRIBED",
    ADV_FAILED: "DROITE_BLE_ADV_FAILED",
  };
  return {
    start: (name, serviceUuid, charTx, charRx) => native.start(name, serviceUuid, charTx, charRx),
    notify: (valueB64) => native.notify(valueB64),
    stop: () => native.stop(),
    on: (event, cb) => {
      const sub = emitter.addListener(EVENTS[event], cb);
      return () => sub.remove();
    },
  };
}

export class PeripheralBleTransport implements BleTransport {
  private native: DroiteBlePeripheralNative;
  private advertising = false;
  private unsubs: (() => void)[] = [];
  private rxBuffer: Uint8Array[] = [];
  private txBuffer: Uint8Array[] = [];
  private dispatch: ((bytes: Uint8Array) => void) | null = null;
  private subscribed = false;
  private disconnectCbs: (() => void)[] = [];
  private centralResolver: ((peer: { peerId: string; name: string }) => void) | null = null;

  constructor(nativeFactory?: () => DroiteBlePeripheralNative) {
    this.native = nativeFactory ? nativeFactory() : createNativeApi();
  }

  /** Anuncia o serviço do POS. Devolve stop() para encerrar. */
  async advertise(opts: { deviceName: string }): Promise<{ stop(): Promise<void> }> {
    if (this.advertising) throw new Error("caixa já está aberta (advertise em curso)");
    this.unsubs.push(
      this.native.on("WRITE", (p) => {
        if (!p.value) return;
        const bytes = fromB64(p.value);
        if (this.dispatch) this.dispatch(bytes);
        else if (this.rxBuffer.length < 256) this.rxBuffer.push(bytes);
      })
    );
    this.unsubs.push(
      this.native.on("SUBSCRIBED", (p) => {
        this.subscribed = true;
        const buffer = this.txBuffer.splice(0);
        for (const frame of buffer) this.native.notify(toB64(frame));
        if (p.device && this.centralResolver) {
          const resolve = this.centralResolver;
          this.centralResolver = null;
          resolve({ peerId: p.device, name: p.device });
        }
      })
    );
    this.unsubs.push(
      this.native.on("UNSUBSCRIBED", () => {
        this.subscribed = false;
        this.disconnectCbs.forEach((cb) => cb());
      })
    );
    try {
      await this.native.start(
        opts.deviceName,
        CONFIG_SAFE.serviceUuid,
        CONFIG_SAFE.charTx,
        CONFIG_SAFE.charRx
      );
      this.advertising = true;
    } catch (e) {
      this.detach();
      throw e;
    }
    return {
      stop: async () => {
        this.native.stop();
        this.detach();
        this.advertising = false;
      },
    };
  }

  /** Espera um central assinar a char TX (sinal de conexão + pronto para notify). */
  async waitForCentral(timeoutMs: number): Promise<{ peerId: string; name: string } | null> {
    if (this.subscribed) return { peerId: "connected", name: "connected" };
    return new Promise((resolve) => {
      this.centralResolver = resolve;
      setTimeout(() => {
        if (this.centralResolver === resolve) {
          this.centralResolver = null;
          resolve(null);
        }
      }, timeoutMs);
    });
  }

  /** Conexão com o central ativo: write = notify na char TX, onData = writes na RX. */
  async connect(_peerId: string): Promise<BleConnection> {
    const conn: BleConnection = {
      write: async (bytes: Uint8Array) => {
        if (!this.advertising) throw new Error("conexão BLE perdida");
        if (this.subscribed) {
          this.native.notify(toB64(bytes));
        } else if (this.txBuffer.length < 256) {
          this.txBuffer.push(bytes);
        }
      },
      onData: (cb) => {
        this.dispatch = cb;
        const buffer = this.rxBuffer.splice(0);
        for (const frame of buffer) cb(frame);
      },
      disconnect: async () => {
        this.dispatch = null;
      },
      onDisconnect: (cb) => {
        this.disconnectCbs.push(cb);
      },
    };
    return conn;
  }

  async discover(_opts: { serviceUuid: string; timeoutMs: number }): Promise<{ peerId: string; name: string } | null> {
    void _opts;
    return null;
  }

  private detach(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.dispatch = null;
    this.subscribed = false;
  }
}
const CONFIG_SAFE = CONFIG.ble;
