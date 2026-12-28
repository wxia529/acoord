import { openFigure } from 'acoord-3d';
import { vestaFigure } from 'acoord-core/vesta.js';
import { saveFile, savePng } from './files.js';
import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { Structure } from 'acoord-core';
import type { Triple } from 'acoord-core/builders';
import { defaultDisplay, appearance, pairKey, decodeDisplayPreset, modes } from 'acoord-core/display.js';
import type { Appearance, DisplaySettings, Representation } from 'acoord-core/display.js';
import { addTranslations, useLanguage } from './i18n.js';
import { displayErrors, displayWarning } from './displayRenderer.js';
import './display.css';

export { defaultDisplay };
export type { DisplaySettings };
export { applyDisplay, displayColor, styleDisplay } from './displayRenderer.js';

addTranslations({
  'Return to Classic': '切回经典风格',
  selected: '选中原子',
  'Choose a coordination cutoff up to 8 Å.': '请选择不超过 8 Å 的配位截断距离。',
  'Reduce the number of custom bond pairs.': '请减少自定义成键元素对的数量。',
  'Display style': '显示样式', 'Ball and stick': '球棍模型', 'Space filling': '空间填充',
  Sticks: '棍棒模型', Wireframe: '线框模型', Balls: '球模型', Representation: '显示模式',
  'Atom scale': '原子缩放', 'Bond width': '键宽', 'Appearance preset': '显示预设',
  Standard: '标准', Illustration: '插图', Publication: '出版', 'Fast preview': '快速预览',
  'Save preset': '保存预设', 'Saved preset': '已存预设', 'Reset display': '重置显示',
  'Element or selection': '元素或选区', 'Selected sites': '选中位点', 'Global style': '全局样式',
  'Atom color': '原子颜色', 'Radius (Å)': '半径 (Å)', Opacity: '不透明度', Hide: '隐藏',
  'Reset overrides': '重置覆盖设置', 'Show hidden atoms': '显示隐藏的原子',
  'Element pair bonds': '元素对成键', 'First species': '第一种元素', 'Second species': '第二种元素',
  'Cutoff (Å)': '截断距离 (Å)', 'Set cutoff': '设置截断距离', 'Use zero to suppress this pair.': '设为零可隐藏该元素对之间的键。',
  'Lighting and quality': '光照与质量', Quality: '质量', Draft: '草图', Normal: '标准', High: '高',
  Ambient: '环境光', 'Key light': '主光', 'Fill light': '补光', 'Rim light': '轮廓光', Shininess: '高光指数',
  'Periodic images': '周期镜像', 'Images on each side': '两侧各显示的晶胞数',
  'Coordination polyhedra': '配位多面体', 'Show polyhedra': '显示多面体', Center: '中心元素', Ligand: '配位元素',
  'Face color': '面颜色', 'Face opacity': '面不透明度', 'Crystal guides': '晶体标记',
  'Miller plane (hkl)': '晶面 (hkl)', 'Direction [uvw]': '晶向 [uvw]', 'Plane offset': '晶面分数偏移',
  'Plane color': '晶面颜色', 'Arrow color': '箭头颜色',
  'Enter a positive neighbor cutoff.': '请输入正的近邻截断距离。',
  'Use a smaller cutoff or a smaller structure.': '请减小截断距离或结构大小。',
  'Use a smaller neighbor cutoff.': '请减小近邻截断距离。',
  'Choose fewer coordination centers.': '请选择更少的配位中心。',
  'Reduce the periodic image range.': '请缩小周期镜像范围。',
  'Choose a nonzero crystal direction.': '请输入非零晶向。',
  'Unable to store this preset.': '无法保存此预设。',
  'Selection overrides apply to the current atoms.': '选区设置仅应用于当前选中的原子。',
  'Presets exclude individual atom overrides.': '预设不包含单个原子的覆盖设置。',
  'Hide atoms': '隐藏原子', 'Show atoms': '显示原子',
});

const presets: Record<string, DisplaySettings> = {
  Standard: defaultDisplay,
  Illustration: { ...defaultDisplay, mode: 'Sticks', ambient: 0.85, key: 0.3, shininess: 4 },
  Publication: { ...defaultDisplay, quality: 'High', ambient: 0.42, key: 0.78, rim: 0.38, fill: 0.22, shininess: 85 },
  'Fast preview': { ...defaultDisplay, quality: 'Draft', mode: 'Wireframe' },
};
const presetKey = 'acoord.display.preset.v1';

interface Props {
  structure: Structure;
  selection: string[];
  settings: DisplaySettings;
  onChange(settings: DisplaySettings): void;
}

function readPreset(): DisplaySettings | undefined {
  try {
    return decodeDisplayPreset(localStorage.getItem(presetKey));
  } catch { return undefined; }
}

