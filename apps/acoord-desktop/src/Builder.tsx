import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import { addTranslations, useLanguage } from './i18n.js';
import { X } from 'lucide-react';
import { addAtom, editAtom, desktopFormat, exportOptions, exportWarnings } from 'acoord-core';
import type { Structure } from 'acoord-core';
import { buildCrystal, templates, repeatCell, changeCell, checkSite } from 'acoord-core/builders';
import type { Template, Triple } from 'acoord-core/builders';
import { buildCluster } from 'acoord-core/cluster';
import { buildNanotube } from 'acoord-core/nanotube';
import { buildSlab } from 'acoord-core/slab';

import type { Guide } from './Sites.js';
import { SurfaceFields } from './SurfaceFields.js';
import { MaterialsFields, buildMaterial } from './MaterialsFields.js';
import { SymmetryFields } from './SymmetryFields.js';
import type { MoyoDataset } from '@spglib/moyo-wasm';
import { standardCell, transformSites } from './symmetry.js';

addTranslations({
  'Live preview':'实时预览','Calculating…':'正在计算…','Preview unavailable':'无法预览',
  'Drag to inspect · Esc to cancel':'拖动查看 · Esc 取消',
});

export type Action = 'Crystal symmetry' | 'Adsorption' | 'Heterostructure' | 'Defects' | 'Build crystal' | 'Add atom' | 'Edit atom' | 'Lattice parameters' | 'Supercell' | 'Surface slab' | 'Nanocluster' | 'Carbon nanotube' | 'Save as';

export interface Preview {
  positions?:Map<string,Triple>;
  token:string; draft:Structure|null; guide:Guide|null;
}

interface Props {
  active?:boolean;
  reset?():void;
  publish?(value:Preview):void;
  token?:string;
  action: Action;
  structure: Structure;
  selected: string | null;
  selection: string[];
  others: {id:string; name:string; structure:Structure}[];

  name: string;
  apply(next: Structure, selection?: string, create?:boolean, stay?:boolean): void;
  save(name: string): Promise<boolean>;
  cancel(): void;
}

function Fields({ labels, values, integral = false }: { labels: string[]; values: Triple; integral?: boolean }): JSX.Element {
  return <div className="fields">{labels.map((label, i) => <label key={label}>{label}
    <input type="number" step={integral ? 1 : 'any'} min={integral ? 1 : undefined}
      name={label} defaultValue={Number(values[i].toPrecision(12))} required />
  </label>)}</div>;
}

