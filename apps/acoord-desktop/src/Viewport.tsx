import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, Ref } from 'react';
import { prepareStructure } from 'acoord-core';
import { resolveMouseEdit } from 'acoord-core/mouseEdit.js';
import { drawBond } from 'acoord-core/drawing.js';
import { bindMouse, createRenderer, type MouseHost } from 'acoord-3d';
import type { RendererApi } from 'acoord-3d';
import { RenderMessageBuilder } from 'acoord-core';
import type { Structure } from 'acoord-core';
import { applyDisplay, defaultDisplay, displayColor, styleDisplay, type DisplaySettings } from './Display.js';
import { Measurement, annotatePng } from './Measurement.js';
import { Gizmo } from './Gizmo.js';
import { Sites, type Guide } from './Sites.js';
import { ReferenceLayer, type Reference } from './References.js';
import type { Triple } from 'acoord-core/builders';
import type * as THREE from 'three';

export interface ViewportHandle {
  mouseAction(action:'pivot'|'settings'):void;
  fit(): void;
  axis(value: 'a' | 'b' | 'c'): void;
  exportPng(): Promise<string>;
  rememberView(key: object): void;
}

export type Mode = 'select' | 'move' | 'rotate' | 'draw' | 'measure' | 'overlay';

export interface ViewportProps {
  readOnly?:boolean;
  positions?:Map<string,Triple>;
  display?: DisplaySettings;
  onStyle?(options: DisplaySettings['vesta'] | null): void;
  initialAxis?: 'a' | 'b' | 'c';
  onViewChange?(engine: RendererApi): void;
  onReady?(engine: RendererApi | null): void;
  mode: Mode;
  guide: Guide | null;
  live: boolean;
  references: Reference[];
  drawing(id:string|null, position:Triple):void;
  commit(next:Structure):void;
  report(e:unknown):void;
  dragging(value:boolean):void;
  structure: Structure;
  selectedId: string | null;
  selection: string[];
  onSelectMany(ids: string[]): void;
  onContext(x: number, y: number): void;
  onSelect(id: string | null): void;
  documentId: number;
  viewKey: object;
  background: string;
  showBonds: boolean;
  showPeriodic: boolean;
  showCell: boolean;
  ref: Ref<ViewportHandle>;
}

interface SavedView {
  position: THREE.Vector3;
  target?: THREE.Vector3;
  up: THREE.Vector3;
  zoom: number;
}

const savedViews = new WeakMap<object, SavedView>();

function saveView(instance: RendererApi, key: object): void {
  const camera = instance.getCamera() as THREE.OrthographicCamera;
  savedViews.set(key, {
    position: camera.position.clone(),
    target: instance.getCameraTarget?.()?.clone(),
    up: camera.up.clone(),
    zoom: camera.zoom,
  });
}

function restoreView(instance: RendererApi, view: SavedView): void {
  const camera = instance.getCamera() as THREE.OrthographicCamera;
  instance.getDisplayStore().viewZoom = view.zoom;
  instance.fitCamera();
  const target = instance.getCameraTarget?.();
  if (!target || !view.target) return;
  target.copy(view.target);
  camera.position.copy(view.position);
  camera.up.copy(view.up);
  camera.lookAt(target);
  camera.zoom = view.zoom;
  camera.updateProjectionMatrix();
  instance.markDirty();
}

function fitDocument(instance: RendererApi, corners?: Triple[], layers: Reference[] = []): void {
  const camera = instance.getCamera() as THREE.OrthographicCamera;
  const display = instance.getDisplayStore();
  display.viewZoom = 1;
  instance.snapCameraToAxis('c');
  instance.fitCamera();
  if (!corners?.length && !layers.length) {
    // Leave room around the first site for placing a second atom and a fragment.
    if (instance.getAtomTargets().size <= 1) {
      display.viewZoom = Math.min(camera.right,camera.top) / 4;
      camera.zoom = display.viewZoom;
      camera.updateProjectionMatrix();
      instance.markDirty();
    }
    return;
  }
  if (corners?.length) {
    instance.rotateCameraBy('rotateLeft', 26);
    instance.rotateCameraBy('tiltDown', 19);
  }

  fitExtent(instance,corners,layers);
}

