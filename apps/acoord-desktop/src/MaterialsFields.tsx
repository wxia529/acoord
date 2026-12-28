import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { Structure } from 'acoord-core';
import { adsorptionSites, adsorb, buildDefect, interstitial, matchLattices, stackLayers } from 'acoord-core/interfaces.js';
import type { LatticeMatch } from 'acoord-core/interfaces.js';
import { addTranslations, useLanguage } from './i18n.js';
import type { Guide } from './Sites.js';

addTranslations({
  Adsorption: '吸附结构', Heterostructure: '异质结构', Defects: '缺陷与掺杂',
  'Surface site': '表面位点', Atop: '顶位', Bridge: '桥位', Hollow: '空心位',
  'Height (Å)': '高度 (Å)', Adsorbate: '吸附物', 'Single atom': '单原子',
  'Top layer': '上层', 'Lattice match': '晶格匹配', 'Gap (Å)': '层间距 (Å)',
  'Shift a': '沿 a 平移', 'Shift b': '沿 b 平移', 'Site selection': '位点选择',
  'Selected atoms': '已选原子', 'Defect type': '缺陷类型', Vacancy: '空位',
  'Substitution / doping': '替位 / 掺杂', Interstitial: '间隙原子', Count: '数量',
  'Open a second periodic structure to stack layers.': '请先打开第二个周期结构以堆叠图层。',
  'First atom anchors the fragment. Height follows the a × b surface normal.': '使用第一个原子作为锚点。高度沿 a × b 表面法向测量。',
  'Strain applies to the top layer. Shifts are fractions of the matched cell.': '应变施加在上层。平移量以匹配晶胞的分数坐标表示。',
  'Species mode takes sites in file order.': '按元素选取时使用文件中的原子顺序。',
  'Use a smaller surface for site search': '请用更小的表面搜索位点',
  'Layers need matching in-plane angles (within 0.1°)': '两层面内夹角差须小于 0.1°',
  'Orient the adsorbate above its anchor': '请调整吸附物方向，使其位于锚点上方',
  'A vacancy must leave at least one atom': '生成空位后至少需要保留一个原子',
  'Select valid defect sites': '请选择有效的缺陷位点',
});

interface MaterialProps {
  action: 'Adsorption' | 'Heterostructure' | 'Defects';
  structure: Structure;
  selected: string[];
  others: { id:string; name: string; structure: Structure }[];
}

function matching(source: Structure, top?: Structure): LatticeMatch[] {
  if (!top) throw new Error('Open a second periodic structure to stack layers.');
  const matches = matchLattices(source, top);
  if (!matches.length) throw new Error('Use a smaller structure');
  return matches;
}

/** Build one preview snapshot from the same fields used for confirmation. */
export function buildMaterial({ action, structure, selected, others }: MaterialProps, form: FormData): Structure {
  const field = (name: string): string => String(form.get(name) ?? '').trim();
  const number = (name: string): number => field(name) ? Number(field(name)) : NaN;
  const element = field('dopant');
  if (action === 'Adsorption') {
    const site = adsorptionSites(structure)[number('site')];
    if (!site) throw new Error('Select a surface site');
    const adsorbate = field('fragment') === 'atom' ? element : others.find(item=>item.id===field('fragment'))?.structure;
    if (!adsorbate) throw new Error('Select an adsorbate');
    return adsorb(structure, site, adsorbate, number('height'));
  }
  if (action === 'Heterostructure') {
    const top = others.find(item=>item.id===field('layer'))?.structure;
    if (!top) throw new Error('Open a second periodic structure to stack layers.');
    const match = matching(structure, top)[number('match')];
    if (!match) throw new Error('Select a lattice match');
    return stackLayers(structure, top, match, number('gap'), number('vacuum'), [number('shiftA'), number('shiftB')]);
  }
  if (field('defect') === 'Interstitial') {
    return interstitial(structure, element, [number('u'), number('v'), number('w')]);
  }
  let ids = selected;
  if (field('host') !== 'selected') {
    const sites = structure.atoms.filter(atom => atom.element === field('host'));
    const count = number('count');
    if (!Number.isInteger(count) || count <= 0 || count > sites.length) throw new Error('Select valid defect sites');
    ids = sites.slice(0, count).map(atom => atom.id);
  }
  if (field('defect') === 'Vacancy') return buildDefect(structure, ids);
  if (!element) throw new Error('Enter an element');
  return buildDefect(structure, ids, element);
}

