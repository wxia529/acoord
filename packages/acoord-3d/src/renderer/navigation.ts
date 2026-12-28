import * as THREE from 'three';
import type { RendererApi } from './types.js';
import { focalPoint, shiftView, ViewHistory, zoomAt } from './cameraMotion.js';
import { createViewCube } from './viewCube.js';
import { bindSpaceMouse } from './spaceMouse.js';

const key = 'acoord.navigation';
const SELECT = 3;
const defaults = {
  selectionLayout: true,
  rotation: 1, zoom: 1, pan: 1, controller: 1, cursor: true, reverse: false,
  LEFT: SELECT, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE,
  trackpad: false, cube: true, fit: 'F', back: '[', forward: ']', center: 'P',
};
type Preferences = typeof defaults;
let active: HTMLCanvasElement | undefined;

function preferences(): Preferences {
  const settings = { ...defaults };
  try {
    const values = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (const name of Object.keys(settings) as (keyof Preferences)[]) {
      const value = values?.[name];
      if (typeof value !== typeof settings[name]) continue;
      const mouse = name === 'LEFT' || name === 'RIGHT' || name === 'MIDDLE';
      // Earlier releases saved LEFT even when only a speed had changed.
      if (name === 'LEFT' && !values.selectionLayout) continue;
      if (mouse && ![0, 1, 2].includes(value) && !(name === 'LEFT' && value === SELECT)) continue;
      if (!mouse && typeof value === 'number' && !(value >= 0.1 && value <= 4)) continue;
      if (typeof value === 'string' && value.length !== 1) continue;
      Object.assign(settings, { [name]: value });
    }
  } catch {
    // Hosts can disable persistent browser storage.
  }
  return settings;
}

