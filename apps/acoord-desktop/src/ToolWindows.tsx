import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, JSX, PointerEvent, ReactNode } from 'react';
import { ChevronDown, ChevronUp, Dock, Pin, PanelsTopLeft, X } from 'lucide-react';
import type { SelectionTool } from './Selection.js';
import type { Action } from './Builder.js';
import type { Tab } from './workspace.js';
import { addTranslations, useLanguage } from './i18n.js';
import './toolWindows.css';

addTranslations({
  Window:'窗口','Display style':'显示样式','Coordinate window':'坐标窗口',History:'历史记录',
  'Dock left':'停靠左侧','Dock right':'停靠右侧','Dock top':'停靠顶部','Dock bottom':'停靠底部',
  Float:'浮动',Dock:'停靠',Collapse:'折叠',Expand:'展开',Pin:'置顶','Close tool':'关闭工具',
  'Close tools':'关闭所有工具','Reset tool':'重置参数','Live preview':'实时预览',
  'Detach coordinates':'独立坐标窗口','Detach viewport':'独立三维窗口',
  'Single view':'单视图','Side by side':'左右分屏','Stacked views':'上下分屏','Four views':'四视图',
  'Link cameras':'同步相机','Modeling layout':'建模布局','Analysis layout':'分析布局',
  'Surface layout':'表面布局','Presentation layout':'展示布局','Current document':'当前文档',
  'Open as new document':'新建结果文档','Preview only':'仅预览','Apply and continue':'应用并继续',
  'Preview paused':'预览已暂停','Atom no longer exists.':'原子已不存在。',
});

const docks = ['float','right','left','top','bottom'] as const;
type DockSide = typeof docks[number];
type Tool = SelectionTool | Exclude<Action,'Save as'> | 'Display style' | 'Coordinate window' | 'History';
interface Placement {
  x:number; y:number; width:number; height:number; dock:DockSide; pinned:boolean;
}
interface Entry extends Placement {
  owner:string; tool:Tool; key:string; generation:number; collapsed:boolean; atom:string|null;
}
const storage = 'acoord.desktop.windows.v1';

function placement(tool:Tool):Placement {
  const wide = tool === 'Coordinate window';
  const width = wide ? 650 : 366;
  const initial:Placement = {x:window.innerWidth-width-22, y:18, width, height:wide?360:570,
    pinned:false, dock:wide?'bottom':tool==='History'?'left':'right'};
  try {
    const value = JSON.parse(localStorage.getItem(storage) ?? '{}')[tool];
    if (value && docks.includes(value.dock) && [value.x,value.y,value.width,value.height].every(Number.isFinite)) {
      return {...initial,x:value.x,y:value.y,width:value.width,height:value.height,dock:value.dock,pinned:value.pinned===true};
    }
  } catch { /* Use defaults when browser storage is inaccessible. */ }
  return initial;
}

function remember(tool:Tool,{x,y,width,height,dock,pinned}:Placement):void {
  try {
    const old = JSON.parse(localStorage.getItem(storage) ?? '{}');
    localStorage.setItem(storage,JSON.stringify({...old,[tool]:{x,y,width,height,dock,pinned}}));
  } catch { /* Changes remain active for this session. */ }
}

function clamp(value:number, min:number, max:number):number {
  return Math.min(max, Math.max(min,value));
}

