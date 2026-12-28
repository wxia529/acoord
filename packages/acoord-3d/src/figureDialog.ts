import { resolvePixels } from './figureSampling.js';
import * as THREE from 'three';
import { renderFigure, type FigureOptions, type FigureData } from './figure.js';

interface FigureHost {
  apply?(options: FigureOptions): void;
  resolve(options: FigureOptions): Promise<FigureData>;
  savePng(url: string): Promise<unknown> | void;
  saveStyle(options: FigureOptions): Promise<unknown> | void;
}

/** Open an isolated VESTA figure for the current crystal without changing editor settings. */
export function openFigure(host: FigureHost): void {
  const zh = document.documentElement.lang.startsWith('zh');
  const tr = (en: string, cn: string): string => (zh ? cn : en);
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'VESTA');
  dialog.style.cssText =
    'width:min(94vw,950px);max-height:92vh;margin:auto;padding:0;background:#151d29;color:#e7edf7;border:1px solid #52627a;border-radius:12px;font:14px system-ui;box-shadow:0 18px 60px #0006;overflow:auto';
  const root = add(dialog, 'div').attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    *{box-sizing:border-box} section{display:grid;grid-template-columns:minmax(0,1fr) 240px}
    header,footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px}
    header{border-bottom:1px solid #394454;font-weight:600} footer{border-top:1px solid #394454;flex-wrap:wrap}
    canvas{width:100%;align-self:center;display:block;aspect-ratio:1} aside{display:grid;align-content:start;gap:15px;padding:18px}
    label{display:grid;gap:5px;color:#bccadf} div{display:flex;gap:5px} div label{min-width:0;flex:1}
    select,input,button{font:inherit;color:inherit;background:#202c3e;border:1px solid #475872;border-radius:6px;padding:7px;min-width:0}
    input[type=checkbox]{accent-color:#5bdac8} button{cursor:pointer} button:hover{border-color:#5bdac8}
    button:disabled{opacity:.5} footer button{background:#65dac8;color:#102430;font-weight:600}
    output{font-size:13px;overflow-wrap:anywhere;flex:1} small{line-height:1.6;color:#a4b8cb}
    @media(max-width:640px){section{grid-template-columns:1fr}aside{gap:8px}}
  `;
  root.append(style);
  function add<K extends keyof HTMLElementTagNameMap>(
    parent: Node,
    tag: K,
    text = '',
  ): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  const header = add(root, 'header', tr('VESTA · Crystal figure', 'VESTA · 晶体绘图'));
  add(header, 'button', tr('Close', '关闭')).onclick = () => dialog.close();
  const section = add(root, 'section');
  const canvas = add(section, 'canvas');
  const aside = add(section, 'aside');
  function choice(label: string, choices: Record<string, string>): HTMLSelectElement {
    const select = add(add(aside, 'label', label), 'select');
    for (const [value, name] of Object.entries(choices)) select.add(new Option(name, value));
    return select;
  }
  const model = choice(tr('Model', '模型'), {
    'ball-stick': tr('Ball and stick', '球棍模型'),
    spacefill: tr('Space filling', '空间填充'),
  });
  const boundary = choice(tr('Boundary', '周期边界'), {
    complete: tr('Complete', '完整配位'),
    closed: tr('Closed', '闭合晶胞'),
    cell: tr('Cell', '仅晶胞'),
  });
  const view = choice(tr('View', '视角'), { top: 'a × b', side: 'a × c', end: 'b × c' });
  const row = add(aside, 'div');
  const angles = ['X', 'Y', 'Z'].map((axis) => {
    const input = add(add(row, 'label', axis + ' (°)'), 'input');
    input.type = 'number';
    input.min = '-360';
    input.max = '360';
    input.step = 'any';
    input.value = '0';
    return input;
  });
  const cell = add(add(aside, 'div'), 'label');
  cell.style.display = 'flex';
  const visible = add(cell, 'input');
  visible.type = 'checkbox';
  visible.checked = true;
  cell.append(tr('Unit cell', '晶胞'));
  const controls = add(aside, 'div');
  const upload = add(controls, 'button', tr('Load style', '导入风格'));
  const save = add(controls, 'button', tr('Save style', '保存风格'));
  const file = add(aside, 'input');
  file.type = 'file';
  file.accept = '.json';
  file.hidden = true;
  const details = add(aside, 'small');
  const footer = add(root, 'footer');
  const status = add(footer, 'output');
  const apply = add(footer, 'button', tr('Use in viewport', '应用到视口'));
  apply.hidden = !host.apply;
  apply.onclick = () => {
    if (current && host.apply) {
      host.apply(current);
      dialog.close();
    }
  };
  const png = add(footer, 'button', tr('Export PNG · 1440 px', '导出 PNG · 1440 px'));
  let renderer: THREE.WebGLRenderer | undefined;
  let current: FigureOptions | undefined;
  let data: FigureData | undefined;
  let revision = 0;
  const error = (e: unknown): void => {
    status.textContent = e instanceof Error ? e.message : String(e);
  };
  function draw(snapshot: FigureData, options: FigureOptions, size: number): void {
    renderer ??= new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
    renderFigure(renderer, snapshot, options, size);
    if (renderer.getContext().drawingBufferWidth !== size) throw new Error('GPU cannot render this size.');
  }
  async function update(imported?: FigureOptions): Promise<void> {
    const id = ++revision;
    apply.disabled = png.disabled = save.disabled = true;
    status.textContent = tr('Preparing figure…', '正在生成图像…');
    try {
      const next = imported ?? {
        format: 'acoord.style/1',
        preset: 'vesta',
        style: model.value as FigureOptions['style'],
        view: view.value as FigureOptions['view'],
        boundary: boundary.value as FigureOptions['boundary'],
        cell: visible.checked,
        rotate: angles.map((a) => a.valueAsNumber) as FigureOptions['rotate'],
        elements: current?.elements,
      };
      const result = await host.resolve(next);
      if (id !== revision || !dialog.open) return;
      draw(result, next, 960);
      current = next;
      data = result;
      model.value = next.style;
      boundary.value = next.boundary;
      view.value = next.view;
      visible.checked = next.cell;
      angles.forEach((a, k) => {
        a.value = String(next.rotate[k]);
      });
      const overrides = Object.keys(next.elements ?? {});
      details.textContent = overrides.length
        ? tr('Element overrides · ', '元素覆盖 · ') + overrides.join(', ')
        : tr('Preview only. The editable structure stays unchanged.', '仅用于绘图，不修改原结构。');
      status.textContent =
        result.counts[0] +
        tr(' atoms · ', ' 个原子 · ') +
        result.counts[2] +
        tr(' sites · ', ' 个显示位置 · ') +
        result.bonds.length +
        tr(' bonds', ' 条键');
      apply.disabled = png.disabled = save.disabled = false;
    } catch (e) {
      if (id === revision) error(e);
    }
  }
  for (const el of [model, boundary, view, visible, ...angles]) el.onchange = () => void update();
  upload.onclick = () => file.click();
  file.onchange = async () => {
    try {
      const selected = file.files?.[0];
      if (!selected) return;
      if (selected.size > 65536) throw new Error('Style exceeds 64 KiB.');
      const next: unknown = JSON.parse(await selected.text());
      if (!next || typeof next !== 'object') throw new Error('Invalid VESTA style.');
      await update(next as FigureOptions);
    } catch (e) {
      error(e);
    } finally {
      file.value = '';
    }
  };
  save.onclick = async () => {
    try {
      if (current) await host.saveStyle(current);
    } catch (e) {
      error(e);
    }
  };
  png.onclick = async () => {
    if (!current || !data) return;
    const previous = status.textContent;
    png.disabled = true;
    try {
      if (!renderer) throw new Error('Renderer unavailable.');
      const gl = renderer.getContext();
      const limit = Math.min(
        gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
        ...gl.getParameter(gl.MAX_VIEWPORT_DIMS),
      );
      const samples = Math.min(3, Math.floor(limit / 1440));
      if (!samples) throw new Error('GPU cannot export at this resolution.');
      draw(data, current, 1440 * samples);
      const output = resolvePixels(gl, 1440);
      await host.savePng(output.toDataURL());
      status.textContent = previous;
    } catch (e) {
      error(e);
    } finally {
      if (dialog.open && current && data) {
        try {
          draw(data, current, 960);
        } catch (e) {
          error(e);
        }
        png.disabled = false;
      }
    }
  };
  dialog.onclose = () => {
    revision++;
    renderer?.dispose();
    renderer?.forceContextLoss();
    dialog.remove();
  };
  dialog.onkeydown = (e) => e.stopPropagation();
  document.body.append(dialog);
  dialog.showModal();
  void update();
}
