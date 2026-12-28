import type { FigureOptions } from './figure.js';
import * as THREE from 'three';
import type { RendererApi } from './renderer/types.js';
import { Hits, segmentDistance, insideLasso, type Point } from './pickIndex.js';
import type { Structure } from './types/wire.js';
import { shiftView } from './renderer/cameraMotion.js';
import { bindNavigation } from './renderer/navigation.js';

type Triple = [number, number, number];
export interface MouseEdit {
  ids: string[];
  kind: 'move' | 'distance' | 'angle' | 'dihedral';
  delta: Triple;
  snap: 'none' | 'grid' | 'lattice' | 'angle';
}
export interface MouseHost {
  setStyle?(options: FigureOptions | null): void;
  enabled(): boolean;
  selection(): string[];
  select(ids: string[]): void;
  edit(edit: MouseEdit, finish: boolean): void;
  cancel(): void;
  bond?(a: string, b: string, remove: boolean): void;
  context?(x: number, y: number): void;
  regionMode?(): 'atoms' | 'bonds' | 'both';
  regionBonds?(keys: string[], mode: 'add' | 'subtract' | 'replace'): void;
  pickBond?(key: string, toggle: boolean): void;
  fit?(): void;
  pick?(id: string | null, toggle: boolean): void;
  readOnly?(): boolean;
}
const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
interface Gesture {
  id: number;
  button: number;
  start: Point;
  path: Point[];
  source?: Structure;
  shape?: string;
  mode: 'replace' | 'add' | 'subtract';
  edit?: MouseEdit;
  drag: boolean;
  ownsPointer?: boolean;
  resumeNavigation?: boolean;
  normal?: THREE.Vector3;
  anchor?: THREE.Vector3;
}
const preferences = 'acoord.pointer.v1';
const changeEvent = 'acoord-pointer-change';

