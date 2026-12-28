import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX, Ref } from 'react';
import type { Preview } from './Builder.js';
import { CheckCheck, Copy, Filter, Move3D, Rotate3D, Trash2, ClipboardPaste, FlipHorizontal2 } from 'lucide-react';
import type { Structure } from 'acoord-core';
import { copySites, filterSites, measureSites, pasteSites, removeSites, transformPositions, transformSites } from 'acoord-core/selection.js';
import type { SelectionFilter } from 'acoord-core/selection.js';
import type { Triple } from 'acoord-core/builders';

export type SelectionAction = 'all' | 'invert' | 'copy' | 'paste' | 'delete' | 'filter' | 'move' | 'rotate' | 'measure' | 'cancel';
export const selectionTools = {
  'Move selection':'move', 'Rotate selection':'rotate', 'Select by condition':'filter', 'Measure':'measure', 'Paste atoms':'paste'
} as const;
export type SelectionTool = keyof typeof selectionTools;
export type SiteClipboard = ReturnType<typeof copySites> | null;

export interface SelectionHandle {
  run(action: SelectionAction): void;
}

interface Props {
  structure: Structure;
  selection: string[];
  selectMany(ids: string[]): void;
  apply(structure: Structure, id?: string): void;
  report(err: unknown): void;
  clipboard:SiteClipboard;
  setClipboard(value:SiteClipboard):void;
  open(name:SelectionTool):void;
  editor?:{
    tool:SelectionTool;
    token:string;
    publish(value:Preview):void;
    close():void;
  };
  t(s: string): string;
  ref?: Ref<SelectionHandle>;
}

const axes = ['X', 'Y', 'Z'];

