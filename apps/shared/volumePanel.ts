import type {
  VolumeRequest,
  VolumeResponse,
  WireTriple,
  WireVolumeOptions,
} from 'acoord-core/shared/protocol.js';
import { isosurface } from '../../packages/acoord-python/src/acoord/vesta.json';
import { createVolumeScene } from './volumeScene.js';

type Ready = Extract<VolumeResponse, { command: 'gridReady' }>;
type View = Extract<VolumeResponse, { command: 'gridView' }>;
export interface VolumePort {
  bound?: boolean;
  pick?(second: boolean): void;
  send(request: VolumeRequest): void;
  listen(receive: (response: VolumeResponse) => void): void;
  save(name: string, content: string): void;
  close(): void;
}

const template = `
<style>
:host{display:block;height:100%;font:13px/1.4 system-ui,sans-serif;color:#e9f0fb;background:#101722;color-scheme:dark}
*{box-sizing:border-box}main{display:grid;height:100%;grid-template-columns:minmax(200px,254px) minmax(0,1fr);grid-template-rows:auto 1fr auto}
header,footer{display:flex;align-items:center;gap:10px;padding:10px 15px;grid-column:1/-1;background:#182130}
header strong{margin-right:auto}footer{font-size:12px;overflow-wrap:anywhere}footer.bad{color:#ffad99}
aside{overflow:auto;padding:16px;min-height:0}section{position:relative;min-width:0;min-height:0;background:white;overflow:hidden}
#scene{position:absolute;inset:0}canvas{display:block}#plot{width:100%;height:100%;object-fit:contain}
:host([hidden]),[hidden]{display:none!important}label,.row{display:flex;gap:7px;align-items:center;margin:7px 0}
label>*:last-child,.row>*{flex:1;min-width:0}input,select,button{font:inherit;background:#222f42;color:inherit;border:1px solid #35455e;border-radius:6px;padding:6px;max-width:100%}
input[type=checkbox],input[type=color]{flex:0 0 auto;padding:0}input[type=checkbox],input[type=range]{accent-color:#56dcca}
button{cursor:pointer}button:disabled{opacity:.5;cursor:default}button:enabled:hover{border-color:#56dcca}button.primary{background:#62dfcd;color:#102331;font-weight:600}
h4{margin:17px 0 6px;color:#94adc9;font-size:11px;letter-spacing:1px;text-transform:uppercase}
small{display:block;color:#a6b6ce;overflow-wrap:anywhere}#empty{position:absolute;inset:0;display:grid;place-content:center;text-align:center;color:#344763;pointer-events:none}
#empty b{font-size:22px;margin-bottom:8px}#empty small{color:#536780}
</style>
<main>
<header><button id="settings" aria-expanded="true">Controls</button><span id="orient"><button id="along-a">a</button><button id="along-b">b</button><button id="along-c">c</button></span><button id="fit">Fit</button><button id="png">PNG</button><button id="close">Close</button></header>
<aside>
<button class="primary" id="open">Open grid A</button> <button id="second">Grid B…</button>
<input type="file" multiple hidden id="file"><input type="file" multiple hidden id="other">
<small id="info" style="margin-top:8px">No grid loaded</small>
<label>Channel<select id="channel"></select></label>
<div class="row"><button id="apply">Apply</button><button id="revert">Revert</button></div><small id="peak"></small>
<small id="infoB"></small>
<label hidden id="b">B<select id="secondary"></select></label>
<label>Field<select id="operation"><option value="source">A</option><option value="add">A + B</option><option value="subtract">A − B</option><option value="map">Map B onto A</option><option value="resize">Resize A</option><option value="resample">A on B grid</option></select></label>
<label id="newShape" hidden>Samples<input id="shape" value="64 64 64"></label>
<h4>Display</h4>
<label>View<select id="view"><option value="surface">Isosurfaces</option><option value="volume">Volume</option><option value="slice">Miller slice</option><option value="average">Planar average</option></select></label>
<label>Units<select id="unit"><option value="native">Channel units</option><option value="bohr">e / Bohr³</option></select></label>
<div id="levels">
<label>Levels<input id="level" value="0.01"></label>
<input id="slider" aria-label="First level" style="width:100%;padding:0" type="range" min="1" max="1000" value="100">
<small>Comma-separated · volume uses first</small>
<div class="row"><label><input type="checkbox" checked id="positive"> + <input type="color" id="plus" value="${isosurface.positive}"></label>
<label><input type="checkbox" checked id="negative"> − <input type="color" id="minus" value="${isosurface.negative}"></label></div>
</div>
<div id="surface">
<label>Opacity<input type="range" id="opacity" min="0" max="1" step=".01" value="${isosurface.opacity}"><output id="alpha"></output></label>
<label><input type="checkbox" checked id="back"> Render from back</label>
<div class="row"><label><input type="checkbox" checked id="atoms">Atoms</label><label><input type="checkbox" checked id="bonds">Bonds</label><label><input type="checkbox" checked id="cell">Cell</label></div>
<label>Repeat<input id="repeat" value="1 1 1"></label>
</div>
<div id="slice" hidden><label>h k l<input id="hkl" value="0 0 1"></label><label>Offset<input id="offset" type="number" step=".05" value=".5"></label><small>h·x + k·y + l·z in fractional coordinates</small></div>
<div id="average" hidden><label>Axis<select id="axis"><option>a</option><option>b</option><option selected>c</option></select></label><label>Window<input type="number" min="1" id="window" value="3"></label><button id="csv">Save CSV</button></div>
<h4>Export scalar field</h4>
<div class="row"><select id="format"><option>cube</option><option>xsf</option><option>dx</option><option value="xyz">XYZ · atoms</option></select><button id="export">Save</button></div>
<small>Exports the selected field in channel units. Mapping affects display only.</small>
</aside>
<section><div id="scene"></div><canvas id="plot" hidden></canvas><div id="empty"><b>Open a scalar field</b><small>VASP · Cube · XSF · DX · MRC / CCP4<br>QE · SIESTA · CASTEP · GPAW</small></div></section>
<footer role="status">Open a grid to begin</footer></main>`;