function fitExtent(instance:RendererApi,corners?:Triple[],layers:Reference[]=[]):void {
  const camera = instance.getCamera() as THREE.OrthographicCamera;
  const display = instance.getDisplayStore();
  // Fit projected spheres and cell corners against the shorter viewport side.
  // The engine centers its controls on the atom bounds, which may be off-cell.
  camera.updateMatrixWorld();
  const point = camera.position.clone();
  let extent = 0;
  function include(position: THREE.Vector3, radius: number): void {
    point.copy(position).applyMatrix4(camera.matrixWorldInverse);
    extent = Math.max(extent, Math.abs(point.x) + radius, Math.abs(point.y) + radius);
  }
  for (const target of instance.getPickTargets?.() ?? instance.getAtomTargets().values()) include(target.position, target.radius);
  const corner = point.clone();
  for (const layer of layers) {
    for (const atom of layer.structure.atoms) {
      include(corner.fromArray(atom.getPosition()).multiplyScalar(instance.getScale()),atom.radius*(instance.getSizeScale?.() ?? 1));
    }
  }
  for (const xyz of corners ?? []) include(corner.fromArray(xyz).multiplyScalar(instance.getScale()), 0);
  if (extent > 0) {
    display.viewZoom = Math.min(camera.right, camera.top) / (extent * 1.3);
    camera.zoom = display.viewZoom;
    camera.updateProjectionMatrix();
    instance.markDirty();
  }
}

