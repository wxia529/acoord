import { useImperativeHandle, useState } from 'react';
import type { JSX, Ref } from 'react';
import { CircleDot, Minus, Shapes } from 'lucide-react';
import type { Structure } from 'acoord-core';
import type { Triple } from 'acoord-core/builders';
import { drawAtom, drawBond, drawFragment, fragmentNames } from 'acoord-core/drawing.js';
import { getElementSymbols } from 'acoord-core/utils/elementData.js';
import { addTranslations, useLanguage } from './i18n.js';

addTranslations({
  Draw: '绘制', 'Drawing tools': '绘制工具', Atom: '原子', Bond: '化学键', Fragment: '片段',
  'Link to selection': '连接选中原子', 'Rotation (°)': '旋转 (°)',
  'Click empty space to place an atom or click an atom to change its element.': '点击空白处放置原子，点击已有原子更改元素。',
  'Click the first atom of a bond.': '点击键的第一个原子。',
  'Click another atom to add or remove a bond.': '点击另一个原子添加或删除键。',
  'Click empty space to place the first atom of the fragment.': '点击空白处放置片段的第一个原子。',
  'Choose two different atoms': '请选择两个不同的原子',
  'Click an atom to draw a bond': '请点击原子来绘制键',
  'Click empty space to place the fragment': '请点击空白处放置片段',
  'Invalid drawing position': '无效的绘制位置',
  'Choose a smaller fragment or structure': '请选择较小的片段或结构',
  'This site is already occupied.': '该位点已被占用。',
  'Invalid fragment size': '片段大小无效',
  'Select another document': '请选择其他文档',
});

export interface DrawingHandle {
  pick(id: string | null, position: Triple): void;
}

interface Props {
  structure: Structure;
  selection: string[];
  others: { name: string; structure: Structure }[];
  commit(next: Structure, ids: string[]): void;
  report(e: unknown): void;
  ref: Ref<DrawingHandle>;
}

const tools = [['Atom', CircleDot], ['Bond', Minus], ['Fragment', Shapes]] as const;
type Tool = typeof tools[number][0];
const elements = getElementSymbols();

/** Edit a scene through click picks, committing exactly one snapshot per completed gesture. */
export function Drawing({ structure, selection, others, commit, report, ref }: Props): JSX.Element {
  const { t } = useLanguage();
  const [tool, setTool] = useState<Tool>('Atom');
  const [element, setElement] = useState('C');
  const [fragment, setFragment] = useState(fragmentNames[0]);
  const [angle, setAngle] = useState('0');
  const [link, setLink] = useState(false);
  const [start, setStart] = useState<{ structure: Structure; id: string } | null>(null);
  const first = start?.structure === structure ? start.id : null;
  const anchor = selection.length === 1 ? structure.getAtom(selection[0]) : null;
  useImperativeHandle(ref, () => ({
    pick(id, position) {
      try {
        if (tool === 'Bond') {
          if (!id) throw new Error(t('Click an atom to draw a bond'));
          if (!first) {
            setStart({ structure, id });
            return;
          }
          setStart(null);
          if (id === first) return;
          commit(drawBond(structure, first, id), [first, id]);
          return;
        }
        const attach = link ? anchor?.id : undefined;
        if (tool === 'Atom') {
          const result = drawAtom(structure, id, position, element, attach);
          commit(result.structure, result.ids);
          return;
        }
        if (id) throw new Error(t('Click empty space to place the fragment'));
        const model = fragment.startsWith('doc:') ? others.find(item => item.structure.id === fragment.slice(4))?.structure : fragment;
        if (!model) throw new Error(t('Select another document'));
        const result = drawFragment(structure, model, position, angle.trim() ? Number(angle) : NaN, attach);
        commit(result.structure, result.ids);
      } catch (error) { report(error instanceof Error ? t(error.message) : error); }
    },
  }));
  const message = tool === 'Atom' ? 'Click empty space to place an atom or click an atom to change its element.'
    : tool === 'Fragment' ? 'Click empty space to place the first atom of the fragment.'
    : first ? 'Click another atom to add or remove a bond.' : 'Click the first atom of a bond.';
  return <div className="drawing" role="group" aria-label={t('Drawing tools')} style={{
    position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)',
    width: 'min(460px, calc(100% - 16px))', maxHeight: '45%', overflow: 'auto',
    padding: '6px 9px', background: 'var(--surface)', border: '1px solid var(--edge)',
    borderRadius: 10, boxShadow: '0 4px 15px #0002', textAlign: 'center',
  }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'center', alignItems: 'center' }}>
      {tools.map(([title, Icon]) => <button key={title} type="button" aria-pressed={tool === title}
        onClick={() => { setTool(title); setStart(null); }} style={{ padding: '5px 7px' }}>
        <Icon />{t(title)}
      </button>)}
      {tool === 'Atom' && <select aria-label={t('Element')} value={element} onChange={e => setElement(e.target.value)}
        style={{ width: 70, margin: 0, padding: 5 }}>
        {elements.map(symbol => <option key={symbol}>{symbol}</option>)}
      </select>}
      {tool === 'Fragment' && <>
        <select aria-label={t('Fragment')} value={fragment} onChange={e => setFragment(e.target.value)}
          style={{ maxWidth: '100%', width: 106, margin: 0, padding: 5 }}>
          {fragmentNames.map(name => <option key={name}>{name}</option>)}
          {others.map(item => <option key={item.structure.id} value={'doc:' + item.structure.id}>{item.name}</option>)}
        </select>
        <label>{t('Rotation (°)')} <input type="number" aria-label={t('Rotation (°)')} value={angle}
          onChange={e => setAngle(e.target.value)} style={{ width: 60, background: 'var(--inset)', border: '1px solid var(--edge)', padding: 4 }} /></label>
      </>}
      {tool !== 'Bond' && <label><input type="checkbox" disabled={!anchor} checked={!!anchor && link}
        onChange={e => setLink(e.target.checked)} /> {t('Link to selection')}</label>}
      {first && <button type="button" onClick={() => setStart(null)}>{structure.getAtom(first)?.element} #{structure.atoms.findIndex(atom => atom.id === first) + 1} ×</button>}
    </div>
    <small aria-live="polite">{t(message)}</small>
  </div>;
}