function plot(canvas: HTMLCanvasElement, v: View): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');
  if (v.slice) {
    const { size, pixels, range } = v.slice;
    const source = document.createElement('canvas');
    source.width = source.height = size;
    source.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels), size, size), 0, 0);
    canvas.width = Math.max(1, Math.round(size * Math.min(1, v.slice.aspect)));
    canvas.height = Math.max(1, Math.round(size * Math.min(1, 1 / v.slice.aspect)));
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return 'Blue − / white 0 / red +   ·   ±' + range.toPrecision(5) + '   ·   black contours';
  }
  const rows = v.average ?? [];
  canvas.width = 1000;
  canvas.height = 600;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 1000, 600);
  let min = Infinity,
    max = -Infinity;
  for (const [, p, m] of rows) {
    min = Math.min(min, p, m);
    max = Math.max(max, p, m);
  }
  ctx.font = '18px sans-serif';
  ctx.fillStyle = '#344763';
  ctx.fillText(max.toPrecision(5), 10, 60);
  ctx.fillText(min.toPrecision(5), 10, 540);
  ctx.fillText('0', 130, 570);
  ctx.fillText('Distance (Å)', 480, 570);
  ctx.fillText(rows[rows.length - 1][0].toPrecision(4), 925, 570);
  for (const i of [1, 2]) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = ctx.fillStyle = i === 1 ? '#3067d5' : '#d34b2f';
    ctx.fillText(i === 1 ? 'Planar' : 'Macroscopic', i === 1 ? 370 : 510, 30);
    ctx.beginPath();
    for (const row of rows)
      ctx.lineTo(
        130 + (810 * row[0]) / (rows[rows.length - 1][0] || 1),
        540 - (480 * (row[i] - min)) / (max - min || 1),
      );
    ctx.stroke();
  }
  return 'Planar and macroscopic averages · ' + rows.length + ' samples';
}