/** Hosts the shared renderer for the active desktop document. */
export function Viewport({
  mode, guide, live, references, drawing, commit, report, dragging, selectedId,
  readOnly, positions, onStyle, display = defaultDisplay, initialAxis, onViewChange, onReady,
  structure, selection, onSelectMany, onSelect, onContext, documentId, viewKey, background, showBonds, showPeriodic, showCell, ref,
}: ViewportProps): JSX.Element {
  const callbacks = useRef({ onReady, onViewChange });
  callbacks.current = { onReady, onViewChange };
  const [frame, refresh] = useState(0);
  const [size, setSize] = useState({width:0,height:0});
  const [moving, setMoving] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<RendererApi | null>(null);
  const fittedDocument = useRef<number | null>(null);
  const currentKey = useRef<object | null>(null);
  const previousRange = useRef('0,0,0');
  const cellCorners = useRef<[number, number, number][] | undefined>(undefined);
  const press = useRef<{ x: number; y: number } | null>(null);

  const highlighted = useRef(new Set<string>());
  const [error, setError] = useState('');

  const moved=useRef<string[]>([]);
  const restore=():void=>{
    const engine=renderer.current;
    if(!engine||!moved.current.length)return;
    const point=engine.getCamera().position.clone();
    for(const id of moved.current){
      const original=structure.getAtom(id);
      if(original)engine.updateAtomPosition(id,point.fromArray(original.getPosition()).multiplyScalar(engine.getScale()));
    }
    moved.current=[];
    dragging(false);
    engine.markDirty();
  };
  const mouse:MouseHost={
    setStyle:onStyle,
    enabled:()=>!live&&mode!=='draw',
    readOnly:()=>!!readOnly,
    selection:()=>selection,
    select:onSelectMany,
    pick:(id,toggle)=>{
      if(toggle){
        if(id)onSelectMany(selection.includes(id)?selection.filter(value=>value!==id):[...selection,id]);
      }else if(mode==='measure'){
        onSelectMany(!id?[]:selection.includes(id)||selection.length===4?[id]:[...selection,id]);
      }else onSelect(id);
    },
    context:onContext,
    cancel:restore,
    edit:(edit,finish)=>{
      const engine=renderer.current;
      if(!engine||readOnly||live)return;
      try {
        const updates=resolveMouseEdit(structure,edit);
        if(finish){
          restore();
          const next=structure.clone();
          for(const [id,xyz] of updates)next.getAtom(id)?.setPosition(...xyz);
          commit(prepareStructure(next));
          onSelectMany(edit.ids);
        }else{
          dragging(true);
          moved.current=[...updates.keys()];
          const point=engine.getCamera().position.clone();
          for(const [id,xyz] of updates)engine.updateAtomPosition(id,point.fromArray(xyz).multiplyScalar(engine.getScale()));
          engine.markDirty();
        }
      }catch(error){restore();if(finish)report(error);}
    },
    bond:(a,b,remove)=>{
      if(readOnly||live||structure.hasBond(a,b)!==remove)return;
      try{commit(drawBond(structure,a,b));}catch(error){report(error);}
    },
  };
  const currentMouse=useRef(mouse);
  currentMouse.current=mouse;
  useLayoutEffect(()=>{
    canvas.current?.dispatchEvent(new Event('acoord-refresh'));
    return restore;
  },[structure,selection,live,readOnly,mode]);

  useImperativeHandle(ref, () => ({
    mouseAction:action=>{canvas.current?.dispatchEvent(new Event('acoord-'+action));},
    fit: () => {
      if (renderer.current) fitDocument(renderer.current, cellCorners.current, references);
    },
    axis: value => renderer.current?.snapCameraToAxis(value),
    rememberView: key => { if (renderer.current) saveView(renderer.current,key); },
    exportPng: async () => {
      const image = renderer.current?.exportHighResolutionImage({ scale: 2 });
      if (!image) throw new Error('Unable to render the PNG image.');
      return svg.current ? annotatePng(image.dataUrl,svg.current) : image.dataUrl;
    },
  }), [references]);

  useLayoutEffect(() => {
    if (!canvas.current) return;
    let failed = false;
    const instance = createRenderer({
      canvas: canvas.current,
      onError(message) {
        failed = true;
        setError(message);
      },
    });
    const wrap = canvas.current.parentElement;
    const resize = new ResizeObserver(([entry])=>{
      const { width,height } = entry.contentRect;
      setSize({width,height});
    });
    if (wrap) resize.observe(wrap);
    if (!failed) {
      renderer.current = instance;
      callbacks.current.onReady?.(instance);
      instance.addOnCameraMove(() => {
        refresh(value=>value+1);
        instance.getDisplayStore().viewZoom = (instance.getCamera() as THREE.OrthographicCamera).zoom;
        callbacks.current.onViewChange?.(instance);
      });
    }
    const element=canvas.current;
    const attach=():undefined|(()=>void)=>failed?undefined:bindMouse(element,instance,{
      setStyle:options=>currentMouse.current.setStyle?.(options),
      enabled:()=>currentMouse.current.enabled(),
      readOnly:()=>!!currentMouse.current.readOnly?.(),
      selection:()=>currentMouse.current.selection(),
      select:ids=>currentMouse.current.select(ids),
      pick:(id,toggle)=>currentMouse.current.pick?.(id,toggle),
      edit:(edit,finish)=>currentMouse.current.edit(edit,finish),
      cancel:()=>currentMouse.current.cancel(),
      bond:(a,b,remove)=>currentMouse.current.bond?.(a,b,remove),
      context:(x,y)=>currentMouse.current.context?.(x,y),
    });
    let detach=attach();
    const languageObserver=new MutationObserver(()=>{detach?.();detach=attach();});
    languageObserver.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    return () => {
      languageObserver.disconnect();
      detach?.();
      if (currentKey.current && renderer.current) saveView(renderer.current, currentKey.current);
      currentKey.current = null;
      callbacks.current.onReady?.(null);
      renderer.current = null;
      fittedDocument.current = null;
      resize.disconnect();
      instance.dispose();
    };
  }, []);

  useLayoutEffect(() => {
    const display = renderer.current?.getDisplayStore();
    if (!display) return;
    display.backgroundColor = background;
    display.unitCellColor = background === '#0c111b' ? '#62839e' : '#627691';
    display.unitCellThickness = 0.65;
    renderer.current?.updateDisplaySettings();
  }, [background]);

  useLayoutEffect(() => {
    const instance = renderer.current;
    if (!instance) return;
    const switching = currentKey.current !== viewKey;
    if (switching && currentKey.current) saveView(instance, currentKey.current);
    const builder = new RenderMessageBuilder(structure);
    builder.setShowUnitCell(showCell);
    const { data } = builder.getRenderMessage(true);
    const styled = styleDisplay(instance, structure, data, display, showBonds, showPeriodic);
    instance.renderStructure(data);
    cellCorners.current = data.unitCell?.corners;
    const range = styled && !data.vesta ? display.range : defaultDisplay.range;
    const rangeKey = data.vesta ? data.vesta.options.boundary + data.vesta.options.style : range.join(',');
    const unit = structure.unitCell;
    if (unit && range.some(Boolean)) {
      const [a,b,c] = range;
      const bounds:Triple[] = [];
      for (const x of [-a,1+a]) for (const y of [-b,1+b]) for (const z of [-c,1+c]) {
        bounds.push(unit.fractionalToCartesian(x,y,z));
      }
      cellCorners.current = bounds;
    }
    const view = switching ? savedViews.get(viewKey) : undefined;
    if (view) restoreView(instance, view);
    else if (switching || fittedDocument.current !== documentId) {
      fitDocument(instance, cellCorners.current);
      if (initialAxis) instance.snapCameraToAxis(initialAxis);
    } else if (unit && rangeKey!==previousRange.current) {
      fitExtent(instance,cellCorners.current,references);
    }
    previousRange.current = rangeKey;
    currentKey.current = viewKey;
    fittedDocument.current = documentId;
    return applyDisplay(instance, structure, styled === false ? defaultDisplay : display, selection);
  }, [structure, documentId, viewKey, showBonds, showPeriodic, showCell, display]);

  useLayoutEffect(() => {
    const instance = renderer.current;
    if (!instance) return;
    highlighted.current = new Set();
    return () => {
      for (const id of highlighted.current) {
        const atom = structure.getAtom(id);
        if (atom) instance.updateAtomSelection(id, displayColor(atom, display), false);
      }
    };
  }, [structure, documentId, viewKey, showBonds, showPeriodic, showCell, display]);

  useLayoutEffect(() => {
    const instance = renderer.current;
    if (!instance) return;
    const next = new Set(selection);
    for (const id of highlighted.current) {
      const atom = structure.getAtom(id);
      if (atom && !next.has(id)) instance.updateAtomSelection(id, displayColor(atom, display), false);
    }
    for (const id of next) {
      const atom = structure.getAtom(id);
      if (atom && !highlighted.current.has(id)) instance.updateAtomSelection(id, displayColor(atom, display), true);
    }
    highlighted.current = next;
  }, [structure, selection, documentId, viewKey, showBonds, showPeriodic, showCell, display]);

  useLayoutEffect(()=>{
    const engine = renderer.current;
    if (!engine || !positions) return;
    const point = engine.getCamera().position.clone();
    const update = (reset:boolean):void => {
      for (const [id,position] of positions) {
        const xyz = reset ? structure.getAtom(id)?.getPosition() : position;
        if (xyz) engine.updateAtomPosition(id,point.fromArray(xyz).multiplyScalar(engine.getScale()));
      }
      engine.markDirty();
    };
    update(false);
    return ()=>update(true);
  },[positions,structure,documentId,viewKey,showBonds,showPeriodic,showCell,display]);

  const previewDrag = (next: Map<string,Triple> | null):void => {
    const engine = renderer.current;
    if (!engine) return;
    dragging(!!next);
    setMoving(!!next);
    const point = engine.getCamera().position.clone();
    for (const id of selection) {
      const position = next?.get(id) ?? structure.getAtom(id)?.getPosition();
      if (position) engine.updateAtomPosition(id,point.fromArray(position).multiplyScalar(engine.getScale()));
    }
    engine.markDirty();
  };
  const engine = renderer.current;
  return (
    <div className="canvas-wrap" style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <canvas
        ref={canvas}
        aria-label="3D structure"
        style={{ display: 'block' }}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
        onPointerDown={event => {
          press.current = mode==='draw'&&event.isPrimary
            ? {x:event.clientX,y:event.clientY}:null;
        }}
        onPointerCancel={()=>{press.current=null;}}
        onPointerUp={event=>{
          const start=press.current;
          press.current=null;
          const instance=renderer.current;
          if(mode!=='draw'||!start||!instance||Math.hypot(event.clientX-start.x,event.clientY-start.y)>4)return;
          const rect=event.currentTarget.getBoundingClientRect();
          const mouse = instance.getMouse();
          mouse.set(
            2 * (event.clientX - rect.left) / rect.width - 1,
            1 - 2 * (event.clientY - rect.top) / rect.height,
          );
          const raycaster = instance.getRaycaster();
          raycaster.setFromCamera(mouse, instance.getCamera());
          const id = instance.pickAtom(raycaster)?.id ?? null;
          if (event.button === 2) {
            if (id && !selection.includes(id)) onSelect(id);
          } else if (mode === 'draw') {
            const center = (selectedId && instance.getAtomTargets().get(selectedId)?.position) || instance.getCameraTarget?.();
            const normal = instance.getCamera().getWorldDirection(instance.getCamera().position.clone());
            const plane = instance.getDragPlane().setFromNormalAndCoplanarPoint(normal,center ?? normal.clone().setScalar(0));
            const point = raycaster.ray.intersectPlane(plane,normal.clone());
            if (point) drawing(id,point.divideScalar(instance.getScale()).toArray());
          }
          if (event.button === 2) onContext(event.clientX, event.clientY);
        }}
      />
      {engine && frame > 0 && size.width>0 && <>
        {references.map(layer=><ReferenceLayer key={layer.id} layer={layer} renderer={engine}
          active={structure} bonds={showBonds} periodic={showPeriodic} cell={showCell} />)}
        <svg ref={svg} className="projection" width={size.width} height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`} style={{position:'absolute',inset:0,pointerEvents:'none'}}>
          {!live && !moving && mode !== 'draw' && <Measurement {...size} structure={structure} selection={selection} renderer={engine}/>}
          {guide && <Sites {...size} guide={guide} renderer={engine}/>}
          {(mode==='move' || mode==='rotate') && <Gizmo {...size} mode={mode}
            renderer={engine} structure={structure} selection={selection} preview={previewDrag} commit={commit} report={report}/>}
        </svg>
      </>}
      {error && <p role="alert" style={{ position: 'absolute', inset: 16 }}>{error}</p>}
    </div>
  );
}
