// Módulo nativo Android do Droite Pay: GATT server + BLE advertise para o
// papel de POS (periférico). Um central conectado por vez (MVP).
//
// Eventos para o JS (via RCTDeviceEventEmitter):
//   DROITE_BLE_WRITE        { value: base64 }            — central escreveu na char RX
//   DROITE_BLE_SUBSCRIBED   { device: endereço MAC }     — central assinou notify da char TX
//   DROITE_BLE_UNSUBSCRIBED { device: endereço MAC }     — central saiu (queda de conexão)
//   DROITE_BLE_ADV_FAILED   { code: int }                — falha do advertise
//
// Métodos: start(name, serviceUuid, charTx, charRx), notify(valueB64), stop().
package com.droite.bleperipheral;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.Context;
import android.os.ParcelUuid;
import android.util.Base64;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

public class DroiteBlePeripheralModule extends ReactContextBaseJavaModule {

    public static final String EVENT_WRITE = "DROITE_BLE_WRITE";
    public static final String EVENT_SUBSCRIBED = "DROITE_BLE_SUBSCRIBED";
    public static final String EVENT_UNSUBSCRIBED = "DROITE_BLE_UNSUBSCRIBED";
    public static final String EVENT_ADV_FAILED = "DROITE_BLE_ADV_FAILED";

    private static final UUID CCCD_UUID =
            UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private final ReactApplicationContext ctx;
    private BluetoothGattServer gattServer;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothGattCharacteristic charTx;
    private BluetoothGattCharacteristic charRx;
    private final Set<BluetoothDevice> peers = new HashSet<>();

    public DroiteBlePeripheralModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.ctx = reactContext;
    }

    @Override
    public String getName() {
        return "DroiteBlePeripheral";
    }

    private void emit(String event, WritableMap params) {
        ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(event, params);
    }

    private final AdvertiseCallback advCallback = new AdvertiseCallback() {
        @Override
        public void onStartFailure(int errorCode) {
            WritableMap p = Arguments.createMap();
            p.putInt("code", errorCode);
            emit(EVENT_ADV_FAILED, p);
        }
    };

    private final BluetoothGattServerCallback gattCallback = new BluetoothGattServerCallback() {
        @Override
        public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) peers.add(device);
            else if (newState == BluetoothProfile.STATE_DISCONNECTED) peers.remove(device);
        }

        @Override
        public void onCharacteristicReadRequest(BluetoothDevice device, int requestId, int offset,
                                                BluetoothGattCharacteristic characteristic) {
            byte[] value = characteristic.getValue() == null ? new byte[0] : characteristic.getValue();
            byte[] out = offset > 0 && offset < value.length
                    ? java.util.Arrays.copyOfRange(value, offset, value.length) : value;
            gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, out);
        }

        @Override
        public void onCharacteristicWriteRequest(BluetoothDevice device, int requestId,
                                                 BluetoothGattCharacteristic characteristic,
                                                 boolean preparedWrite, boolean responseNeeded,
                                                 int offset, byte[] value) {
            if (characteristic == charRx && offset == 0) {
                WritableMap p = Arguments.createMap();
                p.putString("value", Base64.encodeToString(value, Base64.NO_WRAP));
                emit(EVENT_WRITE, p);
            }
            if (responseNeeded) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            }
        }

        @Override
        public void onDescriptorReadRequest(BluetoothDevice device, int requestId, int offset,
                                            BluetoothGattDescriptor descriptor) {
            if (!CCCD_UUID.equals(descriptor.getUuid())) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, offset, null);
                return;
            }
            byte[] value = charTx.getValue() != null
                    ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    : BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE;
            gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
        }

        @Override
        public void onDescriptorWriteRequest(BluetoothDevice device, int requestId,
                                             BluetoothGattDescriptor descriptor,
                                             boolean preparedWrite, boolean responseNeeded,
                                             int offset, byte[] value) {
            if (CCCD_UUID.equals(descriptor.getUuid())) {
                boolean enable = value != null && value.length > 0 && value[0] != 0;
                WritableMap p = Arguments.createMap();
                p.putString("device", device.getAddress());
                emit(enable ? EVENT_SUBSCRIBED : EVENT_UNSUBSCRIBED, p);
            }
            if (responseNeeded) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            }
        }
    };

    @ReactMethod
    public void start(String name, String serviceUuid, String charTxUuid, String charRxUuid, Promise promise) {
        try {
            stop();
            BluetoothManager manager =
                    (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
            if (manager == null) {
                promise.reject("NO_BT", "Bluetooth não disponível neste aparelho");
                return;
            }
            BluetoothAdapter adapter = manager.getAdapter();
            BluetoothLeAdvertiser leAdvertiser = adapter.getBluetoothLeAdvertiser();
            if (leAdvertiser == null) {
                promise.reject("NO_ADV", "aparelho não suporta BLE advertise");
                return;
            }
            BluetoothGattServer server = manager.openGattServer(ctx, gattCallback);
            if (server == null) {
                promise.reject("NO_GATT", "não foi possível abrir o GATT server");
                return;
            }

            UUID svc = UUID.fromString(serviceUuid);
            BluetoothGattService service = new BluetoothGattService(svc,
                    BluetoothGattService.SERVICE_TYPE_PRIMARY);

            BluetoothGattCharacteristic tx = new BluetoothGattCharacteristic(
                    UUID.fromString(charTxUuid),
                    BluetoothGattCharacteristic.PROPERTY_READ | BluetoothGattCharacteristic.PROPERTY_NOTIFY,
                    BluetoothGattCharacteristic.PERMISSION_READ);
            tx.addDescriptor(new BluetoothGattDescriptor(CCCD_UUID,
                    BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));

            BluetoothGattCharacteristic rx = new BluetoothGattCharacteristic(
                    UUID.fromString(charRxUuid),
                    BluetoothGattCharacteristic.PROPERTY_WRITE
                            | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                    BluetoothGattCharacteristic.PERMISSION_WRITE);

            service.addCharacteristic(tx);
            service.addCharacteristic(rx);
            server.addService(service);

            adapter.setName(name);
            gattServer = server;
            charTx = tx;
            charRx = rx;
            advertiser = leAdvertiser;

            AdvertiseSettings settings = new AdvertiseSettings.Builder()
                    .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                    .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                    .setConnectable(true)
                    .build();
            AdvertiseData data = new AdvertiseData.Builder()
                    .setIncludeDeviceName(true)
                    .addServiceUuid(new ParcelUuid(svc))
                    .build();
            advertiser.startAdvertising(settings, data, advCallback);
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("START_FAILED", e.getMessage(), e);
        }
    }

    /** Envia um frame POS → central (notify na char TX para todos os subscritos). */
    @ReactMethod
    public void notify(String valueB64) {
        if (gattServer == null || charTx == null) return;
        byte[] value = Base64.decode(valueB64, Base64.NO_WRAP);
        charTx.setValue(value);
        for (BluetoothDevice device : peers) {
            gattServer.notifyCharacteristicChanged(device, charTx, false);
        }
    }

    @ReactMethod
    public void stop() {
        if (advertiser != null) {
            advertiser.stopAdvertising(advCallback);
            advertiser = null;
        }
        if (gattServer != null) {
            gattServer.close();
            gattServer = null;
        }
        peers.clear();
        charTx = null;
        charRx = null;
    }
}
