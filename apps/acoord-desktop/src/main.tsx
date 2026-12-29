import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { FieldTab } from './FieldTab.js';
import { groupInputs, isField, type FieldInput } from 'acoord-core/io/fileSession.js';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Move3D, Rotate3D, Ruler, PenTool, Blend, Orbit, Component, Combine, FlaskConical, Atom, Box, Boxes, FolderTree, PanelLeft, PanelRight, Plus, Copy, Minus, Square, Cylinder, Gem, ChevronLeft, ChevronRight, CirclePlus, Cuboid, Expand, FileBox,
  FolderOpen, ImageDown, Layers3, Maximize, Moon, MousePointer2, Pencil, Redo2,
  Save, Search, SlidersHorizontal, Sun, Trash2, Undo2, X,
} from 'lucide-react';
import { deleteAtom, serializeStructure, Structure } from 'acoord-core';
import { drawBond } from 'acoord-core/drawing.js';
import { parseFile, WORKER_THRESHOLD } from './parseFile.js';
import { MultiView } from './MultiView.js';
import { useTools, ToolWindow } from './ToolWindows.js';
import { useNativeWindows, NativeWindow, isNativeWindow } from './NativeWindows.js';
import { Display, defaultDisplay } from './Display.js';
import { Drawing, type DrawingHandle } from './Drawing.js';
import { References } from './References.js';
import type { Preview } from './Builder.js';
import type { Mode, ViewportHandle } from './Viewport.js';
import { Builder } from './Builder.js';
import type { Action } from './Builder.js';
import { browserEntries, readSelection, type ProjectEntry, openFile, saveFile, savePng } from './files.js';
import { Selection, type SiteClipboard, type SelectionHandle } from './Selection.js';
import { addTranslations, useLanguage } from './i18n.js';
import { useWorkspace, modified } from './workspace.js';
import { defaults, useLayout } from './layout.js';
import { useProject } from './Project.js';
import { BottomPanel, resetDock } from './BottomPanel.js';
import { CommandList, Palette, type Command, type Popup } from './Menus.js';
import './style.css';
import './workspace.css';

const directTools = [
  ['move','Move gizmo',Move3D], ['rotate','Rotation gizmo',Rotate3D],
  ['measure','Measure in viewport',Ruler], ['draw','Draw',PenTool], ['overlay','Overlay structures',Blend],
] as const;
const paletteColors = ['#55d9e1','#ff9967','#a890ff','#94d566','#f47ea2'];
addTranslations({
  'Volume explorer':'格点与等值面',
  'Center on selection':'以选区为中心','Mouse settings':'鼠标设置','Select bonded neighbors':'选择成键邻居',
  'Toggle bond':'切换成键状态',
  'Move gizmo':'平移手柄', 'Rotation gizmo':'旋转圆环', 'Measure in viewport':'视口测量',
  'Pick atoms to move':'选中原子后拖动坐标轴', 'Pick at least two atoms to rotate':'至少选择两个原子后拖动圆环',
  'Pick 2–4 atoms in order':'依次点击 2 至 4 个原子', 'Viewport tools':'视口工具',
  'Select all':'全选', 'Invert selection':'反选', 'Select by condition':'按条件选择', 'Measure':'测量',
  'Copy selection':'复制选中原子','Paste atoms':'粘贴原子','Move selection':'移动选中原子',
  'Rotate selection':'旋转选中原子','Delete selection':'删除选中原子','selected':'已选',
  'Left selects · Shift/Ctrl adds':'左键选择 · Shift/Ctrl 追加',
});

const pageSize = 100;
const actions = [
  ['Build crystal', Box], ['Add atom', CirclePlus], ['Lattice parameters', SlidersHorizontal],
  ['Supercell', Boxes], ['Surface slab', Layers3], ['Nanocluster', Gem], ['Carbon nanotube', Cylinder],
  ['Crystal symmetry', Orbit], ['Adsorption', FlaskConical], ['Heterostructure', Combine], ['Defects', Component],
] as const;