/** Keep forms mounted across document and dock changes. Only visible tools can own a preview. */
export function useTools(tab:Tab,tabs:Tab[]):Manager {
  const [entries,setEntries] = useState<Entry[]>([]);
  const area = useRef<HTMLDivElement>(null);
  const [size,setSize] = useState({width:innerWidth,height:innerHeight-84});
  useLayoutEffect(()=>{
    const node = area.current;
    if (!node) return;
    const observer = new ResizeObserver(()=>setSize({width:node.clientWidth,height:node.clientHeight}));
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);
  const owners = tabs.map(item=>item.id).join(',');
  useEffect(()=>{
    setEntries(items=>items.filter(item=>tabs.some(doc=>doc.id===item.owner) || item.owner===tab.id));
  },[owners,tab.id]);

  const remove = (key:string):void => setEntries(items=>items.filter(item=>item.key!==key));
  const closeAll = ():void => setEntries(items=>items.filter(item=>item.owner!==tab.id));
  const reset = ():void => {
    try { localStorage.removeItem(storage); } catch { /* Session only. */ }
    setEntries([]);
  };
  const update = (entry:Entry,patch:Partial<Entry>,save=false):void => {
    if (save) remember(entry.tool,{...entry,...patch});
    setEntries(items=>items.map(item=>item.key===entry.key?{...item,...patch}:item));
  };
  const focus = (entry:Entry,expand=false):void => setEntries(items=>{
    const current = items.find(item=>item.key===entry.key);
    if (!current || (items.at(-1)===current && !(expand && current.collapsed))) return items;
    return [...items.filter(item=>item!==current),expand?{...current,collapsed:false}:current];
  });
  const current = entries.filter(item=>item.owner===tab.id);
  const open = (tool:Tool):void => {
    const existing = current.find(item=>item.tool===tool);
    if (existing) {
      if (tool==='Edit atom' && existing.atom!==tab.selected) {
        update(existing,{atom:tab.selected,generation:existing.generation+1});
      }
      focus(existing,true);
      return;
    }
    const entry = {...placement(tool),owner:tab.id,tool,key:tab.id+tool,generation:0,collapsed:false,atom:tab.selected};
    setEntries(items=>[...items,entry]);
  };
  const visible = current.filter((item,index)=>item.dock==='float' || !current.slice(index+1).some(next=>next.dock===item.dock));
  const geometry = visible.filter(item=>!item.collapsed && !['Display style','Coordinate window','History','Select by condition','Measure','Paste atoms'].includes(item.tool)).at(-1);
  const extent = (side:DockSide):number => {
    const item = visible.find(item=>item.dock===side);
    if (!item) return 0;
    if (side==='left'||side==='right') return item.collapsed?0:clamp(item.width,305,size.width*.40);
    return item.collapsed?42:clamp(item.height,156,size.height*.38);
  };
  const left = extent('left'),right = extent('right'),top = extent('top'),bottom = extent('bottom');
  const padding = {paddingLeft:left,paddingRight:right,paddingTop:top,paddingBottom:bottom};
  return {entries,current,visible,front:current.at(-1),geometry,area,size,padding,focus,remove,update,open,reset,closeAll};
}

interface Manager {
  entries:Entry[];
  current:Entry[];
  visible:Entry[];
  front?:Entry;
  geometry?:Entry;
  area:React.RefObject<HTMLDivElement|null>;
  size:{width:number;height:number};
  padding:{paddingTop:number;paddingBottom:number;paddingLeft:number;paddingRight:number};
  focus(entry:Entry,expand?:boolean):void;
  remove(key:string):void;
  update(entry:Entry,patch:Partial<Entry>,save?:boolean):void;
  open(tool:Tool):void;
  reset():void;
  closeAll():void;
}

/** Non-modal tool chrome with tabbed edge docks and bounded floating positions. */
export function ToolWindow({entry,manager:m,name,revision,children}:{
  entry:Entry; manager:Manager; name:string; revision:number; children:ReactNode;
}):JSX.Element {
  const {t} = useLanguage();
  const {dock,tool,key,pinned,collapsed} = entry;
  const floating = dock==='float';
  const [menu,setMenu] = useState(false);
  const [snap,setSnap] = useState<DockSide>('float');
  const group = m.current.filter(item=>item.dock===dock);
  const tabs = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    tabs.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[m.front===entry,group.length,dock]);
  const shown = m.visible.includes(entry);
  const active = m.front===entry;
  const {width:w,height:h} = m.size;
  const width = clamp(entry.width,305,w);
  const height = collapsed?42:clamp(entry.height,176,h);
  const x = clamp(entry.x,0,w-width),y = clamp(entry.y,0,h-height);
  const {paddingTop:top,paddingBottom:bottom,paddingLeft:left,paddingRight:right} = m.padding;
  const style:CSSProperties = floating ? {left:x,top:y,width,height,zIndex:10+(pinned?20:0)+m.current.indexOf(entry)}
    : dock==='left'||dock==='right' ? {[dock]:0,width:collapsed?305:dock==='left'?left:right,top,bottom:collapsed?undefined:bottom,height:collapsed?42:undefined}
    : {[dock]:0,height:dock==='top'?top:bottom,left:0,right:0};
  const drag = useRef<{clientX:number;clientY:number;x:number;y:number;w:number;h:number;resize:boolean}|null>(null);
  const place = (side:DockSide):void => {setMenu(false);m.update(entry,{dock:side,collapsed:false},true);};
  const start = (e:PointerEvent<HTMLElement>,resize:boolean):void => {
    if (e.button!==0 || (e.target as Element).closest('button')) return;
    const rect = e.currentTarget.parentElement?.getBoundingClientRect();
    const area = m.area.current?.getBoundingClientRect();
    if (!rect || !area) return;
    drag.current={clientX:e.clientX,clientY:e.clientY,x:floating?x:e.clientX-area.left-Math.min(width/2,e.clientX-rect.left),
      y:floating?y:rect.top-area.top,w:rect.width,h:rect.height,resize};
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e:PointerEvent<HTMLDivElement>):void => {
    const d = drag.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX-d.clientX,dy = e.clientY-d.clientY;
    if (d.resize) {
      m.update(entry,{
        width:dock==='bottom'||dock==='top'?entry.width:clamp(d.w+(dock==='right'?-dx:dx),305,floating?w-x:w*.4),
        height:dock==='left'||dock==='right'?entry.height:clamp(d.h+(dock==='bottom'?-dy:dy),176,floating?h-y:h*.38),
      });
    } else if (Math.abs(dx)+Math.abs(dy)>3) {
      const py = e.clientY-(m.area.current?.getBoundingClientRect().top??0);
      setSnap(e.clientX<24?'left':e.clientX>w-24?'right':py<20?'top':py>h-20?'bottom':'float');
      m.update(entry,{dock:'float',x:clamp(d.x+dx,0,w-width),y:clamp(d.y+dy,0,h-height)});
    }
  };
  const end = ():void => {
    if (!drag.current) return;
    if (snap!=='float') place(snap);
    else remember(tool,entry);
    setSnap('float');
    drag.current=null;
  };
  const toggle = ():void => place(floating?'right':'float');
  return <>
    {shown && snap!=='float' && <div className={'dock-target '+snap}/>}
    <div hidden={!shown} data-tool={tool} data-dock={dock} style={style}
      className={'tool-window'+(active?' focused':'')+(m.geometry===entry?' owns-preview':'')}
      onPointerDownCapture={()=>m.focus(entry)} onFocusCapture={()=>m.focus(entry)}
      onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget as Node|null)) setMenu(false);}}>
      <div className="tool-title" onPointerDown={e=>start(e,false)} onPointerMove={move} onLostPointerCapture={end}
        onDoubleClick={e=>{if (!(e.target as Element).closest('button')) toggle();}}>
        <div title={name}><b>{t(tool)}</b><small>{name} · r{revision}</small></div>
        {!collapsed && <button title={t('Dock')} aria-expanded={menu} onClick={()=>setMenu(!menu)}><Dock/></button>}
        <button title={t(floating?'Dock right':'Float')} onClick={toggle}><PanelsTopLeft/></button>
        {floating && <button title={t('Pin')} aria-pressed={pinned} onClick={()=>m.update(entry,{pinned:!pinned},true)}><Pin/></button>}
        <button title={t(collapsed?'Expand':'Collapse')} onClick={()=>m.update(entry,{collapsed:!collapsed})}>{collapsed?<ChevronDown/>:<ChevronUp/>}</button>
        <button title={t('Close tool')} onClick={()=>m.remove(key)}><X/></button>
      </div>
      {menu && !collapsed && <div className="dock-choices">{docks.map(side=><button key={side} aria-pressed={side===dock}
        onClick={()=>place(side)}>{t(side==='float'?'Float':'Dock '+side)}</button>)}</div>}
      {!floating && group.length>1 && !collapsed && <div ref={tabs} className="tool-group">
        {group.map(item=><button key={item.key} aria-pressed={item===entry} onClick={()=>m.focus(item,true)}>{t(item.tool)}</button>)}
      </div>}
      <div hidden={collapsed} className="tool-body">{children}</div>
      {!collapsed && <div className="tool-resize" onPointerDown={e=>start(e,true)} onPointerMove={move} onLostPointerCapture={end}/>}
    </div>
  </>;
}
