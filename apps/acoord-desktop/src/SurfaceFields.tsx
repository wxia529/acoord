import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { Structure } from 'acoord-core';
import type { Triple } from 'acoord-core/builders';
import { surfaceSection, surfaceTerminations } from 'acoord-core/slab';
import type { Guide } from './Sites.js';
import { addTranslations, useLanguage } from './i18n.js';

addTranslations({
  'Miller indices': '米勒指数',
  'Custom plane': '自定义晶面',
  'Top termination': '顶面终止层',
  'Termination slider': '切换终止层',
  'Vacuum slider': '调整真空层',
  'Repeats slider': '调整重复次数',
  'Bottom termination': '底面终止层',
  'Enter three integer Miller indices with at least one nonzero value.': '请输入三个整数米勒指数，至少一个非零。',
  'Reduced Miller indices must be between −10000 and 10000.': '约分后的米勒指数须介于 −10000 和 10000 之间。',
  'Choose a termination between 0 inclusive and 1 exclusive.': '终止层的分数位置须大于等于 0 且小于 1。',
  'Stack whole reduced plane periods along Z. Added vacuum is split equally above and below the slab.':
    '沿 Z 轴堆叠完整的晶面周期（指数自动约分），新增真空层均分在薄层上下两侧。',
});

const presets: Record<string, Triple> = {
  c: [0, 0, 1],
  a: [1, 0, 0],
  b: [0, 1, 0],
  '110': [1, 1, 0],
  '111': [1, 1, 1],
};
const names = ['h', 'k', 'l'];

/** Edit a signed surface normal and choose the first occupied plane in each period. */
export function SurfaceFields({ structure, guide }: { structure: Structure; guide(next: Guide | null): void }): JSX.Element {
  const { t } = useLanguage();
  const [showCut, setShowCut] = useState(false);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const termination = useRef<HTMLSelectElement>(null);
  const moved = useRef(false);
  const [repeats, setRepeats] = useState('2');
  const [vacuum, setVacuum] = useState('15');
  const [start, setStart] = useState(0);
  const [plane, setPlane] = useState('c');
  const [indices, setIndices] = useState(['0', '0', '1']);
  const layers = useMemo(() => {
    if (indices.some(value => !value.trim())) { return []; }
    try {
      return surfaceTerminations(structure, [Number(indices[0]), Number(indices[1]), Number(indices[2])]);
    } catch {
      // The preview and submission paths report invalid indices.
      return [];
    }
  }, [indices, structure]);

  useEffect(() => {
    if (!showCut || !structure.unitCell || !layers.length) { return; }
    const offset = dragOffset ?? layers[start]?.offset ?? 0;
    const plane: Triple = [Number(indices[0]), Number(indices[1]), Number(indices[2])];
    const section = surfaceSection(structure.unitCell, plane, offset);
    guide({
      kind: 'slab',
      ...section,
      offset,
      move(value) {
        setDragOffset(value);
        if (value === null) { return; }
        let closest = 0;
        for (let i = 1; i < layers.length; i++) {
          if (Math.abs(layers[i].offset - value) < Math.abs(layers[closest].offset - value)) { closest = i; }
        }
        if (closest !== start) {
          moved.current = true;
          setStart(closest);
        }
      },
    });
    if (moved.current) {
      moved.current = false;
      termination.current?.form?.dispatchEvent(new Event('guidechange', { bubbles: true }));
    }
    return () => guide(null);
  }, [showCut, structure, guide, indices, layers, start, dragOffset]);

  return <>
    <label className="check"><input type="checkbox" name="showCut" checked={showCut}
      onChange={event => setShowCut(event.target.checked)} />{t('Show cut on original cell')}</label>
    {showCut && <p>{t('Drag the plane or its handle. Release to snap to an atomic layer.')}</p>}
    <label>{t('Surface plane')}
      <select name="plane" value={plane} onChange={event => {
        const choice = event.target.value;
        setPlane(choice);
        setStart(0);
        if (choice !== 'custom') { setIndices(presets[choice].map(String)); }
      }}>
        {Object.entries(presets).map(([key, values]) =>
          <option key={key} value={key}>({values.join('')})</option>)}
        <option value="custom">{t('Custom plane')}</option>
      </select>
    </label>
    <div className="fields" role="group" aria-label={t('Miller indices')}>
      {names.map((name, i) => <label key={name}>{name}
        <input name={name} type="number" required step="1" value={indices[i]} onChange={event => {
          const updated = [...indices];
          updated[i] = event.target.value;
          setIndices(updated);
          setStart(0);
          const matching = Object.entries(presets).find(([, values]) =>
            values.every((value, index) => String(value) === updated[index]));
          setPlane(matching?.[0] ?? 'custom');
        }} />
      </label>)}
    </div>
    <label>{t('Bottom termination')}
      <select name="termination" ref={termination} value={layers[start]?.offset ?? 0}
          onChange={event=>setStart(event.target.selectedIndex)}>
        {layers.map(({ offset, elements }) => <option key={offset} value={offset}>
          {elements.join(' + ')} · {offset.toFixed(6)}
        </option>)}
        {!layers.length && <option value="0">—</option>}
      </select>
    </label>
    {layers.length > 1 && <div className="layer-picker">
      <input type="range" min="0" max={layers.length-1} value={start} aria-label={t('Termination slider')}
        onChange={event=>setStart(event.target.valueAsNumber)} />
      <small>{t('Top termination')} · {layers[(start+layers.length-1)%layers.length].elements.join(' + ')}</small>
    </div>}
    <div className="fields">
      <div className="slider-field">
        <label>{t('Cell repeats')}<input type="number" name="layers" min="1" value={repeats}
          onChange={event=>setRepeats(event.target.value)} required /></label>
        <input type="range" min="1" max={Math.max(1,Math.min(20,Math.floor(100000/structure.atoms.length)))}
          value={repeats} aria-label={t('Repeats slider')} onChange={event=>setRepeats(event.target.value)} />
      </div>
      <div className="slider-field">
        <label>{t('Added vacuum (Å)')}<input type="number" name="vacuum" step="any" min="0" value={vacuum}
          onChange={event=>setVacuum(event.target.value)} required /></label>
        <input type="range" min="0" max="50" step="0.5" value={vacuum} aria-label={t('Vacuum slider')}
          onChange={event=>setVacuum(event.target.value)} />
      </div>
    </div>
    <p>{t('Stack whole reduced plane periods along Z. Added vacuum is split equally above and below the slab.')}</p>
  </>;
}