function AtomList({ structure, selected, select, context, tree, selection, selectMany }: {
  selection: string[]; selectMany(ids: string[]): void; tree: JSX.Element | null; context(e:React.MouseEvent):void;
  structure: Structure; selected: string | null; select(id: string): void;
}): JSX.Element {
  const {t} = useLanguage();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const group = useMemo(() => new Set(selection), [selection]);
  const elements = useMemo(() => {
    const counts = new Map<string, { color: string; n: number }>();
    for (const atom of structure.atoms) {
      const item = counts.get(atom.element);
      if (item) item.n++;
      else counts.set(atom.element, { n: 1, color: atom.color });
    }
    return [...counts];
  }, [structure]);
  const results = useMemo(() => structure.atoms.map((atom, i) => ({ atom, i }))
    .filter(({ atom, i }) => (atom.element + (i + 1)).toLowerCase().includes(search.trim().toLowerCase())), [structure, search]);
  const last = Math.max(0, Math.ceil(results.length / pageSize) - 1);
  const current = Math.min(last, page);
  useEffect(() => {
    if (!selected) return;
    const index = results.findIndex(row => row.atom.id === selected);
    if (index >= 0) setPage(Math.floor(index / pageSize));
  }, [selected, structure]);
  useEffect(() => {
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, current]);
  const filter = (value: string): void => { setSearch(value); setPage(0); list.current?.scrollTo(0, 0); };
  return <aside className="left">
    <div className="pane-title"><Atom />{t('Structure')}</div>
    {tree}
    <section>
      <h3>{t('Elements')} <span>{elements.length}</span></h3>
      <div className="elements">{elements.map(([element, { color, n }]) =>
        <button key={element} aria-pressed={search === element} onClick={() => filter(search === element ? '' : element)}>
          <i style={{ background: color }} />{element} <small>{n}</small>
        </button>)}</div>
    </section>
    <section className="search">
      <h3>{t('Atoms')} <span>{structure.atoms.length}</span></h3>
      <label><Search /><input value={search} placeholder={t('Filter atoms')} aria-label={t('Filter atoms')} onChange={e => filter(e.target.value)} />
        {search && <button onClick={() => filter('')} aria-label={t('Clear filter')}><X /></button>}</label>
    </section>
    <div className="sites" ref={list}>
      {results.slice(current * pageSize, (current + 1) * pageSize).map(({ atom, i }) =>
        <button key={atom.id} aria-pressed={group.has(atom.id)} onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) {
            selectMany(group.has(atom.id) ? selection.filter(id => id !== atom.id) : [...selection,atom.id]);
          } else select(atom.id);
        }} onContextMenu={e=>{ if (!group.has(atom.id)) select(atom.id); context(e); }}>
          <i style={{ background: atom.color }} />{atom.sourceLabel ?? atom.element}<small>#{i + 1}</small>
        </button>)}
      {!results.length && <p>{t('No matching atoms')}</p>}
    </div>
    {last > 0 && <div className="row pages">
      <button aria-label={t('Previous page')} disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft /></button>
      {current + 1} / {last + 1}
      <button aria-label={t('Next page')} disabled={current === last} onClick={() => setPage(current + 1)}><ChevronRight /></button>
    </div>}
  </aside>;
}

function CoordinateTool({owner,close,select,apply,report}:{
  owner:import('./workspace.js').Tab; close():void; select(id:string|null):void;
  apply(next:Structure,id?:string):void; report(error:unknown):void;
}):JSX.Element {
  const {t} = useLanguage();
  const [panel,setPanel] = useState<'coordinates'|'info'>('coordinates');
  return <BottomPanel structure={owner.doc.structure} selected={owner.selected} select={select} apply={apply} report={report}
    panel={panel} setPanel={value=>value?setPanel(value):close()} t={t}/>;
}