/** Display-only controls for the active document. All previews use the same immutable settings. */
export function Display({ structure, selection, settings, onChange }: Props): JSX.Element {
  const { t } = useLanguage();
  const [saved, setSaved] = useState(readPreset);
  const [scope, setScope] = useState('');
  const [error, setError] = useState(() => displayWarning(settings));
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [cutoff, setCutoff] = useState('2.5');
  const elements = useMemo(() => [...new Set(structure.atoms.map(atom => atom.element))].sort(), [structure]);
  const fallback = structure.atoms[0]?.element ?? '';
  const element = elements.includes(scope) ? scope : fallback;
  const selected = scope === 'selected' && selection.length > 0;
  const atom = selected ? structure.getAtom(selection[0]) : structure.atoms.find(site => site.element === element);
  const pair = pairKey(first || fallback, second || elements[1] || fallback);
  useEffect(() => {
    const message = (): void => setError(displayWarning(settings));
    message();
    displayErrors.addEventListener('message', message);
    return () => displayErrors.removeEventListener('message', message);
  }, [settings]);
  const update = (delta: Partial<DisplaySettings>): void => onChange({ ...settings, ...delta });
  const changeSites = (patch?: Appearance): void => {
    const next = { ...(selected ? settings.byId : settings.byElement) };
    for (const id of selected ? selection : [element]) {
      if (patch) { next[id] = { ...next[id], ...patch }; }
      else { delete next[id]; }
    }
    update(selected ? { byId: next } : { byElement: next });
  };
  const slider = (label: string, value: number, max: number, set: (value: number) => void, min = 0, step = 0.05): JSX.Element =>
    <label>{t(label)}<output>{Number(value.toFixed(3))}</output>
      <input aria-label={t(label)} type="range" min={min} max={max} step={step} value={value}
        onChange={event => set(event.target.valueAsNumber)} />
    </label>;
  const picker = (label: string, value: string, options: string[], set: (value: string) => void): JSX.Element =>
    <label>{t(label)}<select aria-label={t(label)} value={value} onChange={event => set(event.target.value)}>
      {options.map(key => <option key={key} value={key}>{t(key)}</option>)}
    </select></label>;
  const color = (label: string, value: string, set: (value: string) => void): JSX.Element =>
    <label className="color-line">{t(label)}<input type="color" value={value} onChange={event => set(event.target.value)} /></label>;
  const indices = (labels: string[], values: Triple, set: (values: Triple) => void, min: number, max: number): JSX.Element =>
    <div className="fields">{labels.map((label, index) => <label key={label}>{label}
      <input aria-label={label} type="number" min={min} max={max} value={values[index]} onChange={event => {
        const value = event.target.valueAsNumber;
        if (!Number.isInteger(value) || value < min || value > max) { return; }
        const next: Triple = [...values];
        next[index] = value;
        set(next);
      }} />
    </label>)}</div>;
  const site = atom ? appearance(atom, settings) : undefined;
  const { polyhedra, plane, direction } = settings;
  return <div className="display-controls">
    <button type="button" disabled={!structure.unitCell} onClick={() => openFigure({
      apply: vesta => update({vesta}),
      resolve: async options => vestaFigure(structure, options),
      savePng: url => savePng('vesta.png', url),
      saveStyle: options => saveFile('vesta.acoord-style.json', JSON.stringify(options, null, 2)),
    })}>{t('VESTA figure')}</button>
    <div className="display-actions">
      <button type="button" onClick={() => {
        const preset = { ...settings, byId: {} };
        try {
          const serialized = JSON.stringify(preset);
          if (!decodeDisplayPreset(serialized)) { throw new Error('Invalid preset'); }
          localStorage.setItem(presetKey, serialized);
          setSaved(preset);
          setError('');
        } catch { setError('Unable to store this preset.'); }
      }}>{t('Save preset')}</button>
      <button type="button" onClick={() => onChange(defaultDisplay)}>{t('Reset display')}</button>
    </div>
    {picker('Appearance preset', '', ['', ...Object.keys(presets), ...(saved ? ['Saved preset'] : [])], key => {
      if (key) { onChange(presets[key] ?? saved ?? defaultDisplay); }
    })}
    <small>{t('Presets exclude individual atom overrides.')}</small>
    {error && <p role="alert">{t(error)}</p>}
    {settings.vesta && structure.unitCell
      ? <button type="button" onClick={() => update({ vesta: undefined })}>{t('Return to Classic')}</button>
      : <>
    {picker('Representation', settings.mode, modes, mode => update({ mode: mode as Representation }))}
    {slider('Atom scale', settings.atomScale, 3, atomScale => update({ atomScale }), 0.1)}
    {slider('Bond width', settings.bondScale, 3, bondScale => update({ bondScale }), 0.1)}
    {site && <details open>
      <summary>{t('Element or selection')}</summary>
      {picker('Site selection', selected ? 'selected' : element, selection.length ? ['selected', ...elements] : elements, setScope)}
      {selected && <small>{t('Selection overrides apply to the current atoms.')}</small>}
      {picker('Representation', site.mode, modes, mode => changeSites({ mode: mode as Representation }))}
      {color('Atom color', site.color, value => changeSites({ color: value }))}
      {slider('Radius (Å)', site.radius, Math.max(4, site.radius), radius => changeSites({ radius }), 0.05, 0.01)}
      {slider('Opacity', site.opacity, 1, opacity => changeSites({ opacity }))}
      <div className="display-actions">
        <button type="button" onClick={() => changeSites({ hidden: !site.hidden })}>{t(site.hidden ? 'Show atoms' : 'Hide atoms')}</button>
        <button type="button" onClick={() => changeSites()}>{t('Reset overrides')}</button>
      </div>
      <button type="button" onClick={() => {
        const reveal = (items: Record<string, Appearance>): Record<string, Appearance> => Object.fromEntries(
          Object.entries(items).map(([key, { hidden, ...rest }]) => [key, rest]));
        update({ byElement: reveal(settings.byElement), byId: reveal(settings.byId) });
      }}>{t('Show hidden atoms')}</button>
    </details>}
    <details>
      <summary>{t('Element pair bonds')}</summary>
      <div className="fields">
        {picker('First species', first || fallback, elements, setFirst)}
        {picker('Second species', second || elements[1] || fallback, elements, setSecond)}
      </div>
      <label>{t('Cutoff (Å)')}<input type="number" min="0" max="50" step="0.05" value={cutoff} onChange={e => setCutoff(e.target.value)} /></label>
      <small>{t('Use zero to suppress this pair.')}</small>
      <button type="button" disabled={!cutoff || !(Number(cutoff) >= 0 && Number(cutoff) <= 50)}
        onClick={() => update({ cutoffs: { ...settings.cutoffs, [pair]: Number(cutoff) } })}>{t('Set cutoff')}</button>
      {Object.entries(settings.cutoffs).map(([key, value]) => <button type="button" key={key} onClick={() => {
        const next = { ...settings.cutoffs };
        delete next[key];
        update({ cutoffs: next });
      }}>{key} · {value} Å ×</button>)}
    </details>
    <details>
      <summary>{t('Lighting and quality')}</summary>
      {picker('Quality', settings.quality, ['Draft', 'Normal', 'High'], quality => update({ quality: quality as DisplaySettings['quality'] }))}
      {slider('Ambient', settings.ambient, 2, ambient => update({ ambient }))}
      {slider('Key light', settings.key, 2, key => update({ key }))}
      {slider('Fill light', settings.fill, 2, fill => update({ fill }))}
      {slider('Rim light', settings.rim, 2, rim => update({ rim }))}
      {slider('Shininess', settings.shininess, 120, shininess => update({ shininess }), 0, 1)}
    </details>
    {structure.unitCell && <details>
      <summary>{t('Periodic images')}</summary>
      <small>{t('Images on each side')}</small>
      {indices(['±a', '±b', '±c'], settings.range, range => update({ range }), 0, 4)}
    </details>}
    <details>
      <summary>{t('Coordination polyhedra')}</summary>
      <label className="check"><input type="checkbox" checked={!!polyhedra}
        onChange={e => update({ polyhedra: e.target.checked ? {
          center: fallback, ligand: '', cutoff: 2.6, opacity: 0.38, color: '#49bfe4',
        } : undefined })} />{t('Show polyhedra')}</label>
      {polyhedra && <>
        {picker('Center', polyhedra.center, elements, center => update({ polyhedra: { ...polyhedra, center } }))}
        {picker('Ligand', polyhedra.ligand, ['', ...elements], ligand => update({ polyhedra: { ...polyhedra, ligand } }))}
        {slider('Cutoff (Å)', polyhedra.cutoff, 8, cutoff => update({ polyhedra: { ...polyhedra, cutoff } }), 0.1)}
        {slider('Face opacity', polyhedra.opacity, 1, opacity => update({ polyhedra: { ...polyhedra, opacity } }))}
        {color('Face color', polyhedra.color, value => update({ polyhedra: { ...polyhedra, color: value } }))}
      </>}
    </details>
    {structure.unitCell && <details>
      <summary>{t('Crystal guides')}</summary>
      <label className="check"><input type="checkbox" checked={!!plane}
        onChange={event => update({ plane: event.target.checked ? { indices: [1, 1, 1], offset: 0, color: '#57ddea' } : undefined })} />
        {t('Miller plane (hkl)')}</label>
      {plane && <>
        {indices(['h', 'k', 'l'], plane.indices, indices => update({ plane: { ...plane, indices } }), -999, 999)}
        {slider('Plane offset', plane.offset, 0.99, offset => update({ plane: { ...plane, offset } }), 0, 0.01)}
        {color('Plane color', plane.color, value => update({ plane: { ...plane, color: value } }))}
      </>}
      <label className="check"><input type="checkbox" checked={!!direction}
        onChange={event => update({ direction: event.target.checked ? { indices: [1, 0, 0], color: '#ff9a54' } : undefined })} />
        {t('Direction [uvw]')}</label>
      {direction && <>
        {indices(['u', 'v', 'w'], direction.indices, indices => update({ direction: { ...direction, indices } }), -999, 999)}
        {color('Arrow color', direction.color, value => update({ direction: { ...direction, color: value } }))}
      </>}
    </details>}
    </>}
  </div>;
}