/** Bind a per-viewport navigation cube, gesture input, camera history and settings. */
export function bindNavigation(
  canvas: HTMLCanvasElement, renderer: RendererApi, container: HTMLElement, menu: HTMLElement,
): { selects: () => boolean; dispose: () => void } {
  const abort = new AbortController();
  const { signal } = abort;
  const zh = document.documentElement.lang.startsWith('zh');
  const tr = (en: string, cn: string): string => zh ? cn : en;
  const settings = preferences();
  const controls = (): ReturnType<NonNullable<RendererApi['getNavigationControls']>> | undefined =>
    renderer.getNavigationControls?.();
  const enabled = (): boolean => controls()?.enabled !== false;
  const activate = (): void => { active = canvas; };
  if (!active?.isConnected) activate();
  for (const host of [canvas, container, menu]) {
    host.addEventListener('pointerdown', activate, { signal, capture: true });
    host.addEventListener('focusin', activate, { signal });
  }

  const tools = document.createElement('div');
  tools.style.cssText = 'display:grid;gap:6px;font:12px/1.35 system-ui;color:inherit';
  menu.append(tools);
  const button = (parent: HTMLElement, label: string, title: string, fn: () => void): HTMLButtonElement => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.title = title;
    element.setAttribute('aria-label', title);
    element.style.cssText = 'color:inherit;font-size:12px;padding:3px 5px;border:1px solid #8096ad66;border-radius:5px;cursor:pointer;background:#192535';
    element.addEventListener('click', fn, { signal });
    parent.append(element);
    return element;
  };
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;right:8px;bottom:45px;display:grid;justify-items:center;gap:2px;pointer-events:none;color:white';
  container.append(panel);
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:3px;pointer-events:auto';
  const previous = button(bar, '←', tr('Previous view', '上一个视图'), () => history.step(-1));
  const home = button(bar, '⌂', tr('Home view', '初始视图'), () => run('fit'));
  const next = button(bar, '→', tr('Next view', '下一个视图'), () => history.step(1));
  previous.disabled = next.disabled = true;
  const history = new ViewHistory(renderer, (back, forward) => {
    previous.disabled = !back;
    next.disabled = !forward;
  });
  const cube = createViewCube(renderer, zh, () => history.record(), signal);
  panel.append(cube.svg, bar);
  let picking = false;
  const centerLabel = tr('Set rotation center', '设置旋转中心');
  const centerButton = button(tools, centerLabel, centerLabel, () => run('center'));
  const toggleCenter = (value: boolean): void => {
    picking = value;
    centerButton.setAttribute('aria-pressed', String(value));
    centerButton.textContent = value ? tr('Pick a point · Esc to cancel', '拾取中心 · Esc 取消') : centerLabel;
    canvas.style.cursor = value ? 'crosshair' : '';
  };
  const recenter = (x: number, y: number, focus: boolean): void => {
    const hit = focalPoint(renderer, canvas, x, y);
    const target = renderer.getCameraTarget?.();
    if (!target || !hit) return;
    const atom = renderer.pickAtom(renderer.getRaycaster());
    if (!atom && focus) return;
    history.record();
    shiftView(renderer, (atom?.position ?? hit).clone().sub(target));
    if (focus) {
      const rect = canvas.getBoundingClientRect();
      zoomAt(renderer, canvas, rect.left + rect.width / 2, rect.top + rect.height / 2, 1.7);
    }
    history.record();
  };

  function run(action: 'fit' | 'center' | 'back' | 'forward'): void {
    if (action === 'center') toggleCenter(!picking);
    else if (action === 'fit') {
      history.record();
      renderer.fitCamera();
      history.record();
    } else history.step(action === 'back' ? -1 : 1);
  }

  const configure = (): void => {
    const trackball = controls();
    if (!trackball) return;
    trackball.rotateSpeed = settings.rotation * 3;
    trackball.panSpeed = settings.pan * 0.8;
    trackball.zoomSpeed = settings.zoom * 1.2;
    trackball.mouseButtons = { LEFT: settings.LEFT === SELECT ? THREE.MOUSE.PAN : settings.LEFT, MIDDLE: settings.MIDDLE, RIGHT: settings.RIGHT };
    // Navigation shortcuts are handled only by the active canvas.
    trackball.keys = ['', '', ''];
    cube.svg.style.display = settings.cube ? 'block' : 'none';
    home.title = tr('Home view', '初始视图') + ' (' + settings.fit + ')';
  };
  const changes = 'acoord-navigation-changed';
  const save = (): void => {
    configure();
    window.dispatchEvent(new CustomEvent(changes, { detail: settings }));
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Session-only preferences. */ }
  };
  const buttons = { LEFT: tr('Left drag', '左键拖动'), MIDDLE: tr('Middle drag', '中键拖动'), RIGHT: tr('Right drag', '右键拖动') };
  const actions = [tr('Orbit', '旋转'), tr('Zoom', '缩放'), tr('Pan', '平移')];
  for (const id of Object.keys(buttons) as (keyof typeof buttons)[]) {
    const label = document.createElement('label');
    label.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;color:inherit';
    const select = document.createElement('select');
    select.style.cssText = 'background:#0f1725;color:white;margin:0;width:auto;padding:3px';
    actions.forEach((name, index) => select.add(new Option(name, String(index))));
    if (id === 'LEFT') select.add(new Option(tr('Select', '选择'), String(SELECT)));
    select.setAttribute('aria-label', buttons[id]);
    select.name = id;
    select.value = String(settings[id]);
    select.addEventListener('change', () => {
      settings[id] = Number(select.value);
      save();
    }, { signal });
    label.append(buttons[id], select);
    tools.append(label);
  }
  const field = (label: string): HTMLInputElement => {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;margin:0;color:inherit';
    const input = document.createElement('input');
    input.style.cssText = 'background:#0f1725;color:white;padding:2px;margin:0;border:1px solid #64748b;text-align:center;width:50px';
    input.setAttribute('aria-label', label);
    row.append(label, input);
    tools.append(row);
    return input;
  };
  const speeds = { rotation: tr('Orbit speed', '旋转速度'), zoom: tr('Zoom speed', '缩放速度'),
    pan: tr('Pan speed', '平移速度'), controller: tr('3D mouse gain', '三维鼠标增益') };
  for (const id of Object.keys(speeds) as (keyof typeof speeds)[]) {
    const input = field(speeds[id]);
    input.name = id;
    input.type = 'number';
    input.min = '0.1';
    input.max = '4';
    input.step = '0.1';
    input.value = String(settings[id]);
    input.addEventListener('change', () => {
      if (input.validity.valid && Number.isFinite(input.valueAsNumber)) settings[id] = input.valueAsNumber;
      input.value = String(settings[id]);
      save();
    }, { signal });
  }
  const toggles = { cursor: tr('Zoom at cursor', '鼠标位置缩放'), reverse: tr('Reverse wheel', '反转滚轮'),
    trackpad: tr('Two-finger scroll pans', '双指滚动平移'), cube: tr('Navigation cube', '导航立方体') };
  for (const id of Object.keys(toggles) as (keyof typeof toggles)[]) {
    const input = field(toggles[id]);
    input.name = id;
    input.type = 'checkbox';
    input.style.width = '16px';
    input.checked = settings[id];
    input.addEventListener('change', () => { settings[id] = input.checked; save(); }, { signal });
  }
  const shortcuts = { fit: tr('Fit key', '适配键'), back: tr('Back key', '上一视图键'),
    forward: tr('Forward key', '下一视图键'), center: tr('Pivot key', '旋转中心键') };
  const inputs = new Map<keyof typeof shortcuts, HTMLInputElement>();
  for (const id of Object.keys(shortcuts) as (keyof typeof shortcuts)[]) {
    const input = field(shortcuts[id]);
    input.name = id;
    inputs.set(id, input);
    input.value = settings[id];
    input.readOnly = true;
    input.addEventListener('keydown', event => {
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const key = event.key.toUpperCase();
      for (const [other, control] of inputs) {
        if (settings[other] === key) control.value = settings[other] = settings[id];
      }
      input.value = settings[id] = key;
      save();
    }, { signal });
  }
  const sync = (next: Preferences): void => {
    if (next === settings) return;
    Object.assign(settings, next);
    for (const node of tools.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')) {
      const value = settings[node.name as keyof Preferences];
      if (node instanceof HTMLInputElement && typeof value === 'boolean') node.checked = value;
      else node.value = String(value);
    }
    configure();
  };
  window.addEventListener(changes, event => sync((event as CustomEvent<Preferences>).detail), { signal });
  window.addEventListener('storage', event => { if (event.key === key) sync(preferences()); }, { signal });
  const device = document.createElement('button');
  device.type = 'button';
  tools.append(device);
  bindSpaceMouse(renderer, device, () => active === canvas, () => settings.controller, signal, zh);

  canvas.addEventListener('dblclick', event => {
    if (!enabled() || event.altKey || event.button !== 0) return;
    recenter(event.clientX, event.clientY, true);
  }, { signal });
  canvas.addEventListener('pointerdown', event => {
    // Trackball reads the button mapping once, on pointerdown in the bubble phase.
    const trackball = controls();
    if (trackball) {
      trackball.mouseButtons.LEFT = event.altKey || settings.LEFT === SELECT ? THREE.MOUSE.PAN : settings.LEFT;
      trackball.mouseButtons.RIGHT = event.shiftKey ? THREE.MOUSE.ROTATE : settings.RIGHT;
    }
    if (picking && event.button === 0 && !event.altKey) {
      event.stopImmediatePropagation();
      recenter(event.clientX, event.clientY, false);
      toggleCenter(false);
    } else history.record();
  }, { capture: true, signal });
  window.addEventListener('keydown', event => {
    if (active !== canvas || !enabled() || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
      event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true]')) return;
    if (event.key === 'Escape' && picking) toggleCenter(false);
    else {
      const match = [...inputs.keys()].find(id => settings[id] === event.key.toUpperCase());
      if (!match) return;
      if (!event.repeat) run(match);
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { signal, capture: true });

  canvas.addEventListener('wheel', event => {
    if (!enabled()) return;
    activate();
    event.preventDefault();
    event.stopImmediatePropagation();
    const rect = canvas.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    if (settings.trackpad && !event.ctrlKey && !event.metaKey) {
      const a = focalPoint(renderer, canvas, event.clientX, event.clientY);
      const b = focalPoint(renderer, canvas, event.clientX + event.deltaX * unit, event.clientY + event.deltaY * unit);
      if (a && b) shiftView(renderer, b.sub(a).multiplyScalar(settings.pan));
    } else if (event.shiftKey && !event.ctrlKey) {
      renderer.rotateCameraBy('rollCCW', (event.deltaY || event.deltaX) * unit * 0.15 * settings.rotation);
    } else {
      const clicks = THREE.MathUtils.clamp(event.deltaY * unit * (event.ctrlKey ? 0.012 : 0.0018), -1, 1);
      const x = settings.cursor ? event.clientX : rect.left + rect.width / 2;
      const y = settings.cursor ? event.clientY : rect.top + rect.height / 2;
      zoomAt(renderer, canvas, x, y, Math.exp((settings.reverse ? 1 : -1) * clicks * settings.zoom));
    }
  }, { capture: true, passive: false, signal });

  // Trackball handles single-finger orbit and two-finger pinch/pan. Add roll
  // from the signed change in the two-finger line and Safari trackpad rotation.
  const fingers = new Map<number, [number, number]>();
  const angle = (): number => {
    const [[x, y], [u, v]] = fingers.values();
    return Math.atan2(v - y, u - x);
  };
  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') fingers.set(event.pointerId, [event.clientX, event.clientY]);
  }, { signal, capture: true });
  canvas.addEventListener('pointermove', event => {
    if (!fingers.has(event.pointerId)) return;
    const before = fingers.size === 2 ? angle() : undefined;
    fingers.set(event.pointerId, [event.clientX, event.clientY]);
    if (before !== undefined && enabled()) {
      const delta = angle() - before;
      renderer.rotateCameraBy('rollCW', Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI * settings.rotation);
    }
  }, { signal, capture: true });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(name, event => { fingers.delete(event.pointerId); }, { signal });
  }

  let prior = controls();
  configure();
  let last = '';
  const unsubscribe = renderer.addOnCameraMove(() => {
    if (controls() !== prior) { prior = controls(); configure(); }
    const camera = renderer.getCamera();
    const orientation = camera.quaternion.toArray().join(',');
    if (orientation !== last) {
      last = orientation;
      cube.draw();
    }
    history.schedule();
  });
  cube.draw();
  history.record();
  const dispose = (): void => {
    abort.abort();
    if (typeof unsubscribe === 'function') unsubscribe();
    if (active === canvas) active = undefined;
    if (picking) canvas.style.cursor = '';
    if (prior) {
      prior.rotateSpeed = 3;
      prior.panSpeed = 0.8;
      prior.zoomSpeed = 1.2;
      prior.keys = ['KeyA', 'KeyS', 'KeyD'];
      prior.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    }
    history.dispose();
    tools.remove();
    panel.remove();
  };
  return { selects: () => settings.LEFT === SELECT, dispose };
}