/** Mount the same volume controls in a desktop dialog or a VS Code panel. */
export function mountVolume(root: HTMLElement, port: VolumePort): () => void {
  const shadow = root.attachShadow({ mode: 'open' });
  shadow.innerHTML = template;
  const chinese = (document.documentElement.lang || navigator.language).startsWith('zh');
  const labels: Record<string, string> = {
    Bonds: '化学键',
    Apply: '应用',
    Revert: '还原',
    Controls: '控制',
    Fit: '适配',
    Close: '关闭',
    'Open grid A': '打开格点 A',
    'Grid B…': '格点 B…',
    'No grid loaded': '未载入格点',
    Channel: '通道',
    Field: '运算',
    'Resize A': '重采样 A',
    'A on B grid': '将 A 插值到 B',
    'Map B onto A': '将 B 映射到 A',
    Samples: '格点数',
    Display: '显示',
    View: '视图',
    Isosurfaces: '等值面',
    Volume: '体渲染',
    'Miller slice': '晶面切片',
    'Planar average': '平面平均',
    Units: '单位',
    'Channel units': '通道原单位',
    Levels: '等值',
    'Comma-separated · volume uses first': '多组等值用逗号隔开，体渲染取首项',
    Opacity: '不透明度',
    'Render from back': '从背面渲染',
    Atoms: '原子',
    Cell: '晶胞',
    Repeat: '重复',
    Offset: '偏移',
    Axis: '方向',
    Window: '窗口点数',
    'Save CSV': '导出 CSV',
    'Export scalar field': '导出标量场',
    Save: '保存',
    'Open a scalar field': '打开三维标量场',
    'Open a grid to begin': '请选择格点文件',
    'h·x + k·y + l·z in fractional coordinates': '分数坐标下的 h·x + k·y + l·z',
    'Exports the selected field in channel units. Mapping affects display only.':
      '按通道原单位导出当前标量场。映射仅用于显示。',
  };
  if (chinese) {
    const nodes = document.createTreeWalker(shadow, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const key = node.textContent?.trim() ?? '';
      if (Object.hasOwn(labels, key)) node.textContent = labels[key];
    }
  }
  const get = <T extends HTMLElement = HTMLInputElement>(id: string): T => {
    const node = shadow.getElementById(id);
    if (!node) throw new Error('Missing volume control ' + id);
    return node as T;
  };
  const footer = shadow.querySelector('footer');
  footer?.setAttribute('role', 'status');
  function allowExport(current: boolean): void {
    get('apply').disabled = get('png').disabled = get('csv').disabled = !current;
    get('orient').hidden = get('scene').hidden;
    get('export').disabled = !current;
    get('fit').disabled = !current || get('scene').hidden;
  }
  allowExport(false);
  const status = (message: string, bad = false): void => {
    if (footer) {
      footer.textContent = message;
      footer.classList.toggle('bad', bad);
    }
  };
  const viewer = createVolumeScene(get('scene'));
  const canvas = get<HTMLCanvasElement>('plot');
  let ready: Ready | undefined,
    view: View | undefined,
    reset = true,
    timer = 0,
    busy = false,
    queued = false;
  const triple = (id: string): WireTriple => get(id).value.trim().split(/[ ,]+/).map(Number) as WireTriple;
  const options = (): WireVolumeOptions => ({
    channel: +get('channel').value,
    secondary: +get('secondary').value,
    levels: get('level')
      .value.trim()
      .split(/[,，\s]+/)
      .map(Number),
    positive: get('positive').checked,
    negative: get('negative').checked,
    operation: get('operation').value as WireVolumeOptions['operation'],
    bohr: get('unit').value === 'bohr',
    repeats: triple('repeat'),
    shape: triple('shape'),
    view: get('view').value as WireVolumeOptions['view'],
    hkl: triple('hkl'),
    axis: get<HTMLSelectElement>('axis').selectedIndex as 0 | 1 | 2,
    offset: +get('offset').value,
    window: +get('window').value,
  });
  function update(): void {
    timer = 0;
    if (!ready) return;
    if (busy) {
      queued = true;
      return;
    }
    allowExport(false);
    busy = true;
    status(chinese ? '计算中…' : 'Computing…');
    port.send({ command: 'drawGrid', options: options() });
  }
  function paint(): void {
    get('alpha').textContent = get('opacity').value;
    if (!view) return;
    get('empty').hidden = true;
    canvas.hidden = !(view.slice || view.average);
    get('scene').hidden = !canvas.hidden;
    if (!canvas.hidden) {
      status(plot(canvas, view));
      return;
    }
    viewer.show(
      view,
      {
        positive: get('plus').value,
        negative: get('minus').value,
        opacity: +get('opacity').value,
        back: get('back').checked,
        bonds: get('bonds').checked,
        atoms: get('atoms').checked,
        cell: get('cell').checked,
      },
      reset,
    );
    reset = false;
    status(
      (view.volume
        ? chinese
          ? '体渲染'
          : 'Volume'
        : view.meshes.length + (chinese ? ' 组等值面' : ' surfaces')) +
        ' · ' +
        view.atoms.length +
        (chinese ? ' 个原子' : ' atoms') +
        (view.mappingRange === undefined ? '' : ' · B ±' + view.mappingRange.toPrecision(4)),
    );
  }
  function peakValue(): number {
    return (
      (ready?.channels[+get('channel').value]?.peak ?? 0) *
      (get('unit').value === 'bohr' ? 0.529177210903 ** 3 : 1)
    );
  }
  function updateRange(): void {
    const peak = peakValue();
    get('slider').value = String((1000 * options().levels[0]) / (peak || 1));
    const label = ready?.channels[+get('channel').value]?.label;
    get('peak').textContent = label
      ? label + ' · |A|max ' + peak.toPrecision(4) + (get('unit').value === 'bohr' ? ' e/Bohr³' : '')
      : '';
  }
  function defaults(): void {
    const channel = ready?.channels[+get('channel').value];
    if (!channel) return;
    get('unit').disabled = !channel.density;
    get('unit').value = 'native';
    get('channel').title = channel.label;
    get('level').value = String(Number((channel.suggested ?? (channel.peak || 1) * 0.1).toPrecision(5)));
    updateRange();
  }
  const sidebar = shadow.querySelector('aside');
  get('settings').onclick = () => {
    if (!sidebar) return;
    sidebar.hidden = !sidebar.hidden;
    get('settings').setAttribute('aria-expanded', String(!sidebar.hidden));
    get('scene')
      .closest('main')
      ?.style.setProperty(
        'grid-template-columns',
        sidebar.hidden ? 'minmax(0,1fr)' : 'minmax(200px,254px) minmax(0,1fr)',
      );
  };
  get('open').hidden = !!port.bound;
  if (port.bound) {
    get('empty').textContent = chinese
      ? '正在读取格点，关闭标签可取消'
      : 'Reading field… Close this tab to cancel';
    status(chinese ? '读取中…' : 'Reading…');
  }
  const snapshot = () =>
    Array.from(
      shadow.querySelectorAll<HTMLInputElement>('input:not([type=file]),select:not(#format)'),
      (node) => ({ node, value: node.value, checked: node.checked }),
    );
  let applied: ReturnType<typeof snapshot> = [];
  get('apply').onclick = () => {
    applied = snapshot();
  };
  get('revert').onclick = () => {
    if (!ready) return;
    for (const { node, value, checked } of applied) {
      node.value = value;
      node.checked = checked;
    }
    get('unit').disabled = !ready.channels[+get('channel').value].density;
    get('channel').title = ready.channels[+get('channel').value].label;
    updateRange();
    get('view').dispatchEvent(new Event('input', { bubbles: true }));
  };
  port.listen((response) => {
    if (response.command === 'gridReady') {
      const { second, channels, name, shape } = response;
      const select = get<HTMLSelectElement>(second ? 'secondary' : 'channel');
      select.replaceChildren(...channels.map((c, i) => new Option(c.label, String(i))));
      get(second ? 'infoB' : 'info').textContent = name + ' · ' + shape.join(' × ');
      if (second) {
        get('b').hidden = false;
        for (const saved of applied) if (saved.node.id === 'secondary') saved.value = '0';
        if (!ready) status(chinese ? '请载入格点 A' : 'Open grid A');
      } else {
        ready = response;
        view = undefined;
        get('scene').hidden = canvas.hidden = true;
        get('empty').hidden = false;
        window.clearTimeout(timer);
        get('window').value = String(Math.min(3, shape[get<HTMLSelectElement>('axis').selectedIndex]));
        reset = true;
        get('repeat').value = '1 1 1';
        get('operation').value = 'source';
        get('shape').value = shape.join(' ');
        get('newShape').hidden = true;
        defaults();
        applied = snapshot();
      }
      update();
      return;
    }
    if (response.command === 'gridFile') {
      port.save(response.name, response.text);
      return;
    }
    busy = false;
    if (queued) {
      queued = false;
      update();
      return;
    }
    // A more recent input is still being debounced. Keep the previous preview
    // and its export lock until that request has completed.
    if (timer && response.command === 'gridView') return;
    if (response.command === 'gridError') {
      allowExport(false);
      const note = chinese ? ' · 显示上次结果' : ' · Showing previous result';
      if (!view) get('empty').textContent = response.message;
      status(response.message + (view ? note : ''), true);
      return;
    }
    view = response;
    paint();
    allowExport(true);
  });
  for (const [button, input] of [
    ['open', 'file'],
    ['second', 'other'],
  ]) {
    get(button).onclick = () => (port.pick ? port.pick(input === 'other') : get(input).click());
    get(button).title = chinese ? '选择或拖入格点文件' : 'Choose or drop a grid here';
    get(button).ondragover = (event) => event.preventDefault();
    get(button).ondrop = (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) void read(Array.from(event.dataTransfer.files));
    };
    get(input).onchange = () => void read(Array.from(get(input).files ?? []));
    const read = async (files: File[]): Promise<void> => {
      get(input).value = '';
      const file = files.find((f) => /^vaspwave\.h5$/i.test(f.name)) ?? files[0];
      const sibling = files.find((f) => /^vaspout\.h5$/i.test(f.name));
      if (!file) return;
      try {
        if (files.length > 1 && (files.length !== 2 || !sibling || !/^vaspwave\.h5$/i.test(file.name)))
          throw new Error('Select one grid or the vaspwave.h5 + vaspout.h5 pair');
        if (sibling && sibling.size > 256 * 1024 * 1024) throw new Error('HDF5 file limit is 256 MiB');
        if (file.size > 512 * 1024 * 1024) throw new Error('Grid file limit is 512 MiB');
        allowExport(false);
        status('Reading ' + file.name);
        port.send({
          command: 'openGrid',
          second: input === 'other',
          name: file.name,
          data: await file.arrayBuffer(),
          sibling: files.length === 2 ? await sibling?.arrayBuffer() : undefined,
        });
      } catch (e) {
        status(String(e), true);
      }
    };
  }
  shadow.addEventListener('input', (event) => {
    const id = (event.target as HTMLElement).id;
    if (['file', 'other', 'format'].includes(id)) return;
    if (['opacity', 'back', 'plus', 'minus', 'cell', 'atoms', 'bonds'].includes(id)) {
      if (!get('png').disabled) paint();
      else get('alpha').textContent = get('opacity').value;
      return;
    }
    if (id === 'channel') defaults();
    if (id === 'axis' && ready) {
      const count = ready.shape[get<HTMLSelectElement>('axis').selectedIndex];
      if (+get('window').value > count) get('window').value = String(count);
    }
    get('newShape').hidden = get('operation').value !== 'resize';
    if (id === 'unit') {
      const f = get('unit').value === 'bohr' ? 0.529177210903 ** 3 : 1 / 0.529177210903 ** 3;
      get('level').value = options()
        .levels.map((v) => Number((v * f).toPrecision(9)))
        .join(',');
    }
    if (id === 'slider') {
      const [, ...rest] = options().levels;
      get('level').value = [
        Number(((+get('slider').value * peakValue()) / 1000).toPrecision(6)),
        ...rest,
      ].join(',');
    }
    if (id === 'unit' || id === 'level') updateRange();
    if (['repeat', 'operation', 'view'].includes(id)) reset = true;
    allowExport(false);
    for (const mode of ['surface', 'slice', 'average']) get(mode).hidden = mode !== get('view').value;
    get('levels').hidden = get('view').value === 'average';
    if (get('view').value === 'volume') get('surface').hidden = false;
    get('repeat').disabled = get('back').disabled = get('view').value === 'volume';
    window.clearTimeout(timer);
    timer = window.setTimeout(update, 140);
  });
  ['a', 'b', 'c'].forEach((name, i) => {
    get('along-' + name).onclick = () => {
      if (view) viewer.axis(view.lines, i);
    };
  });
  get('fit').onclick = viewer.fit;
  get('close').onclick = port.close;
  get('png').onclick = () => {
    if (view) port.save('volume.png', canvas.hidden ? viewer.png() : canvas.toDataURL());
  };
  get('csv').onclick = () => {
    if (view?.average)
      port.save(
        'average.csv',
        'distance_angstrom,planar,macroscopic\n' + view.average.map((row) => row.join(',')).join('\n'),
      );
  };
  get('export').onclick = () => {
    if (ready)
      port.send({
        command: 'exportGrid',
        options: options(),
        format: get('format').value as 'cube' | 'xsf' | 'dx' | 'xyz',
      });
  };
  paint();
  return () => {
    window.clearTimeout(timer);
    viewer.dispose();
    shadow.replaceChildren();
  };
}