/** Ordered atom selection, geometry measurements and single-step bulk edits. */
export function Selection({ structure, selection, selectMany, apply, report, t, ref, open, clipboard, setClipboard, editor }: Props): JSX.Element {
  const zh = t('Atoms') === '原子';
  const tr = (en: string, cn: string): string => zh ? cn : en;
  const labels = {
    all: tr('Select all', '全选'), invert: tr('Invert selection', '反选'), filter: tr('Select by condition', '按条件选择'),
    move: tr('Move selection', '移动选中原子'), rotate: tr('Rotate selection', '旋转选中原子'),
    delete: tr('Delete selection', '删除选中原子'), copy: tr('Copy selection', '复制选中原子'),
    paste: tr('Paste atoms', '粘贴原子'), measure: tr('Measure', '测量'), cancel: tr('Cancel', '取消'),
  };
  const fields = {
    element: tr('Element', '元素'), index: tr('Atom number', '原子编号'),
    x: 'X (Å)', y: 'Y (Å)', z: 'Z (Å)', fixed: tr('Fixed atoms', '固定原子'), neighbors: tr('Bond count', '连接键数'),
  };
  const mode = editor && selectionTools[editor.tool];
  const [field, setField] = useState<SelectionFilter['field']>('element');
  const [message, setMessage] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const preview = (positions?:Map<string,Triple>):void => {
    if (editor?.token) editor.publish({token:editor.token,draft:null,guide:null,positions});
  };
  const n = selection.length;
  const measurement = useMemo(() => {
    if (n < 2 || n > 4) return '';
    try {
      return measureSites(structure, selection).toFixed(4) + (n === 2 ? ' Å' : '°');
    } catch {
      return tr('Undefined', '未定义');
    }
  }, [structure, selection, n, zh]);
  const description = n === 2 ? tr('Distance', '距离') : n === 3 ? tr('Angle', '键角') : tr('Dihedral', '二面角');
  const order = useMemo(() => {
    if (!measurement) return '';
    const numbers = new Map<string, string>();
    structure.atoms.forEach((atom, i) => numbers.set(atom.id, atom.element + (i + 1)));
    return selection.map(id => numbers.get(id)).join(' → ');
  }, [structure, selection, measurement]);

  const close = ():void => editor?.close();
  const run = (action: SelectionAction): void => {
    try {
      if (action === 'cancel') return;
      if (action === 'all' || action === 'invert') {
        const group = new Set(action === 'all' ? [] : selection);
        selectMany(structure.atoms.filter(atom => !group.has(atom.id)).map(atom => atom.id));
      } else if (action === 'copy') {
        setClipboard(copySites(structure, selection));
      } else if (action === 'delete') {
        apply(removeSites(structure, selection));
        selectMany([]);
      } else {
        if (action === 'paste' && !clipboard) throw new Error(tr('Copy atoms first.', '请先复制原子。'));
        if ((action === 'move' || action === 'rotate') && !n) throw new Error(tr('Select atoms first.', '请先选中原子。'));
        const name = (Object.keys(selectionTools) as SelectionTool[]).find(key=>selectionTools[key]===action);
        if (name) open(name);
      }
    } catch (error) { report(error); }
  };
  useImperativeHandle(ref, () => ({ run }));

  const submit = (form: HTMLFormElement, live: boolean): void => {
    const data = new FormData(form);
    const value = (key: string): number => {
      const entry = data.get(key);
      if (!entry || !Number.isFinite(Number(entry))) throw new Error(tr('Enter a valid number.', '请输入有效数字。'));
      return Number(entry);
    };
    try {
      setMessage('');
      if (mode === 'filter') {
        const ids = filterSites(structure, {
          field, element: String(data.get('element')),
          min: data.get('min') ? value('min') : undefined,
          max: data.get('max') ? value('max') : undefined,
        });
        if (!ids.length) throw new Error(tr('No matching atoms.', '没有符合条件的原子。'));
        selectMany(ids);
      } else {
        const vector: Triple = [value('X'), value('Y'), value('Z')];
        if (mode === 'paste' && clipboard) {
          const { next, ids } = pasteSites(structure, clipboard, vector);
          apply(next, ids.at(-1));
          selectMany(ids);
        } else {
          const transform = mode === 'rotate' ? { offset: [0, 0, 0] as Triple, axis: vector, degrees: value('degrees') }
            : { offset: vector };
          if (live) { preview(transformPositions(structure,selection,transform)); return; }
          const next = transformSites(structure, selection, transform);
          apply(next, selection.at(-1));
          selectMany(selection);
        }
      }
      close();
    } catch (error) {
      preview();
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const button = (action: SelectionAction, icon: JSX.Element, disabled = false): JSX.Element =>
    <button type="button" title={labels[action]} aria-label={labels[action]} disabled={disabled}
      style={{ padding: '5px 1px' }} onClick={() => run(action)}>{icon}</button>;

  const rotating = mode === 'rotate';
  const move = mode === 'move';
  useLayoutEffect(()=>{
    if (!editor?.token || !form.current || (!move && !rotating)) return;
    submit(form.current,true);
  },[editor?.token,structure,selection,move,rotating]);
  const helper = tr('Left-drag to select. Shift or Ctrl/⌘ adds.', '左键拖动框选，Shift 或 Ctrl/⌘ 追加。');
  const result = <div style={{ marginTop: 6 }}>
    <div style={{ color: 'var(--muted)' }}>{order}</div>
    <div>{description} · <b style={{ color: 'var(--accent)' }}>{measurement}</b></div>
  </div>;
  if (mode && editor) return <dialog open className="live-builder" aria-label={labels[mode]}>
      <form ref={form} onSubmit={event => {
        event.preventDefault();
        if (!move && !rotating || editor.token) submit(event.currentTarget, false);
      }}
        onChange={event => { if (move || rotating) submit(event.currentTarget, true); }}>
        {mode === 'measure' ? <>
          <p>{tr('Pick 2, 3 or 4 atoms in order for distance, angle or signed dihedral. Measurements use displayed Cartesian coordinates.',
            '依次选择 2、3 或 4 个原子测量距离、键角或有符号二面角。测量使用当前显示的笛卡尔坐标。')}</p>
          <p>{helper}</p>
          {measurement && result}
        </> : mode === 'filter' ? <>
          <label>{tr('Property', '属性')}<select value={field} onChange={event => setField(event.target.value as SelectionFilter['field'])}>
            {Object.entries(fields).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select></label>
          {field === 'element' ? <label>{fields.element}<select name="element">
            {[...new Set(structure.atoms.map(atom => atom.element))].map(element => <option key={element}>{element}</option>)}
          </select></label> : field !== 'fixed' && <div className="fields" key={field}>
            <label>{tr('Minimum', '最小值')}<input name="min" type="number" step="any" /></label>
            <label>{tr('Maximum', '最大值')}<input name="max" type="number" step="any" /></label>
          </div>}
        </> : <>
          <p>{rotating ? tr('Rotate about the selection center. Enter an axis direction.', '绕选区中心旋转，请输入轴方向。')
            : tr('Cartesian displacement (Å)', '笛卡尔位移 (Å)')}</p>
          <div className="fields">{axes.map(axis => <label key={axis}>{axis}
            <input name={axis} type="number" step="any" required
              defaultValue={rotating && axis === 'Z' ? 1 : mode === 'paste' && axis === 'X' ? 2 : 0} />
          </label>)}</div>
          {rotating && <label>{tr('Angle (°)', '角度 (°)')}<input type="number" name="degrees" defaultValue={0} step="any" required /></label>}
        </>}
        {message && <p role="alert">{message}</p>}
        <footer>
          <button type="button" onClick={close}>{mode === 'measure' ? tr('Close', '关闭') : labels.cancel}</button>
          {mode !== 'measure' && <button className="primary" type="submit" disabled={(move || rotating) && (!editor.token || !n)}>{tr('Apply', '应用')}</button>}
        </footer>
      </form>
    </dialog>;
  return <section aria-label={tr('Selection', '选择')}>
    <h3>{tr('Selection', '选择')} <span>{n} / {structure.atoms.length}</span></h3>
    <div className="row" style={{ display:'grid', gridTemplateColumns:'repeat(8,minmax(0,1fr))', gap:1 }}>
      {button('all', <CheckCheck />)}
      {button('invert', <FlipHorizontal2 />)}
      {button('filter', <Filter />)}
      {button('move', <Move3D />, !n)}
      {button('rotate', <Rotate3D />, !n)}
      {button('copy', <Copy />, !n)}
      {button('paste', <ClipboardPaste />, !clipboard)}
      {button('delete', <Trash2 />, !n || n === structure.atoms.length)}
    </div>
    {measurement ? result : <p style={{ fontSize: 11, marginTop: 5 }}>{helper}</p>}
  </section>;
}
