import {
  FTMS_ROWER_DATA_UUID,
  FTMS_SERVICE_UUID,
  parseRowerData,
  type RowerData,
} from './ftms-parser';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface ConnectOptions {
  acceptAllDevices?: boolean;
}

export interface TelemetryCallbacks {
  onStatusChange: (status: ConnectionStatus, deviceName?: string, errorMessage?: string) => void;
  onReading: (reading: RowerData) => void;
  onParseError?: (error: string, rawHex: string) => void;
}

export interface TelemetrySource {
  connect(options?: ConnectOptions): Promise<void>;
  reconnect(): Promise<void>;
  disconnect(): Promise<void>;
  getStatus(): ConnectionStatus;
  getDeviceName(): string | null;
}

const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000] as const;

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator && navigator.bluetooth !== undefined;
}

export class BleClient implements TelemetrySource {
  private status: ConnectionStatus = 'disconnected';
  private device: BluetoothDevice | null = null;
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private userInitiatedDisconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;

  private readonly handleCharacteristicChanged = (event: Event): void => {
    const target = event.target as BluetoothRemoteGATTCharacteristic | null;
    const value = target?.value;
    if (!value) {
      return;
    }

    const result = parseRowerData(value);
    if (result.ok) {
      this.callbacks.onReading(result.data);
    } else {
      this.callbacks.onParseError?.(result.error, result.rawHex);
    }
  };

  private readonly handleDeviceDisconnected = (): void => {
    this.detachCharacteristicListener();

    if (this.userInitiatedDisconnect) {
      this.setStatus('disconnected');
      return;
    }

    if (this.device) {
      this.scheduleReconnect();
    } else {
      this.setStatus('disconnected', undefined, 'Bluetooth connection lost.');
    }
  };

  constructor(private readonly callbacks: TelemetryCallbacks) {}

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getDeviceName(): string | null {
    return this.device?.name ?? null;
  }

  async connect(options: ConnectOptions = {}): Promise<void> {
    if (!isWebBluetoothSupported()) {
      const message = 'Web Bluetooth is not supported in this browser. Use Android Chrome over HTTPS.';
      this.setStatus('disconnected', undefined, message);
      throw new Error(message);
    }

    this.clearReconnectTimer();
    this.userInitiatedDisconnect = false;
    this.setStatus('connecting');

    try {
      const requestOptions: RequestDeviceOptions = options.acceptAllDevices
        ? { acceptAllDevices: true, optionalServices: [FTMS_SERVICE_UUID] }
        : { filters: [{ services: [FTMS_SERVICE_UUID] }] };

      const selectedDevice = await navigator.bluetooth.requestDevice(requestOptions);

      if (this.device && this.device !== selectedDevice) {
        this.device.removeEventListener('gattserverdisconnected', this.handleDeviceDisconnected);
        this.detachCharacteristicListener();
        this.device.gatt?.disconnect();
      }

      this.device = selectedDevice;
      this.device.addEventListener('gattserverdisconnected', this.handleDeviceDisconnected);

      await this.connectGattAndSubscribe();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bluetooth connection cancelled or failed.';
      this.setStatus('disconnected', undefined, message);
      throw err;
    }
  }

  async reconnect(): Promise<void> {
    if (!this.device) {
      await this.connect();
      return;
    }

    this.clearReconnectTimer();
    this.userInitiatedDisconnect = false;
    this.reconnectAttempt = 0;
    this.setStatus('reconnecting');

    try {
      await this.connectGattAndSubscribe();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Reconnect failed.';
      this.setStatus('disconnected', undefined, message);
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    this.userInitiatedDisconnect = true;
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;

    const char = this.characteristic;
    this.detachCharacteristicListener();
    if (char) {
      try {
        await char.stopNotifications();
      } catch {
        // Ignore stopNotifications errors if GATT already dropped.
      }
    }

    if (this.device) {
      this.device.removeEventListener('gattserverdisconnected', this.handleDeviceDisconnected);
      if (this.device.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    }

    this.setStatus('disconnected');
  }

  private async connectGattAndSubscribe(): Promise<void> {
    if (!this.device?.gatt) {
      throw new Error('Selected Bluetooth device does not expose a GATT server.');
    }

    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(FTMS_SERVICE_UUID);
    const characteristic = await service.getCharacteristic(FTMS_ROWER_DATA_UUID);

    this.detachCharacteristicListener();
    this.characteristic = characteristic;
    characteristic.addEventListener('characteristicvaluechanged', this.handleCharacteristicChanged);
    await characteristic.startNotifications();

    this.reconnectAttempt = 0;
    this.setStatus('connected');
  }

  private scheduleReconnect(): void {
    const delayMs = RECONNECT_DELAYS_MS[this.reconnectAttempt];
    if (delayMs === undefined) {
      this.reconnectAttempt = 0;
      this.setStatus('disconnected', undefined, 'Bluetooth connection lost. Tap Reconnect to retry.');
      return;
    }

    this.reconnectAttempt += 1;
    this.setStatus('reconnecting');
    this.clearReconnectTimer();

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.userInitiatedDisconnect || !this.device) {
        return;
      }
      void this.connectGattAndSubscribe().catch(() => {
        if (!this.userInitiatedDisconnect) {
          this.scheduleReconnect();
        }
      });
    }, delayMs);
  }

  private detachCharacteristicListener(): void {
    if (this.characteristic) {
      this.characteristic.removeEventListener(
        'characteristicvaluechanged',
        this.handleCharacteristicChanged,
      );
      this.characteristic = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(status: ConnectionStatus, deviceName?: string, errorMessage?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, deviceName ?? this.device?.name ?? undefined, errorMessage);
  }
}