function App(): JSX.Element {
  const { t, language, toggleLanguage } = useLanguage();

  const workspace = useWorkspace(t);
  const { report, tab, tabs, empty, pending, resolveSnapshot, recoveryError, notice, setNotice,
    activate, patch, close, undo, redo, version } = workspace;
  const { doc, past, future, selected, bonds, periodic, showCell } = tab;
  const select = (id: string | null): void => patch({ selected:id });
  const [mode,setMode] = useState<Mode>('select');
  const tools = useTools(tab,tabs);
  const {paddingLeft,paddingRight} = tools.padding;
  const narrow = (paddingLeft+paddingRight)>0 && tools.size.width-paddingLeft-paddingRight<625;
  const hideLeft = !!paddingLeft || narrow;
  const hideRight = !!paddingRight || narrow;
  const { layout, change, grip, columns } = useLayout(hideLeft,hideRight);
  const { light, explorer, inspector, panel, viewLayout, sync } = layout;
  const [result,publish] = useState<Preview|null>(null);
  const drawing = useRef<DrawingHandle>(null);
  const dragging = useRef(false);
  const layers = useMemo(() => tabs.filter(item=>item!==tab&&!item.field).map((item,index)=>({
    ...item.doc,id:item.id,color:paletteColors[index%paletteColors.length],opacity:tab.overlays?.[item.id] ?? 0,
  })),[tabs,tab]);
  const chooseTool = (tool:Mode):void => setMode(current=>current===tool?'select':tool);
  const firstDrawing = useRef<Structure | null>(null);
  useEffect(()=>{
    if (firstDrawing.current !== tab.doc.structure) setMode('select');
    firstDrawing.current = null;
  },[tab.id]);
  const [saving,setSaving] = useState(false);
  const setAction = (value:Action):void => {
    if(tab.field){if(value==='Save as')fieldButton('export');return;}
    if(tab.frames && value!=='Save as')return;
    if (value==='Save as') {setPlaying(false);setSaving(true);}
    else tools.open(value);
  };
  const geometry = tools.geometry;
  const action = geometry?.tool;
  const groupTools = useRef<SelectionHandle>(null);
  const selectMany = (selection: string[]): void => patch({selection});
  const [clipboard,setClipboard] = useState<SiteClipboard>(null);
  const sources = tabs.map(item=>item.id+'.'+item.revision+'.'+item.doc.name).join('/');
  const token = geometry ? geometry.key+'.'+geometry.generation+'.'+sources : '';
  const valid = result && result.token===token ? result : null;
  const preview = valid?.draft;
  const guide = valid?.guide ?? null;
  const live = !!(valid?.draft || guide || valid?.positions);
  const previewKey = useMemo(() => ({}), [token]);
  const others = useMemo(() => tabs.filter(item=>item!==tab&&!item.field).map(item=>({...item.doc,id:item.id})), [sources,tab.id]);
  const documents = useMemo(()=>tabs.filter(item=>!item.field).map(item=>({key:item.recovery,name:item.doc.name,structure:item.doc.structure,display:item.display,showBonds:item.bonds,showPeriodic:item.periodic,showCell:item.showCell})),[tabs]);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [dockVersion, setDockVersion] = useState(0);
  const [palette, setPalette] = useState(false);
  const viewport = useRef<ViewportHandle>(null);
  const { structure, name } = doc;
  const cell = structure.unitCell;
  const atom = selected ? structure.getAtom(selected) : null;
  const [opening, setOpening] = useState(false);
  const detach = useNativeWindows({tab,tabs,patchTab:workspace.patchTab,report,blocked:opening || saving,light});
  const openingRef = useRef(false);
  const [job, setJob] = useState<AbortController | null>(null);
  useEffect(() => () => job?.abort(), [job]);
  useEffect(() => {
    document.querySelector('.tab.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }, [language, tab.id, name]);

  const apply = (next: Structure, id?: string): void => {
    if(tab.frames||tab.field)return;
    workspace.commit({structure:next,name},id??null,false,false);
  };
  const applyBuilder = (next:Structure,id?:string,create=false,stay=false):void => {
    if (!geometry) return;
    const filename = action === 'Build crystal' ? next.name + '.cif' :
      action === 'Carbon nanotube' ? 'Nanotube.' + (next.unitCell ? 'cif' : 'xyz') :
      action === 'Nanocluster' ? 'Cluster.xyz' :
      !next.unitCell && cell ? name.replace(/(\.[^.]*)?$/, '.xyz') : name;

    if (live && guide?.kind!=='slab' && !create && preview === next) viewport.current?.rememberView(tab.recovery);
    workspace.commit({ structure: next, name: filename }, id ?? null, create, !!action && action !== 'Edit atom');
    if (!stay) tools.remove(geometry.key);
  };

  const commitDirect = (next:Structure, ids:string[]):void => {
    if (empty) firstDrawing.current = next;
    apply(next,ids.at(-1));
    selectMany(ids);
  };
  const incoming=useRef<ProjectEntry[]>([]);
  const load = async (source?: ProjectEntry[]):Promise<void>=>{
    if(openingRef.current){
      if(source)incoming.current.push(...source);
      return;
    }
    openingRef.current=true;
    setOpening(true);
    const controller=new AbortController();
    const errors:string[]=[];
    try {
      const files=source??await openFile();
      const groups=groupInputs(files,file=>file.name);
      for(const [entry,companion] of groups){
        try{
          if(controller.signal.aborted)break;
          const data=await readSelection(entry);
          controller.signal.throwIfAborted();
          const name=entry.name;
          if(isField(name,new Uint8Array(data))){
            const field:FieldInput={name,data};
            if(companion){
              field.sibling=await readSelection(companion);
              if(field.sibling.byteLength>256*1024*1024)throw new Error('HDF5 companion exceeds 256 MiB');
            }
            workspace.open({name,structure:new Structure()},{field:[field]});
          }else{
            if(data.byteLength>=WORKER_THRESHOLD)setJob(controller);
            const {structure,frames}=await parseFile({name,text:new TextDecoder('utf8',{fatal:true}).decode(data)},controller.signal);
            workspace.open({name,structure},{frames});
          }
        }catch(error){
          if(!controller.signal.aborted)errors.push(entry.name+' · '+String(error));
        }
      }
    }catch(error){errors.push(String(error));}
    finally{
      if(errors.length)report(errors.join(' · '));
      openingRef.current=false;
      setOpening(false);
      setJob(null);
      if(incoming.current.length)void load(incoming.current.splice(0));
    }
  };
  useEffect(()=>{
    if(!isTauri())return;
    const drain=():void=>{
      void invoke<ProjectEntry[]>('startup_files').then(files=>{if(files.length)void load(files);}).catch(report);
    };
    if(!navigator.platform.startsWith('Mac')){drain();return;}
    const listener=getCurrentWindow().listen('open-files',drain);
    void listener.then(drain).catch(report);
    return ()=>{void listener.then(stop=>stop()).catch(report);};
  },[]);
  const fieldButton=(id:string):void=>document.getElementById('field-'+tab.id)?.shadowRoot?.querySelector<HTMLButtonElement>('#'+id)?.click();
  const [playing,setPlaying]=useState(false);
  useEffect(()=>setPlaying(false),[tab.id]);
  // Coalesce scrub events while the worker prepares the previous frame.
  const requests=useRef(new Map<string,number>());
  const frame=async (i:number):Promise<void>=>{
    const {frames,id}=tab;
    if(!frames)return;
    const queue=requests.current;
    const pending=queue.has(id);
    queue.set(id,i);
    if(pending)return;
    try{
      for(;;){
        const target=queue.get(id);
        if(target===undefined)return;
        const structure=await frames.read(target);
        if(queue.get(id)!==target)continue;
        patch({doc:{name,structure},saved:structure,frame:target,selection:[]});
        return;
      }
    }catch(error){
      if(!(error instanceof DOMException&&error.name==='AbortError')){setPlaying(false);report(error);}
    }finally{queue.delete(id);}
  };
  useEffect(()=>{
    if(!playing||!tab.frames)return;
    const timer=window.setTimeout(()=>frame(((tab.frame??0)+1)%(tab.frames?.length??1)),160);
    return ()=>window.clearTimeout(timer);
  },[playing,tab.id,tab.frame]);
  const project = useProject(load, report, t);
  const folder = (): void => { change({ explorer:true }); project.openFolder(); };
  const save = async (filename: string): Promise<boolean> => {
    const savedName = await saveFile(filename, serializeStructure(filename, structure));
    if (!savedName) return false;
    if(tab.frames)return true;
    patch({doc:{structure,name:savedName}, saved:structure});
    setNotice('');
    return true;
  };
  const png = async (): Promise<void> => {
    try {
      if(tab.field){fieldButton("png");return;}
      if (viewport.current) await savePng(name.replace(/\.[^.]+$/, '') + '.png', await viewport.current.exportPng());
    } catch (error) { report(error); }
  };
  const cycle = (step:number): void => {
    if (!tabs.length) return;
    const start = empty ? (step === 1 ? -1 : 0) : tabs.indexOf(tab);
    activate(tabs[(start + step + tabs.length) % tabs.length].id);
  };
  const choose = (step:number): void => {
    const index = selected ? structure.atoms.findIndex(a => a.id === selected) : -1;
    const n = structure.atoms.length;
    if (n) select(structure.atoms[index < 0 || !step ? 0 : (index + step + n) % n].id);
  };
  const canBuild = (label: string): boolean => {
    if (empty) return ['Add atom','Carbon nanotube','Build crystal'].includes(label);
    return !!cell || !['Crystal symmetry','Adsorption','Heterostructure','Supercell','Surface slab','Nanocluster'].includes(label);
  };
  const commands: Record<string,Command[]> = {
    File: [
      {name:'New tab', key:'Ctrl+N', run:()=>{setMode('select');activate('');}},
      {name:'Open', key:'Ctrl+O', run:()=>void load()},
      {name:'Open folder', key:'Ctrl+Shift+O', run:folder},
      {name:'Save as', key:'Ctrl+S', disabled:empty, run:()=>setAction('Save as')},
      {name:'Export PNG', key:'Ctrl+Shift+E', disabled:empty, run:()=>void png()},
      {name:'Close tab', key:'Ctrl+W', disabled:empty, run:()=>void close(tab)},
    ],
    Edit: [
      {name:'Undo', key:'Ctrl+Z', disabled:!past.length, run:undo},
      {name:'Redo', key:'Ctrl+Shift+Z', disabled:!future.length, run:redo},
      {name:'Edit atom', key:'Enter', disabled:!atom || tab.selection.length !== 1, run:()=>setAction('Edit atom')},
      {name:'Delete selection', key:'Delete', disabled:!atom || tab.selection.length===structure.atoms.length, run:()=>groupTools.current?.run('delete')},
      {name:'Move selection', key:'M', disabled:!atom, run:()=>groupTools.current?.run('move')},
      {name:'Rotate selection', key:'R', disabled:!atom, run:()=>groupTools.current?.run('rotate')},
      {name:'Copy selection', key:'Ctrl+C', disabled:!atom, run:()=>groupTools.current?.run('copy')},
      {name:'Paste atoms', key:'Ctrl+V', disabled:empty, run:()=>groupTools.current?.run('paste')},
      {name:'Center on selection',disabled:!atom,run:()=>viewport.current?.mouseAction('pivot')},
      {name:'Select bonded neighbors',disabled:!atom,run:()=>{
        const ids=new Set(tab.selection);
        const neighbors=new Set(ids);
        for(const edge of structure.bonds){
          if(ids.has(edge.atomId1))neighbors.add(edge.atomId2);
          if(ids.has(edge.atomId2))neighbors.add(edge.atomId1);
        }
        selectMany([...neighbors]);
      }},
      {name:'Toggle bond',disabled:tab.selection.length!==2,run:()=>{
        try{commitDirect(drawBond(structure,tab.selection[0],tab.selection[1]),tab.selection);}catch(error){report(error);}
      }},
      {name:'Copy coordinates', disabled:!atom, run:()=> {
        if (atom) void navigator.clipboard.writeText([atom.element,...atom.getPosition()].join('\t')).catch(report);
      }},
    ],
    View: [
      {name:'Show explorer', key:'Ctrl+B', checked:explorer, run:()=>change({explorer:!explorer})},
      {name:'Show inspector', key:'Ctrl+Shift+B', checked:inspector, run:()=>change({inspector:!inspector})},
      {name:'Fit structure', key:'F', disabled:empty, run:()=>viewport.current?.fit()},
      ...(['a','b','c'] as const).map(axis=>({name:'View along '+axis, disabled:empty, run:()=>viewport.current?.axis(axis)})),
      {name:'Bonds', disabled:empty, checked:bonds, run:()=>patch({bonds:!bonds})},
      {name:'Unit cell', disabled:!cell, checked:showCell, run:()=>patch({showCell:!showCell})},
      {name:'Display style', disabled:empty, run:()=>tools.open('Display style')},
      {name:'Light theme', checked:light, run:()=>change({light:!light})},
    ],
    Build: actions.map(([label])=>({name:label, disabled:!canBuild(label), run:()=>setAction(label)})),
    Select: [
      {name:'Select all', key:'Ctrl+A', disabled:empty, run:()=>groupTools.current?.run('all')},
      {name:'Invert selection', key:'Ctrl+I', disabled:empty, run:()=>groupTools.current?.run('invert')},
      {name:'Select by condition', disabled:empty, run:()=>groupTools.current?.run('filter')},
      {name:'Filter atoms', key:'Ctrl+F', disabled:empty, run:()=>{
        change({explorer:true});
        requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.search input')?.focus());
      }},
      {name:'First atom', disabled:empty, run:()=>choose(0)},
      {name:'Previous atom', disabled:empty, run:()=>choose(-1)},
      {name:'Next atom', disabled:empty, run:()=>choose(1)},
      {name:'Clear selection', key:'Esc', disabled:!atom, run:()=>select(null)},
    ],
    Analyze: [
      {name:'Volume explorer',run:()=>void import('./volumeWindow.js').then(module=>module.openVolumeWindow())},
      {name:'Coordinates', key:'Ctrl+J', disabled:empty, checked:panel==='coordinates',
        run:()=>change({panel:panel==='coordinates'?null:'coordinates'})},
      {name:'Structure information', disabled:empty, checked:panel==='info',
        run:()=>change({panel:panel==='info'?null:'info'})},
      {name:'Measure', disabled:empty, run:()=>groupTools.current?.run('measure')},
    ],
    Tools: [
      ...directTools.map(([tool,label])=>({name:label,disabled:empty && tool!=='draw',checked:tool===mode,run:()=>chooseTool(tool)})),
      {name:'Mouse settings',disabled:empty,run:()=>viewport.current?.mouseAction('settings')},
      {name:'Command palette', key:'Ctrl+Shift+P', run:()=>setPalette(true)},
      {name:'Next tab', key:'Ctrl+Tab', disabled:!tabs.length, run:()=>cycle(1)},
      {name:'Previous tab', key:'Ctrl+Shift+Tab', disabled:!tabs.length, run:()=>cycle(-1)},
      {name:'Switch language', run:toggleLanguage},
      {name:'Reset layout', run:()=>{ tools.reset(); resetDock(); setDockVersion(v => v + 1); change({...defaults, light}); }},
    ],
    Window: [
      ...([['single','Single view'],['horizontal','Side by side'],['vertical','Stacked views'],['quad','Four views']] as const)
        .map(([value,label])=>({name:label,checked:viewLayout===value,run:()=>change({viewLayout:value})})),
      {name:'Link cameras',checked:sync,run:()=>change({sync:!sync})},
      {name:'Detach viewport',disabled:empty,run:()=>void detach('viewport')},
      {name:'Detach coordinates',disabled:empty,run:()=>void detach('coordinates')},
      {name:'Coordinate window',disabled:empty,run:()=>tools.open('Coordinate window')},
      {name:'History',disabled:empty,run:()=>tools.open('History')},
      {name:'Modeling layout',run:()=>{tools.closeAll();change({...defaults,light});}},
      {name:'Analysis layout',run:()=>{tools.closeAll();change({explorer:false,inspector:false,viewLayout:'horizontal',panel:'coordinates'});}},
      {name:'Surface layout',disabled:!cell,run:()=>{change({explorer:false,inspector:false,viewLayout:'single',panel:null});tools.open('Surface slab');}},
      {name:'Presentation layout',run:()=>{tools.closeAll();change({explorer:false,inspector:false,panel:null,viewLayout:'single'});}},
      {name:'Close tools',disabled:!tools.current.length,run:tools.closeAll},
    ],
  };
  if(tab.field){
    for(const key of Object.keys(commands))if(key!=='File')delete commands[key];
    commands.View=[{name:'Fit',key:'F',run:()=>fieldButton('fit')},{name:'Export PNG',key:'Ctrl+E',run:()=>fieldButton('png')}];
  }
  if(tab.frames){
    delete commands.Edit;
    delete commands.Build;
    delete commands.Window;
    commands.Analyze=[{name:language==='zh'?'提取当前帧':'Extract frame',run:()=>workspace.commit({name:name+'.xyz',structure},null,true,true)}];
  }
  const all = Object.values(commands).flat();
  const viewMenu = (e: React.MouseEvent): void => {
    if(tab.frames)return;
    e.preventDefault();
    setPopup({x:e.clientX,y:e.clientY,selection:true,items:[]});
  };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent): void => {
      if(tab.field && event.composedPath()[0] instanceof HTMLInputElement)return;
      if (dragging.current) { event.preventDefault(); return; }
      if (document.querySelector('dialog:modal') || saving || palette || opening || event.isComposing) return;
      if (event.key==='Escape' && tools.front && !popup) { tools.remove(tools.front.key); return; }
      if (event.key === 'Escape' && mode !== 'select' && !popup) { setMode('select'); return; }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      if (event.key === 'Escape') {
        if (popup) setPopup(null);
        else { select(null); setNotice(''); }
        return;
      }
      if (event.altKey || (event.key === 'Enter' && event.target instanceof HTMLButtonElement)) return;
      const key = ((event.ctrlKey || event.metaKey ? 'Ctrl+' : '') + (event.shiftKey ? 'Shift+' : '') + event.key).toLowerCase();
      const cmd = all.find(item=>item.key?.toLowerCase() === (key==='ctrl+y'?'ctrl+shift+z':key));
      if (!cmd) return;
      event.preventDefault();
      setPopup(null);
      if (!cmd.disabled) cmd.run();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  const [customTitle, setCustomTitle] = useState(false);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    let disposed = false;
    const sync = (): void => {
      void win.isMaximized().then(setMaximized).catch(report);
    };
    void win.isDecorated().then(decorated => {
      if (!disposed && !decorated) {
        setCustomTitle(true);
        sync();
        window.addEventListener('resize', sync);
      }
    }).catch(report);
    return () => { disposed = true; window.removeEventListener('resize', sync); };
  }, []);
  return <><main inert={opening} aria-busy={opening} className={(light ? 'light ' : '') + (live ? 'previewing' : '')} onDragOver={e => e.preventDefault()} onDrop={event => {
    event.preventDefault();
    if (!saving && event.dataTransfer.files[0]) void load(browserEntries(Array.from(event.dataTransfer.files)));
  }}>
    <header data-tauri-drag-region={customTitle ? 'deep' : undefined}>
      <strong className="brand"><img src={light ? '/acoord.svg' : '/acoord-white.svg'} alt="" draggable={false} />ACoord</strong>
      <nav role="menubar" className="menubar" aria-label={t('Tools')}>
        {Object.entries(commands).map(([group,items])=><button role="menuitem" key={group} aria-haspopup="menu"
          aria-expanded={popup?.group === group} onClick={event=>{
            const rect = event.currentTarget.getBoundingClientRect();
            setPopup(popup?.group===group ? null : {x:rect.left,y:rect.bottom+4,items,group});
          }}>{t(group)}</button>)}
      </nav>
      <div className="title-space" />
      <button className="locale" title={t('Switch language')} onClick={toggleLanguage}>{language==='zh'?'EN':'中文'}</button>
      <button title={t('Switch theme')} onClick={() => change({light:!light})}>{light ? <Moon /> : <Sun />}</button>

      {customTitle && <div className="window-controls" role="group" aria-label={t('Window controls')}>
        <button title={t('Minimize')} aria-label={t('Minimize')} onClick={() => void getCurrentWindow().minimize().catch(report)}>
          <Minus />
        </button>
        <button title={t(maximized ? 'Restore down' : 'Maximize')} aria-label={t(maximized ? 'Restore down' : 'Maximize')}
          onClick={() => void getCurrentWindow().toggleMaximize().catch(report)}>
          {maximized ? <Copy /> : <Square />}
        </button>
        <button className="quit" title={t('Close window')} aria-label={t('Close window')}
          onClick={() => void getCurrentWindow().close().catch(report)}><X /></button>
      </div>}
    </header>
    <div className="workspace-bar">
      <button title={language==='zh'?'打开文件 (Ctrl+O)':'Open file (Ctrl+O)'} onClick={() => void load()}><FolderOpen />{t('Open')}</button>
      <button title={t('Open folder')} aria-label={t('Open folder')} onClick={folder}><FolderTree /></button>
      <button disabled={empty} title={tab.field?(language==='zh'?'按所选格式导出':'Export in selected format'):t('Save as (Ctrl+S)')} onClick={() => setAction('Save as')}><Save />{tab.field?(language==='zh'?'导出格点':'Export field'):t('Save as')}</button>
      <b className="divider" />
      <button title={t('Undo (Ctrl+Z)')} disabled={!past.length} onClick={undo}><Undo2 /></button>
      <button title={t('Redo (Ctrl+Shift+Z)')} disabled={!future.length} onClick={redo}><Redo2 /></button>
      <div className="tabs" role="tablist" aria-label={t('Open documents')}>
        {tabs.map(item => <div key={item.id} className={'tab' + (item===tab?' active':'')}
          onAuxClick={e=>{ if (e.button===1) void close(item); }}
          onContextMenu={e=>{
            e.preventDefault();
            setPopup({x:e.clientX,y:e.clientY,items:[
              {name:'Save as',disabled:!!item.field||!!tab.field,run:()=>{activate(item.id);setAction('Save as');}},
              {name:'Close tab',run:()=>void close(item)},
            ]});
          }}>
          <button role="tab" aria-selected={item===tab} onClick={()=>{ if (item !== tab) activate(item.id); }}>
            <FileBox /><span title={item.doc.name}>{item.doc.name}</span>
            {modified(item) && <em title={t('Unsaved changes')}>●</em>}
          </button>
          <button title={item===tab?t('Close structure'):t('Close tab')+' · '+item.doc.name}
            aria-label={t('Close tab')+' '+item.doc.name} onClick={()=>void close(item)}><X /></button>
        </div>)}
      </div>
      <button title={t('New tab')} aria-label={t('New tab')} onClick={()=>{setMode('select');activate('');}}><Plus /></button>
      <b className="divider" />
      {!tab.field && <><button title={t('Show explorer')} aria-pressed={explorer} onClick={()=>change({explorer:!explorer})}><PanelLeft /></button>
      <button title={t('Show inspector')} aria-pressed={inspector} onClick={()=>change({inspector:!inspector})}><PanelRight /></button></>}
      <button disabled={empty} className="primary" onClick={() => void png()}><ImageDown />{t('Export PNG')}</button>
    </div>

    {recoveryError && <div className="recovery-error" role="alert">{recoveryError}</div>}
    <div className="workarea" ref={tools.area} style={tools.padding}>
    {tabs.map(item=>item.field&&<FieldTab key={item.id} id={item.id} inputs={item.field} active={tab===item} close={()=>void close(item)}/>)}
    {tab.field?null:empty && mode !== 'draw' ? <div className="home-layout">
      {project.hasFolder && explorer && <aside className="home-folder">{project.tree}</aside>}
      <div className="welcome">
      <div className="start">
        <img className="logo" src={light ? '/acoord.svg' : '/acoord-white.svg'} alt="" draggable={false} />
        <h1>ACoord Desktop</h1>
        {pending.map(entry => <div className="recovery" key={entry.key}>
          <span title={entry.name}>{t('Unsaved · ')}{entry.name}</span>
          <button onClick={() => resolveSnapshot(entry, true)}>{t('Recover')}</button>
          <button onClick={() => resolveSnapshot(entry, false)}>{t('Discard')}</button>
        </div>)}
        <p>{language==='zh'?'拖入结构、格点或轨迹文件':'Drop structures, fields or trajectories here'}</p>
        <button className="primary" onClick={() => void load()}><FolderOpen />{language==='zh'?'打开文件':'Open file'} <kbd>Ctrl O</kbd></button>
        <small>{'CIF · POSCAR · CHGCAR · Cube · XSF · XDATCAR'}</small>
        <h3>{t('Create a structure')}</h3>
        <div className="starters">
          <button onClick={()=>setMode('draw')}><PenTool />{t('Draw')}</button>
          <button onClick={() => setAction('Build crystal')}><Boxes />{t('Build crystal')}</button>
          <button onClick={() => setAction('Add atom')}><Atom />{t('Add atom')}</button>
          <button onClick={() => setAction('Carbon nanotube')}><Cylinder />{t('Carbon nanotube')}</button>
        </div>
      {project.recent}
      </div>
    </div></div> : <>
    <div className="layout" style={{gridTemplateColumns:columns}}>
      {explorer && !hideLeft && <><AtomList selection={tab.selection} selectMany={selectMany} structure={structure} selected={selected} select={select} key={tab.id} tree={project.tree} context={viewMenu} />
        {grip('left',t('Resize explorer'))}</>}
      <div className="stage" onContextMenu={live ? event=>event.preventDefault() : viewMenu}>
        <MultiView onStyle={vesta=>patch({display:{...(tab.display??defaultDisplay),vesta:vesta??undefined}})}
          positions={valid?.positions} documents={documents} layout={viewLayout} sync={sync} display={tab.display??defaultDisplay}
          selection={tab.selection} mode={action||tab.frames?'select':mode} guide={guide} live={live}
          references={live ? [] : layers.filter(layer=>layer.opacity>0)}
          commit={next=>{if(!tab.frames)commitDirect(next,tab.selection);}} report={report}
          dragging={value=>{dragging.current=value;}} drawing={(id,point)=>drawing.current?.pick(id,point)}
          onSelectMany={live ? ()=>{} : selectMany} onContext={(x,y) => !tab.frames && !live && setPopup({x,y,selection:true,items:[]})}
          viewKey={live && preview && guide?.kind!=='slab' ? previewKey : tab.recovery}
          structure={guide?.kind==='slab' ? structure : preview ?? structure} selectedId={selected}
          onSelect={live ? ()=>{} : select} documentId={version}
          background={light ? '#e8edf4' : '#0c111b'} showBonds={bonds} showPeriodic={periodic} showCell={showCell || guide?.kind==='slab'} ref={viewport} />
        {tab.frames&& <div className="direct-tools" role="toolbar" aria-label="Trajectory">
          <button onClick={()=>setPlaying(!playing)}>{playing?'Ⅱ':'▶'}</button>
          <input type="range" min="0" max={tab.frames.length-1} value={tab.frame??0} onChange={e=>{setPlaying(false);void frame(+e.target.value);}}/>
          {(tab.frame??0)+1} / {tab.frames.length}
          <button onClick={()=>workspace.commit({name:name+'.xyz',structure},null,true,true)}>{language==='zh'?'提取当前帧':'Extract frame'}</button>
        </div>}
        {!tab.frames&&!action && <>
          <div className="direct-tools" role="toolbar" aria-label={t('Viewport tools')}>
            {directTools.map(([tool,label,Icon])=><button key={tool} aria-pressed={mode===tool}
              aria-label={t(label)} title={t(label)} onClick={()=>chooseTool(tool)}><Icon /></button>)}
          </div>
          {mode==='draw' && <Drawing ref={drawing} structure={structure} selection={tab.selection}
            others={others} commit={commitDirect} report={report} />}
          {mode==='overlay' && <References layers={layers} change={overlays=>patch({overlays})}/>}
          {mode==='measure' && <div className="tool-help">{t('Pick 2–4 atoms in order')}</div>}
          {mode==='move' && !selected && <div className="tool-help">{t('Pick atoms to move')}</div>}
          {mode==='rotate' && tab.selection.length<2 && <div className="tool-help">{t('Pick at least two atoms to rotate')}</div>}
        </>}
        <div className="tools">
          <button aria-pressed={mode==='select'} disabled={live} title={t('Clear selection')} onClick={() => {setMode('select');select(null);}}><MousePointer2 />{t('Select')}</button>
          <b className="divider" />
          {(['a', 'b', 'c'] as const).map(axis => <button key={axis} title={t('View along ' + axis)} onClick={() => viewport.current?.axis(axis)}>{axis}</button>)}
          <b className="divider" />
          <button title={t('Fit structure')} onClick={() => viewport.current?.fit()}><Maximize />{t('Fit')}</button>
        </div>

      </div>
      {inspector && !hideRight && grip('right',t('Resize inspector'))}
      <aside hidden={!inspector || hideRight} className="right">
        <div className="pane-title"><Cuboid />{t('Inspector')}</div>
        {!tab.frames && <Selection ref={groupTools} structure={structure} selection={tab.selection} selectMany={selectMany}
          apply={apply} report={report} open={tools.open} clipboard={clipboard} setClipboard={setClipboard} t={t} />}
        {atom && tab.selection.length === 1 && <section>
          <h3>{t('Selected atom')} <button aria-label={t('Deselect')} onClick={() => select(null)}><X /></button></h3>
          <div className="row"><strong><i style={{ background: atom.color }} />{atom.element}</strong>
            <button hidden={!!tab.frames} onClick={() => setAction('Edit atom')}><Pencil />{t('Edit')}</button>
            <button hidden={!!tab.frames} title={t('Delete atom')} disabled={structure.atoms.length < 2} onClick={() => apply(deleteAtom(structure, atom.id))}><Trash2 /></button></div>
          <div className="values">{atom.getPosition().map((v, i) => <span key={i}>{'XYZ'[i]}<b>{v.toFixed(4)}</b></span>)}</div>
        </section>}
        <section hidden={!!tab.frames} className="build">
          <h3>{t('Build')}</h3>
          {actions.map(([label, Icon]) => <button key={label} onClick={() => setAction(label)} disabled={!canBuild(label)}>
            <Icon />{t(label)}<ChevronRight />
          </button>)}
        </section>
        {cell && <section>
          <h3>{t('Unit cell')} <button hidden={!!tab.frames} title={t('Edit lattice')} onClick={() => setAction('Lattice parameters')}><Pencil /></button></h3>
          <div className="values">{cell.getParameters().map((v, i) =>
            <span key={i}>{'abcαβγ'[i]}<b>{v.toFixed(i < 3 ? 3 : 2)}{i < 3 ? '' : '°'}</b></span>)}</div>
          <div className="row volume">{t('Volume')} <b>{cell.getVolume().toFixed(2)} Å³</b></div>
        </section>}
        <section>
          <h3>{t('Display')}</h3>
          <button onClick={()=>tools.open('Display style')}><SlidersHorizontal/>{t('Display style')}</button>
          <label className="switch">{t('Bonds')}<input type="checkbox" checked={bonds} onChange={() => patch({bonds:!bonds})} /></label>
          {cell && bonds && !tab.display?.vesta && <label className="switch">{t('Boundary bonds')}<input type="checkbox" checked={periodic} onChange={() => patch({periodic:!periodic})} /></label>}
          {cell && <label className="switch">{t('Unit cell')}<input type="checkbox" checked={showCell} onChange={() => patch({showCell:!showCell})} /></label>}
        </section>
      </aside>
    </div>
    <BottomPanel key={tab.id + dockVersion} structure={structure} selected={selected} select={select} apply={apply} report={report}
      panel={tab.frames?null:panel} setPanel={value=>change({panel:value})} t={t} />
    <footer className="status"><span><Expand />{t(cell ? 'Periodic' : 'Molecule')}</span>{structure.atoms.length} {t('atoms')} <b className="divider" />{structure.bonds.length} {t('bonds')}
      {tab.selection.length > 0 && <span>{tab.selection.length} {t('selected')}</span>}
      <small>{t('Left selects · Shift/Ctrl adds')} · {t('Alt+left pans · Shift+right rotates · Shift+Alt+right moves atoms')}</small><span>Å</span>
    </footer>
    </>}
    {tools.entries.map(entry=>{
      const owner = entry.owner===tab.id ? tab : tabs.find(item=>item.id===entry.owner);
      if (!owner) return null;
      const {tool,key,generation} = entry;
      const source = owner.doc.structure;
      const history = [...owner.past,owner.doc,...owner.future];
      return <ToolWindow key={key} entry={entry} manager={tools} name={owner.doc.name} revision={owner.revision}>
        {tool==='Display style' ? <Display structure={source} selection={owner.selection} settings={owner.display??defaultDisplay}
          onChange={display=>patch({display})}/> :
          tool==='History' ? <div className="history-list">{history.map((item,index)=>
            <button key={index} aria-pressed={index===owner.past.length} onClick={()=>{
              if (index!==owner.past.length) patch({doc:item,past:history.slice(0,index),future:history.slice(index+1),selected:null});
            }}>#{index+1} · {item.name}<small>{item.structure.atoms.length} {t('atoms')}</small></button>)}</div> :
          tool==='Coordinate window' ? <CoordinateTool owner={owner} close={()=>tools.remove(key)} select={select} apply={apply} report={report}/> :
          tool==='Move selection' || tool==='Rotate selection' || tool==='Measure' || tool==='Select by condition' || tool==='Paste atoms' ?
            <Selection structure={source} selection={owner.selection} selectMany={selectMany} apply={apply} report={report}
              open={tools.open} clipboard={clipboard} setClipboard={setClipboard} t={t}
              editor={{tool,token:entry===geometry?token:'',publish,close:()=>tools.remove(key)}}/> :
          <Builder key={generation+(['Edit atom','Crystal symmetry','Lattice parameters'].includes(tool)?'.'+owner.revision:'')}
            action={tool} active={entry===geometry} token={entry===geometry?token:''} publish={publish}
            reset={()=>tools.update(entry,{generation:generation+1})}
            selection={owner.selection} others={owner===tab?others:[]} name={owner.doc.name}
            selected={entry.atom} structure={source} apply={applyBuilder} save={save} cancel={()=>tools.remove(key)}/>}
      </ToolWindow>;
    })}
    </div>
    {notice && <div className="notice" role="alert">{t(notice)}<button aria-label={t('Dismiss')} onClick={() => setNotice('')}><X /></button></div>}
    {popup && <CommandList popup={popup.selection && commands.Edit && commands.Build ? {...popup,items:[...commands.Edit.slice(2),commands.Build[1],commands.View[2],...commands.View.filter(item=>item.name==='Display style'),...commands.Analyze]} : popup}
      t={t} dismiss={()=>setPopup(null)} />}
    {palette && <Palette commands={all.filter(c=>c.name!=='Command palette')} t={t} dismiss={()=>setPalette(false)} />}
    {saving && <Builder action="Save as" selection={tab.selection} others={others} name={name} selected={selected}
      structure={structure} apply={apply} save={save} cancel={()=>setSaving(false)} />}
  </main>
  {job && <div className="parse-progress" role="status">{t('Opening structure…')}
    <button autoFocus onClick={() => job.abort()}>{t('Cancel')}</button>
  </div>}</>;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(isNativeWindow() ? <NativeWindow/> : <App />);
