import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ChevronDown, Info, Table2 } from 'lucide-react';
import { editAtom } from 'acoord-core';
import type { Structure } from 'acoord-core';
import { checkSite } from 'acoord-core/builders';
import type { Triple } from 'acoord-core/builders';
import './bottomPanel.css';

type Panel = 'coordinates' | 'info' | null;
interface Props {
  structure: Structure;
  selected: string | null;
  select(id: string | null): void;
  apply(structure: Structure, id?: string): void;
  report(err: unknown): void;
  panel: Panel;
  setPanel(panel: Panel): void;
  t(s: string): string;
}

const ROW_HEIGHT = 28;
const MIN_HEIGHT = 124;
const SETTINGS = 'acoord.bottomPanel';

/** Discard persisted dock sizing and coordinate preferences on a layout reset. */
export function resetDock(): void {
  try { localStorage.removeItem(SETTINGS); } catch { /* Storage may be unavailable. */ }
}

function readLayout(): { height: number; fractional: boolean } {
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS) ?? 'null');
    return {
      height: Number.isFinite(value?.height) ? Math.max(MIN_HEIGHT, value.height) : 182,
      fractional: value?.fractional === true,
    };
  } catch {
    return { height: 182, fractional: false };
  }
}

/** Coordinate editor and document properties docked below the viewport. */
export function BottomPanel({ structure, selected, select, apply, report, panel, setPanel, t }: Props): JSX.Element {
  const zh = t('Atoms') === '原子';
  const tr = (en: string, cn: string): string => zh ? cn : en;
  const [layout, setLayout] = useState(readLayout);
  const [scroll, setScroll] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const [visibleHeight,setVisibleHeight] = useState(0);
  useLayoutEffect(()=>{
    const node = scroller.current;
    if (!node) return;
    const observer = new ResizeObserver(()=>setVisibleHeight(node.clientHeight));
    observer.observe(node);
    return ()=>observer.disconnect();
  },[panel]);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const cell = structure.unitCell;
  const fractional = Boolean(cell && layout.fractional);
  const axes = fractional ? ['a', 'b', 'c'] : ['X', 'Y', 'Z'];
  const atoms = structure.atoms;
  const active = useMemo(() => selected ? atoms.findIndex(atom => atom.id === selected) : -1, [atoms, selected]);

  useLayoutEffect(() => {
    try {
      localStorage.setItem(SETTINGS, JSON.stringify(layout));
    } catch {
      // Embedded browsers may disable storage.
    }
  }, [layout]);

  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    if (active >= 0) {
      const top = active * ROW_HEIGHT;
      const bottom = top + 2 * ROW_HEIGHT;
      if (top < view.scrollTop) view.scrollTop = top;
      else if (bottom > view.scrollTop + view.clientHeight) view.scrollTop = bottom - view.clientHeight;
    }
    setScroll(view.scrollTop);
  }, [active, panel, atoms, layout.height]);

  const resize = (height: number): void => {
    const limit = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.55));
    setLayout(previous => ({ ...previous, height: Math.max(MIN_HEIGHT, Math.min(limit, height)) }));
  };

  // Render just the visible range plus a margin for keyboard navigation.
  const start = Math.min(Math.max(0, Math.floor(scroll / ROW_HEIGHT) - 6), Math.max(0, atoms.length - 6));
  const end = Math.min(atoms.length, start + Math.ceil((visibleHeight || layout.height) / ROW_HEIGHT) + 12);
  const composition = useMemo(() => {
    if (panel !== 'info') return '';
    const counts = new Map<string, number>();
    for (const atom of atoms) counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    return Array.from(counts, ([element, count]) => element + (count > 1 ? count : '')).join(' ');
  }, [atoms, panel]);

  const commit = (input: HTMLInputElement, index: number, axis: number, position: Triple): void => {
    if (input.value === input.defaultValue) return;
    const atom = atoms[index];
    try {
      const value = Number(input.value.trim());
      if (!input.value.trim() || !Number.isFinite(value)) {
        throw new Error(tr('Enter a finite coordinate.', '请输入有限数值坐标。'));
      }
      if (value === position[axis]) return;
      const next: Triple = [...position];
      next[axis] = value;
      const cart = fractional && cell ? cell.fractionalToCartesian(...next) : next;
      checkSite(structure, cart, atom.id);
      apply(editAtom(structure, atom.id, atom.element, cart), atom.id);
    } catch (error) {
      if (zh && error instanceof Error && error.message === 'This site is already occupied.') {
        report(new Error('该位置已有原子。'));
      } else {
        report(error);
      }
    } finally {
      input.value = input.defaultValue;
    }
  };

  return <div className="bottom-panel" style={{ height: panel ? layout.height : undefined }}>
    {panel && <div className="bottom-resize" role="separator" aria-orientation="horizontal"
      aria-label={tr('Resize bottom panel', '调整底部面板高度')} tabIndex={0}
      aria-valuenow={layout.height} aria-valuemin={MIN_HEIGHT} aria-valuemax={Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.55))}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { y: event.clientY, height: event.currentTarget.parentElement?.offsetHeight ?? layout.height };
      }}
      onPointerMove={event => {
        if (drag.current) resize(drag.current.height + drag.current.y - event.clientY);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          resize(layout.height + (event.key === 'ArrowUp' ? 20 : -20));
        }
      }} />}
    <div className="bottom-tabs">
      <button aria-expanded={panel === 'coordinates'} aria-pressed={panel === 'coordinates'}
        onClick={() => setPanel(panel === 'coordinates' ? null : 'coordinates')}>
        <Table2 />{tr('Coordinates', '坐标表')}
      </button>
      <button aria-expanded={panel === 'info'} aria-pressed={panel === 'info'}
        onClick={() => setPanel(panel === 'info' ? null : 'info')}>
        <Info />{tr('Structure info', '结构信息')}
      </button>
      {panel === 'coordinates' && <div className="bottom-mode">
        <button aria-pressed={!fractional} onClick={() => setLayout({ ...layout, fractional: false })}>
          {tr('Cartesian', '笛卡尔坐标')} (Å)
        </button>
        <button disabled={!cell} aria-pressed={fractional} onClick={() => setLayout({ ...layout, fractional: true })}>
          {tr('Fractional', '分数坐标')}
        </button>
      </div>}
      {panel && <button className="bottom-close" aria-label={tr('Collapse panel', '收起面板')} onClick={() => setPanel(null)}>
        <ChevronDown />
      </button>}
    </div>
    {panel === 'coordinates' && <div className="bottom-scroll" ref={scroller}
      onScroll={event => setScroll(event.currentTarget.scrollTop)}>
      <table aria-rowcount={atoms.length + 1} aria-label={tr('Atom coordinates', '原子坐标')}>
        <thead><tr><th>#</th><th>{tr('Element', '元素')}</th>{axes.map(axis => <th key={axis}>{axis}</th>)}</tr></thead>
        <tbody>
          {start > 0 && <tr aria-hidden="true" style={{ height: start * ROW_HEIGHT }} />}
          {atoms.slice(start, end).map((atom, offset) => {
            const index = start + offset;
            const position = fractional && cell ? cell.cartesianToFractional(atom.x, atom.y, atom.z) : atom.getPosition();
            return <tr key={atom.id} aria-rowindex={index + 2} aria-selected={atom.id === selected}
              onClick={() => select(atom.id)}>
              <td>{index + 1}</td>
              <td><button onFocus={() => select(atom.id)}><i style={{ background: atom.color }} />{atom.element}</button></td>
              {position.map((value, axis) => <td key={axes[axis]}>
                <input key={value} aria-label={`${atom.element} ${index + 1} ${axes[axis]}`}
                  defaultValue={value.toFixed(6)} spellCheck={false}
                  onFocus={event => { select(atom.id); event.currentTarget.select(); }}
                  onBlur={event => commit(event.currentTarget, index, axis, position)}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      event.currentTarget.value = event.currentTarget.defaultValue;
                    }
                    if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
                  }} />
              </td>)}
            </tr>;
          })}
          {end < atoms.length && <tr aria-hidden="true" style={{ height: (atoms.length - end) * ROW_HEIGHT }} />}
        </tbody>
      </table>
    </div>}
    {panel === 'info' && <dl className="bottom-info">
      <div><dt>{tr('Structure', '结构')}</dt><dd>{structure.name}</dd></div>
      <div><dt>{tr('Composition', '组成')}</dt><dd>{composition || '—'}</dd></div>
      <div><dt>{tr('Atoms', '原子')}</dt><dd>{atoms.length}</dd></div>
      <div><dt>{tr('Bonds', '化学键')}</dt><dd>{structure.bonds.length}</dd></div>
      {cell && <>
        <div><dt>{tr('Lengths (Å)', '晶格长度 (Å)')}</dt><dd>{[cell.a, cell.b, cell.c].map(v => v.toFixed(4)).join(' · ')}</dd></div>
        <div><dt>{tr('Angles (°)', '晶格角度 (°)')}</dt><dd>{[cell.alpha, cell.beta, cell.gamma].map(v => v.toFixed(2)).join(' · ')}</dd></div>
        <div><dt>{tr('Cell volume', '晶胞体积')}</dt><dd>{cell.getVolume().toFixed(3)} Å³</dd></div>
      </>}
    </dl>}
  </div>;
}
