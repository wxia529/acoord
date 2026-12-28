import type { RendererApi } from './types.js';
import { navigateSixAxes } from './cameraMotion.js';

interface Report extends Event {
  reportId: number;
  data: DataView;
}

interface SpaceDevice extends EventTarget {
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
}

interface DeviceNavigator extends Navigator {
  hid?: {
    requestDevice(options: { filters: { vendorId: number; usagePage: number; usage: number }[] }): Promise<SpaceDevice[]>;
  };
}

/** Decode signed little-endian translation, rotation or composite 3Dconnexion HID reports. */
export function decodeSpaceReport(id: number, data: DataView, previous: number[]): number[] | null {
  if ((id !== 1 && id !== 2) || data.byteLength < 6) return null;
  const axes = previous.slice();
  const offset = id === 2 ? 3 : 0;
  const count = id === 1 && data.byteLength >= 12 ? 6 : 3;
  for (let i = 0; i < count; i++) axes[i + offset] = data.getInt16(2 * i, true) / 350;
  return axes;
}

/** Only the active viewport consumes gamepad or explicitly authorized HID events. */
export function bindSpaceMouse(
  renderer: RendererApi, button: HTMLButtonElement, active: () => boolean,
  gain: () => number, signal: AbortSignal, zh: boolean,
): void {
  const idle = [0, 0, 0, 0, 0, 0];
  let device: SpaceDevice | undefined;
  let axes = idle;
  let lastEvent = 0;
  let lastFrame = 0;
  let frame = 0;
  const connect = zh ? '连接 3D 鼠标' : 'Connect 3D mouse';
  const connected = zh ? '断开 3D 鼠标' : 'Disconnect 3D mouse';
  button.textContent = connect;
  const hid = (navigator as DeviceNavigator).hid;
  const receive = (event: Event): void => {
    const report = event as Report;
    const values = decodeSpaceReport(report.reportId, report.data, axes);
    if (values) {
      axes = values;
      lastEvent = performance.now();
    }
  };
  const disconnect = (): void => {
    if (!device) return;
    device.removeEventListener('inputreport', receive);
    if (device.opened) void device.close().catch(() => {});
    device = undefined;
    axes = idle;
    button.textContent = connect;
  };
  const gamepad = (): Gamepad | undefined => {
    try { return Array.from(navigator.getGamepads?.() ?? [])
    .find((pad): pad is Gamepad => !!pad && /SpaceMouse|SpaceNavigator|3Dconnexion/i.test(pad.id) && pad.axes.length >= 6);
    } catch { return undefined; } // Webviews may disallow Gamepad access.
  };
  const move = (time: number): void => {
    if (signal.aborted) return;
    const pad = device ? undefined : gamepad();
    if (!pad && !device) { frame = 0; return; }
    if (active() && renderer.getNavigationControls?.()?.enabled && !document.hidden) {
      const values = pad ? Array.from(pad.axes) : time - lastEvent < 250 ? axes : idle;
      navigateSixAxes(renderer, values, (time - lastFrame) / 1000, gain());
    }
    lastFrame = time;
    frame = requestAnimationFrame(move);
  };
  const start = (): void => {
    if (!frame && (device || gamepad())) frame = requestAnimationFrame(move);
  };
  window.addEventListener('gamepadconnected', start, { signal });
  start();
  button.addEventListener('click', async () => {
    if (device) { disconnect(); return; }
    if (!hid) {
      button.textContent = gamepad() ? (zh ? '六轴设备已启用' : 'Six axes active')
        : (zh ? '未检测到兼容设备' : 'No compatible device detected');
      return;
    }
    try {
      const [choice] = await hid.requestDevice({
        filters: [0x256f, 0x046d].map(vendorId => ({ vendorId, usagePage: 1, usage: 8 })),
      });
      if (!choice || signal.aborted) return;
      if (!choice.opened) await choice.open();
      if (signal.aborted) { await choice.close(); return; }
      device = choice;
      device.addEventListener('inputreport', receive);
      button.textContent = connected;
      start();
    } catch (error) {
      button.textContent = error instanceof Error ? error.message : String(error);
    }
  }, { signal });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    disconnect();
  }, { once: true });
}