/** Form controls for periodic surface, interface and point-defect previews. */
export function MaterialsFields({ action, structure, selected, others, guide }: MaterialProps & {
  guide(next: Guide | null): void;
}): JSX.Element {
  const { t } = useLanguage();
  const [siteIndex, setSiteIndex] = useState(0);
  const siteSelect = useRef<HTMLSelectElement>(null);
  const picked = useRef(false);
  const [layer, setLayer] = useState(() => others.find(item => item.structure.unitCell)?.id ?? '');
  const [fragment, setFragment] = useState('atom');
  const [mode, setMode] = useState('Substitution / doping');
  const [host, setHost] = useState(selected.length ? 'selected' : structure.atoms[0]?.element);
  const sites = useMemo(() => {
    if (action !== 'Adsorption') { return {}; }
    try { return { sites: adsorptionSites(structure) }; }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  }, [action, structure]);
  useEffect(() => {
    if (!sites.sites?.length) { return; }
    guide({
      kind: 'sites',
      sites: sites.sites,
      selected: siteIndex,
      select(index) {
        if (index === siteIndex) { return; }
        picked.current = true;
        setSiteIndex(index);
      },
    });
    if (picked.current) {
      picked.current = false;
      siteSelect.current?.form?.dispatchEvent(new Event('guidechange', { bubbles: true }));
    }
    return () => guide(null);
  }, [guide, sites, siteIndex]);
  const result = useMemo(() => {
    try {
      if (action === 'Heterostructure') return { matches: matching(structure, others.find(item=>item.id===layer)?.structure) };
      return {};
    } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  }, [structure, action, others, layer]);
  const dopant = <label>{t('Element')}<input required name="dopant" defaultValue={action === 'Adsorption' ? 'H' : 'N'} maxLength={2} /></label>;
  const numeric = (name: string, label: string, value: number): JSX.Element =>
    <label key={name}>{t(label)}<input name={name} type="number" step="any" defaultValue={value} required /></label>;
  if (action === 'Adsorption') {
    return <>
      <label>{t('Surface site')}<select name="site" ref={siteSelect} value={siteIndex}
          onChange={event => setSiteIndex(event.target.selectedIndex)}>
        {sites.sites?.map((site, i) => <option key={i} value={i}>
          {t(site.kind)} · {site.position.map(v => v.toFixed(2)).join(', ')} Å
        </option>)}
      </select></label>
      <label>{t('Adsorbate')}<select name="fragment" value={fragment} onChange={event => setFragment(event.target.value)}>
        <option value="atom">{t('Single atom')}</option>
        {fragment!=='atom' && !others.some(item=>item.id===fragment) && <option value={fragment}>—</option>}
        {others.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <div className="fields">{fragment === 'atom' && dopant}{numeric('height', 'Height (Å)', 1.8)}</div>
      <p>{t(sites.error ?? 'Select a marker in the viewport to place the adsorbate.')}</p>
      {!sites.error && <p>{t('First atom anchors the fragment. Height follows the a × b surface normal.')}</p>}
    </>;
  }
  if (action === 'Heterostructure') {
    return <>
      <label>{t('Top layer')}<select required name="layer" value={layer} onChange={event => setLayer(event.target.value)}>
        {!others.some(item=>item.id===layer && item.structure.unitCell) && <option value="">—</option>}
        {others.map(item => item.structure.unitCell && <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>{t('Lattice match')}<select name="match" key={layer}>
        {result.matches?.map((match, i) => <option value={i} key={i}>
          {match.bottom.join('×')} / {match.top.join('×')} · {match.strain.map(x => (100 * x).toFixed(2) + '%').join(', ')}
        </option>)}
      </select></label>
      <div className="fields">{numeric('gap', 'Gap (Å)', 3.4)}{numeric('vacuum', 'Vacuum (Å)', 15)}</div>
      <div className="fields">{numeric('shiftA', 'Shift a', 0)}{numeric('shiftB', 'Shift b', 0)}</div>
      <p>{t(result.error ?? 'Strain applies to the top layer. Shifts are fractions of the matched cell.')}</p>
    </>;
  }
  return <>
    <label>{t('Defect type')}<select name="defect" value={mode} onChange={event => setMode(event.target.value)}>
      {['Substitution / doping', 'Vacancy', 'Interstitial'].map(value =>
        <option key={value} value={value} disabled={!structure.unitCell && value === 'Interstitial'}>{t(value)}</option>)}
    </select></label>
    {mode !== 'Interstitial' && <>
      <label>{t('Site selection')}<select name="host" value={host} onChange={event => setHost(event.target.value)}>
        {(selected.length > 0 || host==='selected') && <option value="selected">{t('Selected atoms')} ({selected.length})</option>}
        {host!=='selected' && !structure.atoms.some(atom=>atom.element===host) && <option value={host}>—</option>}
        {[...new Set(structure.atoms.map(atom => atom.element))].map(element => <option key={element}>{element}</option>)}
      </select></label>
      {host !== 'selected' && <p>{t('Species mode takes sites in file order.')}</p>}
    </>}
    <div className="fields">
      {mode !== 'Vacancy' && dopant}
      {mode !== 'Interstitial' && host !== 'selected' &&
        <label>{t('Count')}<input type="number" name="count" defaultValue={1} min={1} required /></label>}
    </div>
    {mode === 'Interstitial' && <div className="fields">{['u', 'v', 'w'].map(name => numeric(name, name, 0.5))}</div>}
  </>;
}