/** Bind a document adapter to shared picking, selection and editing gestures. */
export function bindMouse(canvas: HTMLCanvasElement, engine: RendererApi, host: MouseHost): () => void {
  const parent = canvas.parentElement;
  if (!parent) throw new Error('Missing canvas parent');
  const controller = new AbortController();
  const { signal } = controller;
  const zh = (): boolean => document.documentElement.lang.toLowerCase().startsWith('zh');
  const tr = (en: string, cn: string): string => (zh() ? cn : en);
  const layer = document.createElement('div');
  layer.className = 'acoord-pointer';
  layer.style.cssText =
    'position:absolute;inset:0;pointer-events:none;overflow:hidden;font:12px system-ui;color:#deebfa;z-index:2';
  parent.append(layer);
  const make = (css: string, owner: HTMLElement = layer): HTMLDivElement => {
    const node = document.createElement('div');
    node.style.cssText = css;
    owner.append(node);
    return node;
  };
  const panel =
    'position:absolute;color:#e1eaf6;background:#141d2cf7;border:1px solid #39495e;border-radius:8px;padding:9px;box-shadow:0 5px 18px #0004;';
  const menu = make(
    panel +
      'pointer-events:auto;bottom:41px;right:8px;max-height:calc(100% - 55px);overflow:auto;width:min(285px,95%);z-index:8;box-sizing:border-box',
  );
  menu.hidden = true;
  const button = (label: string, owner: HTMLElement, run: () => void): HTMLButtonElement => {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.style.cssText =
      'pointer-events:auto;padding:5px 8px;background:#202e41;color:#e1eaf6;border-radius:5px;border:1px solid #425571;cursor:pointer;font:12px system-ui';
    node.onclick = run;
    owner.append(node);
    return node;
  };
  const launcher = button(tr('Mouse', '鼠标'), layer, () => {
    menu.hidden = !menu.hidden;
  });
  launcher.className = 'mouse-settings';
  launcher.style.cssText += ';position:absolute;right:9px;bottom:9px';
  const options = make('display:grid;gap:7px', menu);
  const entries = new Map<string, HTMLSelectElement>();
  function load(): void {
    try {
      const data = JSON.parse(localStorage.getItem(preferences) ?? '{}');
      for (const [key, node] of entries)
        if (Array.from(node.options).some((o) => o.value === data[key])) node.value = data[key];
    } catch {
      /* Optional local preferences */
    }
  }
  function choice(key: string, label: string, values: string[], names: string[]): HTMLSelectElement {
    const row = make('display:flex;justify-content:space-between;align-items:center;gap:6px', options);
    row.textContent = label;
    const select = document.createElement('select');
    select.style.cssText =
      'width:52%;margin:0;padding:4px;background:#0e1622;color:#deebfa;border:1px solid #39495e;font:12px system-ui';
    select.setAttribute('aria-label', label);
    values.forEach((value, i) => select.add(new Option(names[i], value)));
    entries.set(key, select);
    row.append(select);
    select.onchange = () => {
      try {
        localStorage.setItem(
          preferences,
          JSON.stringify(Object.fromEntries(Array.from(entries, ([k, n]) => [k, n.value]))),
        );
      } catch {
        /* Session only */
      }
      window.dispatchEvent(new Event(changeEvent));
    };
    return select;
  }
  const shape = choice(
    'shape',
    tr('Selection shape', '选择形状'),
    ['box', 'lasso', 'brush', 'sphere'],
    zh() ? ['框选', '套索', '笔刷', '球形'] : ['Box', 'Lasso', 'Brush', 'Sphere'],
  );
  const visible = choice(
    'depth',
    tr('Depth', '深度'),
    ['all', 'visible'],
    zh() ? ['穿透', '可见中心'] : ['Through', 'Visible centers'],
  );
  const brush = choice(
    'brush',
    tr('Brush radius', '笔刷半径'),
    ['20', '8', '40', '80'],
    ['20 px', '8 px', '40 px', '80 px'],
  );
  const plane = choice(
    'plane',
    tr('Atom movement plane', '原子平移平面'),
    ['screen', 'XY', 'YZ', 'XZ'],
    [tr('Screen', '屏幕'), 'XY', 'YZ', 'XZ'],
  );
  const snap = choice(
    'snap',
    tr('Snap', '吸附'),
    ['none', 'grid', 'lattice', 'angle'],
    [tr('Off', '关闭'), '0.1 Å', tr('Lattice', '晶格点'), '15°'],
  );
  const delay = choice(
    'hover',
    tr('Hover delay', '悬停延迟'),
    ['300', '0', '700', 'off'],
    ['300 ms', '0 ms', '700 ms', tr('Off', '关闭')],
  );
  load();
  window.addEventListener(changeEvent, load, { signal });
  window.addEventListener('storage', load, { signal });
  make('line-height:1.6;color:#9fb6ce', options).textContent = tr(
    'Left drag selects · Shift/Ctrl adds · Shift+Alt+left subtracts. Alt+left pans · Shift+right rotates · Shift+Alt+right moves atoms.',
    '左键拖选，Shift/Ctrl 追加，Shift+Alt+左键减选。Alt+左键平移视图，Shift+右键旋转，Shift+Alt+右键移动原子。',
  );
  const pivot = (): void => {
    const target = engine.getCameraTarget?.();
    if (!target) return;
    const center = new THREE.Vector3();
    let count = 0;
    for (const id of host.selection()) {
      const site = engine.getAtomTargets().get(id);
      if (site) {
        center.add(site.position);
        count++;
      }
    }
    if (count) shiftView(engine, center.divideScalar(count).sub(target));
    menu.hidden = true;
  };
  button(tr('Center on selection', '以选区为中心'), options, pivot);
  canvas.addEventListener('acoord-pivot', pivot, { signal });
  canvas.addEventListener(
    'acoord-settings',
    () => {
      menu.hidden = false;
    },
    { signal },
  );
  const nav = make('margin-top:10px;display:grid;gap:6px', menu);
  canvas.addEventListener('wheel', () => clear(), { signal, capture: true });
  const navigation = bindNavigation(canvas, engine, layer, nav);
  const hits = new Hits(engine, canvas);
  const tip = make(panel + 'white-space:pre;max-width:95%;overflow:hidden;line-height:1.6;');
  const ring = make('position:absolute;border:2px solid #69efd5;border-radius:50%;box-sizing:border-box');
  const line = make('position:absolute;background:#69efd5;height:3px;transform-origin:0 50%');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:hidden';
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.append(path);
  layer.append(svg);
  const badge = make(
    'position:absolute;bottom:10px;left:50%;transform:translateX(-50%);display:flex;gap:5px',
  );
  const planes = make('display:flex;gap:2px', badge);
  for (const axis of ['XY', 'YZ', 'XZ']) {
    const grip = button(axis, planes, () => {});
    grip.dataset.plane = axis;
    grip.style.cursor = 'move';
    grip.title = tr('Drag in plane ', '平面内拖动 ') + axis;
    grip.addEventListener('pointerdown', begin, { signal, capture: true });
  }
  const handle = button('', badge, () => {});
  handle.style.cursor = 'ew-resize';
  let gesture: Gesture | undefined,
    frame = 0,
    timer = 0,
    revision = '',
    lastData: Structure | undefined;
  const clear = (): void => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    tip.hidden = ring.hidden = line.hidden = true;
  };
  clear();
  const point = (event: PointerEvent): Point => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  function show(text: string, p: Point): void {
    tip.textContent = text;
    tip.hidden = false;
    tip.style.left = Math.max(2, Math.min(p.x + 15, canvas.clientWidth - tip.offsetWidth - 4)) + 'px';
    tip.style.top = Math.max(2, Math.min(p.y + 18, canvas.clientHeight - tip.offsetHeight - 4)) + 'px';
  }
  function hover(p: Point): void {
    if (delay.value === 'off' || gesture || !host.enabled()) return;
    hits.refresh();
    const site = hits.atom(p);
    const edge = site ? undefined : hits.bond(p);
    const data = engine.getMouseData?.();
    if (!data) return;
    if (site) {
      const r = Math.max(7, site.radius + 3);
      Object.assign(ring.style, {
        left: site.x - r + 'px',
        top: site.y - r + 'px',
        width: 2 * r + 'px',
        height: 2 * r + 'px',
      });
      ring.hidden = false;
    } else if (edge) {
      Object.assign(line.style, {
        left: edge.a.x + 'px',
        top: edge.a.y + 'px',
        width: dist(edge.a, edge.b) + 'px',
        transform: 'rotate(' + Math.atan2(edge.b.y - edge.a.y, edge.b.x - edge.a.x) + 'rad)',
      });
      line.hidden = false;
    } else return;
    timer = window.setTimeout(() => {
      if (site) {
        const i = hits.numbers.get(site.target.id) ?? -1;
        const atom = data.atoms[i];
        if (atom) {
          const image = site.target.position.clone().divideScalar(engine.getScale());
          const translated =
            data.vesta && image.distanceToSquared(new THREE.Vector3(...atom.position)) > 1e-10;
          const xyz = (translated ? image.toArray() : atom.position).map((n) => n.toFixed(4)).join('   ');
          const frac = translated ? undefined : atom.fractionalPosition?.map((n) => n.toFixed(4)).join('   ');
          show(
            atom.element +
              '  #' +
              (i + 1) +
              (translated ? tr(' · image', ' · 周期镜像') : '') +
              '\nXYZ   ' +
              xyz +
              ' Å' +
              (frac ? '\nuvw   ' + frac : ''),
            p,
          );
        }
      } else if (edge) {
        const b = edge.bond;
        const symbol = (id: string): string => data.atoms[hits.numbers.get(id) ?? -1]?.element ?? '?';
        const length =
          new THREE.Vector3(...b.start).distanceTo(new THREE.Vector3(...b.end)) * (b.periodicStub ? 2 : 1);
        show(
          symbol(b.atomId1) +
            ' — ' +
            symbol(b.atomId2) +
            '   ' +
            length.toFixed(4) +
            ' Å' +
            (b.periodicStub ? '  PBC' : ''),
          p,
        );
      }
    }, Number(delay.value));
  }

  const toggleBond = button('', badge, () => {
    const [a, b] = host.selection();
    const exists = engine
      .getMouseData?.()
      ?.bonds.some(
        (edge) => (edge.atomId1 === a && edge.atomId2 === b) || (edge.atomId1 === b && edge.atomId2 === a),
      );
    if (a && b && !host.readOnly?.()) host.bond?.(a, b, !!exists);
  });
  const styles = make(
    'position:absolute;top:12px;right:12px;display:grid;gap:4px;justify-items:end;pointer-events:auto',
  );
  const stylePicker = (label: string, values: Record<string, string>): HTMLSelectElement => {
    const select = document.createElement('select');
    select.setAttribute('aria-label', label);
    select.title = label;
    select.style.cssText =
      'color:#e1eaf6;background:#192535;border:1px solid #425571;border-radius:6px;font:12px system-ui;padding:5px;width:auto;margin:0;cursor:pointer';
    for (const [value, text] of Object.entries(values)) select.add(new Option(text, value));
    styles.append(select);
    return select;
  };
  const preset = stylePicker(tr('Viewport style', '视口风格'), {
    classic: tr('Classic', '经典'),
    vesta: 'VESTA',
  });
  const boundary = stylePicker(tr('Viewport boundary', '视口周期边界'), {
    complete: tr('Complete', '完整配位'),
    closed: tr('Closed', '闭合晶胞'),
    cell: tr('Cell', '仅晶胞'),
  });
  const model = stylePicker(tr('Viewport model', '视口模型'), {
    'ball-stick': tr('Ball and stick', '球棍模型'),
    spacefill: tr('Space filling', '空间填充'),
  });
  const count = make(
    'background:#192535;color:#9fede0;padding:3px 6px;border-radius:4px;font:11px system-ui;max-width:150px',
    styles,
  );
  const switchStyle = (): void => {
    const current = engine.getMouseData?.()?.vesta?.options;
    host.setStyle?.(
      preset.value === 'classic'
        ? null
        : {
            format: 'acoord.style/1',
            preset: 'vesta',
            view: 'top',
            rotate: [0, 0, 0],
            cell: true,
            ...current,
            boundary: boundary.value as FigureOptions['boundary'],
            style: model.value as FigureOptions['style'],
          },
    );
  };
  for (const select of [preset, model, boundary]) select.onchange = switchStyle;
  function refresh(): void {
    const data = engine.getMouseData?.(),
      ids = host.selection();
    const key = JSON.stringify([ids.length <= 4 ? ids : ids.length, host.enabled(), host.readOnly?.(), zh()]);
    if (lastData === data && revision === key) return;
    if (lastData !== data) clear();
    revision = key;
    lastData = data;
    hits.invalidate();
    const vesta = data?.vesta;
    styles.style.display = host.setStyle && data?.unitCellParams && !host.readOnly?.() ? 'grid' : 'none';
    styles.style.top = canvas.clientWidth < 590 ? '74px' : '12px';
    preset.value = vesta ? 'vesta' : 'classic';
    preset.style.borderColor = vesta ? '#58dfd2' : '#425571';
    boundary.value = vesta?.options.boundary ?? 'complete';
    model.value = vesta?.options.style ?? 'ball-stick';
    for (const el of [boundary, model]) el.style.display = vesta ? 'block' : 'none';
    count.style.display = vesta || data?.viewportWarning ? 'block' : 'none';
    count.textContent = data?.viewportWarning ?? (vesta ? vesta.counts[2] + tr(' sites', ' 个显示位置') : '');
    launcher.textContent = tr('Mouse', '鼠标');
    badge.style.display = host.enabled() && !host.readOnly?.() && ids.length ? 'flex' : 'none';
    handle.style.display = ids.length >= 2 && ids.length <= 4 ? 'block' : 'none';
    planes.style.display = canvas.clientWidth < 550 && ids.length >= 2 && ids.length <= 4 ? 'none' : 'flex';
    handle.textContent =
      '↔ ' +
      (ids.length === 2
        ? tr('Distance', '距离')
        : ids.length === 3
          ? tr('Angle', '键角')
          : tr('Dihedral', '二面角'));
    handle.dataset.edit = String(ids.length);
    toggleBond.style.display = ids.length === 2 && host.bond ? 'block' : 'none';
    if (ids.length === 2) {
      const [a, b] = ids;
      const exists = data?.bonds.some(
        (edge) => (edge.atomId1 === a && edge.atomId2 === b) || (edge.atomId1 === b && edge.atomId2 === a),
      );
      toggleBond.textContent = exists ? tr('Remove bond', '删除键') : tr('Create bond', '新建键');
    }
  }
  refresh();
  const unsubscribe = engine.addOnCameraMove(refresh);
  const resize = new ResizeObserver(() => {
    revision = '';
    refresh();
  });
  resize.observe(canvas);
  canvas.addEventListener('acoord-refresh', refresh, { signal });
  const capture = { capture: true, signal };
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Node && !layer.contains(event.target)) menu.hidden = true;
    },
    capture,
  );
  function hitPlane(g: Gesture, p: Point): THREE.Vector3 | null {
    if (!g.normal || !g.anchor) return null;
    const ray = engine.getRaycaster();
    ray.setFromCamera(
      new THREE.Vector2((2 * p.x) / canvas.clientWidth - 1, 1 - (2 * p.y) / canvas.clientHeight),
      engine.getCamera(),
    );
    if (Math.abs(ray.ray.direction.dot(g.normal)) < 0.02) return null;
    return ray.ray.intersectPlane(
      new THREE.Plane().setFromNormalAndCoplanarPoint(g.normal, g.anchor),
      new THREE.Vector3(),
    );
  }
  function begin(e: PointerEvent, measurement = false): void {
    menu.hidden = true;
    clear();
    if (e.pointerType === 'touch' && !e.isPrimary) {
      cancel();
      return;
    }
    const mouse = e.pointerType !== 'touch';
    const moveAtoms = mouse && e.button === 2 && e.altKey && e.shiftKey;
    const subtract = mouse && e.button === 0 && e.altKey && e.shiftKey;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    // Camera gestures go straight to Trackball, even over an atom.
    if (mouse && !moveAtoms && ((e.button === 0 && e.altKey && !subtract) || (e.button === 2 && e.shiftKey)))
      return;
    const available = host.enabled() && !gesture && e.isPrimary && [0, 2].includes(e.button);
    if (moveAtoms && !available) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
    if (!available) return;
    const p = point(e);
    const g: Gesture = {
      start: p,
      path: [p],
      id: e.pointerId,
      button: e.button,
      mode: subtract ? 'subtract' : additive ? 'add' : 'replace',
      drag: false,
      source: engine.getMouseData?.(),
    };
    gesture = g;
    if (e.button !== 0 && !moveAtoms) return;
    if (moveAtoms) captureGesture(e, g);
    const axis = e.target instanceof HTMLElement ? e.target.dataset.plane : undefined;
    if (
      mouse &&
      e.button === 0 &&
      (navigation.selects() || additive) &&
      !axis &&
      e.target !== handle &&
      !measurement
    ) {
      g.shape = shape.value;
      if (g.shape === 'sphere') {
        hits.refresh();
        g.anchor = hits.atom(p)?.target.position.clone() ?? engine.getCameraTarget?.()?.clone();
      }
      g.normal = engine.getCamera().getWorldDirection(new THREE.Vector3());
    } else if (!host.readOnly?.() && (moveAtoms || axis || measurement || e.target === handle)) {
      hits.refresh();
      const site = hits.atom(p);
      let ids = host.selection().slice();
      let kind: MouseEdit['kind'] = 'move';
      if (measurement || e.target === handle) {
        kind = ids.length === 2 ? 'distance' : ids.length === 3 ? 'angle' : 'dihedral';
      } else if (axis) {
        const anchor = engine.getAtomTargets().get(ids[0]);
        if (!anchor) {
          cancel();
          return;
        }
        g.anchor = anchor.position.clone();
        g.normal = new THREE.Vector3(+(axis === 'YZ'), +(axis === 'XZ'), +(axis === 'XY'));
      } else if (site || ids.length) {
        if (site && !ids.includes(site.target.id)) ids = [site.target.id];
        const target = site?.target ?? engine.getAtomTargets().get(ids[0]);
        if (!target) return;
        g.anchor = target.position.clone();
        g.normal =
          plane.value === 'screen'
            ? engine.getCamera().getWorldDirection(new THREE.Vector3())
            : new THREE.Vector3(+(plane.value === 'YZ'), +(plane.value === 'XZ'), +(plane.value === 'XY'));
      } else return;
      g.edit = { ids, kind, delta: [0, 0, 0], snap: snap.value as MouseEdit['snap'] };
    } else return;
    if (!g.ownsPointer) captureGesture(e, g);
  }
  function captureGesture(e: PointerEvent, g: Gesture): void {
    e.stopImmediatePropagation();
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    g.ownsPointer = true;
    g.resumeNavigation = engine.getNavigationControls?.()?.enabled === true;
    if (g.resumeNavigation) engine.setControlsEnabled(false);
  }
  function releaseGesture(g: Gesture): void {
    if (g.resumeNavigation) engine.setControlsEnabled(true);
    if (g.ownsPointer && canvas.hasPointerCapture(g.id)) canvas.releasePointerCapture(g.id);
  }
  handle.addEventListener('pointerdown', begin, capture);
  canvas.addEventListener('pointerdown', begin, capture);
  // Desktop measurement annotations share the same scalar edit as the ruler handle.
  parent.addEventListener(
    'pointerdown',
    (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-edit-measure]') &&
        host.enabled() &&
        !host.readOnly?.()
      ) {
        begin(event, true);
        event.preventDefault();
        event.stopPropagation();
      }
    },
    capture,
  );
  const sphere = (g: Gesture, p: Point): number => {
    const a = hitPlane(g, g.start),
      b = hitPlane(g, p);
    return a && b ? a.distanceTo(b) : 0;
  };
  function adjust(g: Gesture, p: Point, finish: boolean): void {
    const edit = g.edit;
    if (!edit) return;
    const dx = p.x - g.start.x;
    if (edit.kind === 'move') {
      const a = hitPlane(g, g.start),
        b = hitPlane(g, p);
      if (!a || !b) {
        show(tr('Rotate to face the plane', '请旋转视图使平面朝向相机'), p);
        host.cancel();
        return;
      }
      edit.delta = b.sub(a).divideScalar(engine.getScale()).toArray();
    } else edit.delta = [dx * (edit.kind === 'distance' ? 0.01 : 0.5), 0, 0];
    if (!finish)
      show(
        edit.kind === 'move'
          ? edit.delta.map((v) => v.toFixed(2)).join(' ') + ' Å'
          : 'Δ ' + edit.delta[0].toFixed(2) + (edit.kind === 'distance' ? ' Å' : '°'),
        p,
      );
    host.edit({ ...edit }, finish);
    hits.invalidate();
  }
  function move(e: PointerEvent): void {
    const p = point(e),
      g = gesture;
    clear();
    if (!g) {
      if (!e.buttons && e.pointerType !== 'touch') frame = requestAnimationFrame(() => hover(p));
      return;
    }
    if (e.pointerId !== g.id) return;
    if (dist(g.start, p) > 4) g.drag = true;
    if (!g.ownsPointer) return;
    e.stopImmediatePropagation();
    if (!g.edit && !g.shape) return;
    if (!g.drag) return;
    if (g.edit) {
      frame = requestAnimationFrame(() => {
        if (g === gesture && host.enabled()) adjust(g, p, false);
      });
      return;
    }
    const { x, y } = g.start;
    if (dist(g.path[g.path.length - 1], p) > 2) g.path.push(p);
    const r = dist(g.start, p);
    path.setAttribute('stroke', '#58dfd2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-width', g.shape === 'brush' ? String(Number(brush.value) * 2) : '1.5');
    path.setAttribute('opacity', g.shape === 'brush' ? '.3' : '1');
    path.setAttribute('fill', g.shape === 'brush' ? 'none' : '#58dfd226');
    path.setAttribute(
      'd',
      g.shape === 'box'
        ? 'M' + x + ' ' + y + ' H' + p.x + ' V' + p.y + ' H' + x + 'Z'
        : g.shape === 'sphere'
          ? 'M' +
            (x - r) +
            ' ' +
            y +
            'a' +
            r +
            ' ' +
            r +
            ' 0 1 0 ' +
            2 * r +
            ' 0a' +
            r +
            ' ' +
            r +
            ' 0 1 0 ' +
            -2 * r +
            ' 0'
          : 'M' + g.path.map((v) => v.x + ' ' + v.y).join('L') + (g.shape === 'lasso' ? 'Z' : ''),
    );
    if (g.shape === 'sphere') show((sphere(g, p) / engine.getScale()).toFixed(2) + ' Å', p);
  }
  canvas.addEventListener('pointermove', move, capture);
  function selectRegion(g: Gesture, p: Point): void {
    const selected = new Set(g.mode === 'replace' ? [] : host.selection());
    const radius = sphere(g, p);
    g.path.push(p);
    const center = hitPlane(g, g.start);
    const a = g.start;
    hits.refresh();
    const contains = (site: Point, position: THREE.Vector3): boolean =>
      g.shape === 'sphere'
        ? !!center && position.distanceTo(center) <= radius
        : g.shape === 'lasso'
          ? insideLasso(site, g.path)
          : g.shape === 'brush'
            ? g.path.some((v, i) => i > 0 && segmentDistance(site, g.path[i - 1], v) <= Number(brush.value))
            : (site.x - a.x) * (site.x - p.x) <= 0 && (site.y - a.y) * (site.y - p.y) <= 0;
    const mode = host.regionMode?.() ?? 'atoms';
    if (mode !== 'bonds')
      for (const site of hits.sites) {
        if (
          !contains(site, site.target.position) ||
          (visible.value === 'visible' && hits.atom(site) !== site)
        )
          continue;
        if (g.mode === 'subtract') selected.delete(site.target.id);
        else selected.add(site.target.id);
      }
    if (mode !== 'bonds') host.select([...selected]);
    if (mode !== 'atoms' && host.regionBonds) {
      const keys = new Set<string>();
      const position = new THREE.Vector3();
      const projected = new THREE.Vector3();
      for (const bond of g.source?.renderBonds ?? []) {
        position
          .fromArray(bond.start)
          .lerp(projected.fromArray(bond.end), 0.5)
          .multiplyScalar(engine.getScale());
        projected.copy(position).project(engine.getCamera());
        if (Math.abs(projected.z) > 1) continue;
        const site = {
          x: ((1 + projected.x) * canvas.clientWidth) / 2,
          y: ((1 - projected.y) * canvas.clientHeight) / 2,
        };
        if (!bond.displayOnly && contains(site, position)) keys.add(bond.key);
      }
      host.regionBonds([...keys], g.mode);
    }
  }
  function cancel(): void {
    const g = gesture;
    gesture = undefined;
    if (g) releaseGesture(g);
    if (g?.edit) host.cancel();
    clear();
    path.removeAttribute('d');
    hits.invalidate();
  }
  canvas.addEventListener(
    'pointerup',
    (e) => {
      const g = gesture;
      if (!g || g.id !== e.pointerId) return;
      if (!host.enabled() || g.source !== engine.getMouseData?.()) {
        cancel();
        return;
      }
      gesture = undefined;
      clear();
      path.removeAttribute('d');
      const p = point(e);
      if (g.ownsPointer) {
        e.stopImmediatePropagation();
        releaseGesture(g);
        if (!g.edit && !g.shape) return;
      }
      if (g.drag || dist(g.start, p) > 4) {
        if (g.shape) selectRegion(g, p);
        if (g.edit) adjust(g, p, true);
        return;
      }
      if (g.edit) {
        host.cancel();
        return;
      }
      if (e.pointerType === 'touch' && e.button !== 0) return;
      hits.refresh();
      const site = hits.atom(p),
        edge = site ? undefined : hits.bond(p);
      const id = site?.target.id;
      const ids = host.selection();
      const add = g.mode === 'add';
      if (g.mode === 'subtract') {
        const remove = edge ? [edge.bond.atomId1, edge.bond.atomId2] : [id];
        if (host.regionMode?.() !== 'bonds') host.select(ids.filter((item) => !remove.includes(item)));
        if (edge && !edge.bond.displayOnly) host.regionBonds?.([edge.bond.key], 'subtract');
        return;
      }
      if (g.button === 2) {
        if (id && !ids.includes(id)) host.select([id]);
        else if (edge) host.select([...new Set([edge.bond.atomId1, edge.bond.atomId2])]);
        host.context?.(e.clientX, e.clientY);
      } else if (edge) {
        const pair = [edge.bond.atomId1, edge.bond.atomId2];
        if (host.regionMode?.() !== 'bonds') host.select([...new Set(add ? [...ids, ...pair] : pair)]);
        if (edge.bond.displayOnly) return;
        if (add && host.regionBonds) host.regionBonds([edge.bond.key], 'add');
        else host.pickBond?.(edge.bond.key, add);
      } else if (add) {
        if (id && !ids.includes(id)) host.select([...ids, id]);
      } else if (host.pick) host.pick(id ?? null, false);
      else host.select(id ? [id] : []);
    },
    capture,
  );
  canvas.addEventListener('pointercancel', cancel, { signal });
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      if (gesture?.ownsPointer) cancel();
    },
    { signal },
  );
  canvas.addEventListener('pointerleave', clear, { signal });

  window.addEventListener('blur', cancel, { signal });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && (gesture?.ownsPointer || !menu.hidden)) {
        e.stopImmediatePropagation();
        menu.hidden = true;
        cancel();
      }
    },
    capture,
  );
  return () => {
    controller.abort();
    resize.disconnect();
    cancel();
    unsubscribe?.();
    navigation.dispose();
    layer.remove();
  };
}