/** Edit a single immutable snapshot, applying changes only on confirmation. */
export function Builder({ action, structure, selected, name, apply, save, cancel, selection, others, active=true, reset, publish, token="" }: Props): JSX.Element {
  const { t, language } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fractional, setFractional] = useState(false);
  const [template, setTemplate] = useState<Template>('Diamond');
  const [element, other, a] = templates[template];
  const cell = structure.unitCell;
  const options = exportOptions(structure);
  const [format, setFormat] = useState(() => {
    if (action !== 'Save as') return 'xyz';
    const preferred = structure.metadata.has('geometrySource') ? 'acoord' : desktopFormat(name);
    return options.some(option => option.id === preferred) ? preferred : 'acoord';
  });
  const warnings = useMemo(() => action === 'Save as' ? exportWarnings(structure, format) : [], [action, structure, format]);
  const atom = selected && action === 'Edit atom' ? structure.getAtom(selected) : null;
  const xyz: Triple = atom?.getPosition() ?? [0, 0, 0];
  const axes = fractional ? ['u', 'v', 'w'] : ['X', 'Y', 'Z'];
  const [factor, setFactor] = useState(4);
  const count = factor * structure.atoms.length;
  const [currentGuide,guide] = useState<Guide|null>(null);
  const [enabled,setEnabled] = useState(true);
  const [output,setOutput] = useState(action==='Build crystal'||action==='Carbon nanotube'?'new':'current');
  const editing = action!=='Save as';
  const supportsLive = !!structure.atoms.length && !['Save as','Edit atom','Add atom'].includes(action);
  const live = supportsLive && enabled && active;
  const [dataset, setDataset] = useState<MoyoDataset | null>(null);
  const lastPreview = useRef(0);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<Structure | null>(null);
  const material = action === 'Adsorption' || action === 'Defects' || action === 'Heterostructure'
    ? {action, structure, selected:selection, others} as const : null;

  const generate = (form: FormData): Structure => {
    const field = (key: string): string => String(form.get(key) ?? '').trim();
    const num = (key: string): number => Number(field(key));
    const triple = (keys: string[]): Triple => [num(keys[0]), num(keys[1]), num(keys[2])];
    if (material) return buildMaterial(material, form);
    switch (action) {
      case 'Crystal symmetry':
        if (!dataset) throw new Error('Analyzing…');
        if (field('conversion') === 'operation') return transformSites(structure,dataset.operations[num('operation')]);
        return standardCell(structure.name, field('conversion') === 'primitive' ? dataset.prim_std_cell : dataset.std_cell);
      case 'Build crystal':
        return buildCrystal(template, field('element'), field('second'), num('length'));
      case 'Lattice parameters':
        return changeCell(structure, [...triple(['a', 'b', 'c']), ...triple(['α', 'β', 'γ'])], form.has('scale'));
      case 'Nanocluster':
        return buildCluster(structure, field('shape') as 'sphere' | 'cube' | 'octahedron', num('radius'));
      case 'Carbon nanotube':
        return buildNanotube(num('n'), num('m'), num('periods'), num('bond'), form.has('periodic'));
      case 'Supercell':
        return repeatCell(structure, triple(['A', 'B', 'C']), form.has('finite'));
      case 'Surface slab':
        return buildSlab(structure, triple(['h','k','l']), num('layers'), num('vacuum'), num('termination'));
      case 'Edit atom':
      case 'Add atom': {
        if (action==='Edit atom' && !atom) throw new Error('Atom no longer exists.');
        const pos = triple(axes);
        const cart = fractional && cell ? cell.fractionalToCartesian(...pos) : pos;
        checkSite(structure, cart, atom?.id);
        return atom ? editAtom(structure, atom.id, field('element'), cart) : addAtom(structure, field('element'), cart);
      }
      default: throw new Error('Unknown action');
    }
  };
  useEffect(() => {
    if (!editing) { dialog.current?.showModal(); return; }
    const form = dialog.current?.querySelector('form');
    const invalidate = ():void => { setPending(true); setError(''); setRevision(v=>v+1); };
    form?.addEventListener('guidechange',invalidate);
    return () => form?.removeEventListener('guidechange',invalidate);
  }, [editing]);
  useLayoutEffect(()=>{ setDraft(null); },[token,structure,selection,others]);
  useLayoutEffect(()=>{
    if (!active || !publish) return;
    publish({token,draft:live?draft:null,guide:live?currentGuide:null});
  },[active,publish,token,live,draft,currentGuide]);
  useLayoutEffect(() => {
    setError('');
    if (!live || (action === 'Crystal symmetry' && !dataset)) {
      setDraft(null);
      setPending(false);
      return;
    }
    setPending(true);
    // Throttle continuous slider input while always rendering the final stop.
    const timer = window.setTimeout(() => {
      setPending(false);
      lastPreview.current = performance.now();
      const form = dialog.current?.querySelector('form');
      if (!form) return;
      try {
        if (!form.checkValidity()) throw new Error('Preview unavailable');
        const next = generate(new FormData(form));
        setDraft(next);
        setError('');
      } catch (reason) {
        setDraft(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }, Math.max(0, 60 - (performance.now() - lastPreview.current)));
    return () => clearTimeout(timer);
  }, [live,revision,dataset,structure,selection,others,token]);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      if (action === 'Save as') {
        setBusy(true);
        if (await save(String(form.get('filename')).trim() + '.' + format)) cancel();
      } else if (active && output!=='preview') {
        if (live && pending) return;
        const next = live ? draft : generate(form);
        if (!next) return;
        const stay = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='stay';
        apply(next, action==='Add atom' ? next.atoms.at(-1)?.id : atom?.id,output==='new',stay);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  };
  return <dialog ref={dialog} open={editing || undefined} className={editing ? 'live-builder' : undefined} aria-label={t(action)} onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
    <form onSubmit={submit} onChange={() => {
      if (!live) return;
      setPending(true);
      setError('');
      setRevision(v=>v+1);
    }}>
      {!editing && <div className="row"><h2>{t(action)}</h2><button type="button" aria-label={t('Close')} disabled={busy} onClick={cancel}><X /></button></div>}
      {editing && <div className="live-options">
        {supportsLive && <label><input type="checkbox" checked={enabled} onChange={e=>{
          setEnabled(e.target.checked);
          if (!e.target.checked && output==='preview') setOutput('current');
        }}/>{t('Live preview')}</label>}
        <button type="button" onClick={reset}>{t('Reset tool')}</button>
      </div>}
      {action === 'Build crystal' && <>
        <label>{t('Crystal template')}<select value={template} onChange={e => setTemplate(e.target.value as Template)}>
          {Object.keys(templates).map(key => <option key={key} value={key}>{t(key)}</option>)}
        </select></label>
        <div key={template} className="fields">
          <label>{t('Element')}<input name="element" defaultValue={element} required /></label>
          {other && <label>{t('Second element')}<input name="second" defaultValue={other} required /></label>}
          <label>a (Å)<input type="number" name="length" defaultValue={a} step="any" min="0.01" required /></label>
        </div>

      </>}
      {(action === 'Add atom' || action === 'Edit atom') && <>
        <label>{t('Element')}<input name="element" defaultValue={atom?.element ?? 'C'} required maxLength={3} /></label>
        <label>{t('Coordinates')}<select disabled={!cell} value={fractional ? 'frac' : 'cart'} onChange={e => setFractional(e.target.value === 'frac')}>
          <option value="cart">{t('Cartesian (Å)')}</option><option value="frac">{t('Fractional')}</option>
        </select></label>
        <Fields key={axes[0]} labels={axes} values={fractional && cell ? cell.cartesianToFractional(...xyz) : xyz} />
      </>}
      {action === 'Lattice parameters' && <>
        <p>{t('Lengths (Å)')}</p>
        <Fields labels={['a', 'b', 'c']} values={cell ? [cell.a, cell.b, cell.c] : [10, 10, 10]} />
        <p>{t('Angles (°)')}</p>
        <Fields labels={['α', 'β', 'γ']} values={cell ? [cell.alpha, cell.beta, cell.gamma] : [90, 90, 90]} />
        {cell && <label className="check"><input type="checkbox" name="scale" defaultChecked />{t('Scale positions with the cell')}</label>}
      </>}
      {action === 'Nanocluster' && <>
        <label>{t('Shape')}<select name="shape"><option value="sphere">{t('Sphere')}</option><option value="cube">{t('Cube')}</option>
          <option value="octahedron">{t('Octahedron')}</option></select></label>
        <label>{t('Radius or cube half-edge (Å)')}<input type="number" step="any" min="0.01" name="radius" defaultValue="8" required /></label>
        <p>{t('Carve a finite cluster around the center of the repeated lattice. Boundaries follow Cartesian axes.')}</p>
      </>}
      {action === 'Carbon nanotube' && <>
        <p>{t('Single wall · chiral indices n ≥ m ≥ 0')}</p>
        <div className="fields">
          <label>n<input name="n" type="number" min="1" defaultValue="6" required /></label>
          <label>m<input name="m" type="number" min="0" defaultValue="6" required /></label>
        </div>
        <div className="fields">
          <label>{t('Axial repeats')}<input name="periods" type="number" min="1" defaultValue="5" required /></label>
          <label>{t('Sheet bond (Å)')}<input name="bond" type="number" min="0.01" step="any" defaultValue="1.42" required /></label>
        </div>
        <label className="check"><input name="periodic" type="checkbox" defaultChecked />{t('Periodic along Z · 15 Å lateral gap')}</label>
      </>}
      {action === 'Supercell' && <>
        <p>{t('Repeats along each lattice vector')}</p>
        <div onChange={event => {
          const fields = event.currentTarget.querySelectorAll('input');
          setFactor(Array.from(fields).reduce((n, input) => n * input.valueAsNumber, 1));
        }}><Fields labels={['A', 'B', 'C']} values={[2, 2, 1]} integral /></div>
        <label className="check"><input name="finite" type="checkbox" />{t('Remove periodicity after replication')}</label>
        <p>{t('{count} atoms after replication').replace('{count}',
          Number.isSafeInteger(count) && count > 0 ? count.toLocaleString(language) : '—')}</p>
      </>}
      {action === 'Surface slab' && <SurfaceFields guide={guide} structure={structure} />}
      {material && <MaterialsFields guide={guide} {...material} />}
      {action === 'Crystal symmetry' && <SymmetryFields structure={structure} data={dataset} update={setDataset} />}
      {supportsLive && <div className="live-options">
        {['current','new',...(enabled?['preview']:[])].map((value,i)=><label key={value}>
          <input type="radio" name="output" value={value} checked={output===value} onChange={()=>setOutput(value)}/>
          {t(['Current document','Open as new document','Preview only'][i])}</label>)}
      </div>}
      {supportsLive && !active && <p>{t('Preview paused')}</p>}
      {live && <output className="live-summary">
        <strong>{t('Live preview')} · {draft && !pending ? draft.atoms.length + ' ' + t('atoms') : t(error ? 'Preview unavailable' : 'Calculating…')}</strong>
        {draft?.unitCell && <span>{draft.unitCell.getParameters().slice(0,3).map(v=>v.toFixed(3)).join(' × ')} Å</span>}
        <small>{t('Drag to inspect · Esc to cancel')}</small>
      </output>}
      {action === 'Save as' && <>
        <label>{t('File name')}<input name="filename" required defaultValue={name.replace(/\.[^.]+$/, '')} /></label>
        <label>{t('File format')}<select value={format} onChange={e => setFormat(e.target.value)}>
          {options.map(option => <option key={option.id} value={option.id}>{t(option.label)}</option>)}
        </select></label>
        {warnings.length > 0 && <p className="warning">{t('This format may omit {items}.').replace('{items}',
          warnings.map(t).join(language === 'zh' ? '、' : ', '))}</p>}
      </>}
      {error && <div role="alert">{t(error)}</div>}
      <footer><button type="button" onClick={cancel} disabled={busy}>{t('Cancel')}</button>
        {editing && !!structure.atoms.length && <button value="stay" disabled={!active || output==='preview' || (live && (pending || !draft))}>{t('Apply and continue')}</button>}
        <button className="primary" disabled={busy || !active || output==='preview' || (live && (pending || !draft))}>{t(action === 'Save as' ? 'Save' : action === 'Edit atom' || action === 'Lattice parameters' ? 'Apply' : action === 'Add atom' ? 'Add' : 'Build')}</button></footer>
    </form>
  </dialog>;
}
