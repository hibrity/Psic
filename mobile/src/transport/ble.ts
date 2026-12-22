// Adaptador do transporte BLE real (react-native-ble-plx) — só roda no aparelho.
// O núcleo (protocolo, cripto, fila) nunca importa este arquivo: tudo passa pela
// interface BleTransport, então o CI testa a lógica sem hardware.
// `require` em vez de import estático para o bundle web/test não puxar o módulo nativo.
import type { BleConnection, BleTransport } from "../core/protocol";
import { CONFIG } from "../config/env";
import { toB64, fromB64 } from "../core/canonical";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const require: (name: string) => any;

export class RnBleTransport implements BleTransport {
  private manager: any;

  private mgr(): any {
    if (!this.manager) this.manager = new (require("react-native-ble-plx").BleManager)();
    return this.manager;
  }

  async advertise(_opts: { deviceName: string }): Promise<{ stop(): Promise<void> }> {
    // react-native-ble-plx é apenas central (scanner) — o papel de anunciante
    // (POS/periférico) exige módulo nativo adicional no Android/iOS.
    // No MVP, o modo Receber usa o fallback por QR Code (src/core/qr.ts).
    // Trabalho futuro: react-native-ble-peripheral ou módulo nativo dedicado.
    throw new Error("anúncio BLE periférico não disponível neste MVP — use o modo QR no aparelho do comerciante");
  }

  async discover(opts: { serviceUuid: string; timeoutMs: number }): Promise<{ peerId: string; name: string } | null> {
    const mgr = this.mgr();
    return new Promise((resolve) => {
      const found: { peerId: string; name: string } | null = null;
      const sub = mgr.onDeviceDiscovered((device: any) => {
        if (found) return;
        resolve({ peerId: device.id, name: device.name ?? device.id });
        sub.remove();
        mgr.stopDeviceScan();
      });
      mgr.startDeviceScan([opts.serviceUuid], { allowDuplicates: false }, () => {});
      setTimeout(() => {
        if (!found) {
          sub.remove();
          mgr.stopDeviceScan();
          resolve(null);
        }
      }, opts.timeoutMs);
    });
  }

  async connect(peerId: string, opts?: { serviceUuid: string; charRx: string; charTx: string }): Promise<BleConnection> {
    const o = { serviceUuid: CONFIG.ble.serviceUuid, charRx: CONFIG.ble.charRx, charTx: CONFIG.ble.charTx, ...opts };
    const mgr = this.mgr();
    const device = await mgr.connectToDevice(peerId, { autoConnect: false, requestMTU: 185 });
    await device.discoverAllServicesAndCharacteristics();
    const svc = (await device.services()).find((s: any) => s.uuid.toLowerCase() === o.serviceUuid.toLowerCase());
    if (!svc) throw new Error("serviço Droite Pay não encontrado no dispositivo");
    const txChar = (await svc.characteristics()).find((c: any) => c.uuid.toLowerCase() === o.charTx.toLowerCase());
    if (!txChar) throw new Error("característica TX não encontrada");

    let dead = false;
    const subs: { remove(): void }[] = [];
    const disconnectCbs: (() => void)[] = [];
    const deviceSub = device.onDisconnected(() => {
      dead = true;
      disconnectCbs.forEach((cb) => cb());
    });
    subs.push(deviceSub);

    // Monitora a TX desde o connect com buffer: o hello do POS (notify) pode
    // chegar antes de o PayLink registrar onData — sem buffer ele se perde.
    const rxBuffer: Uint8Array[] = [];
    let dispatch: ((bytes: Uint8Array) => void) | null = null;
    const monitorSub = device.monitorCharacteristicForService(svc.uuid, o.charTx, (error: any, characteristic: any) => {
      if (error || !characteristic?.value) return;
      const bytes = fromB64(characteristic.value);
      if (dispatch) dispatch(bytes);
      else if (rxBuffer.length < 256) rxBuffer.push(bytes);
    });
    subs.push(monitorSub);

    const conn: BleConnection = {
      write: async (bytes: Uint8Array) => {
        if (dead) throw new Error("conexão BLE perdida");
        await device.writeCharacteristicWithResponseForService(svc.uuid, o.charRx, toB64(bytes));
      },
      onData: (cb) => {
        dispatch = cb;
        const buffer = rxBuffer.splice(0);
        for (const frame of buffer) cb(frame);
      },
      disconnect: async () => {
        dead = true;
        subs.forEach((s) => s.remove());
        await mgr.cancelDeviceConnection(peerId);
      },
      onDisconnect: (cb) => {
        disconnectCbs.push(cb);
      },
    };
    return conn;
  }
}
