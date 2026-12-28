import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import * as THREE from 'three';
import type { RendererApi } from 'acoord-3d';
import { RenderMessageBuilder, type Structure } from 'acoord-core';
import { addTranslations, useLanguage } from './i18n.js';

addTranslations({
  'Overlay structures':'结构叠加', 'Open another document to compare.':'请打开另一份结构进行对照。',
  'Common Cartesian origin · read-only layers':'共用笛卡尔原点 · 只读参考层',
  'Opacity':'不透明度', 'Clear overlays':'清除叠加',
});

export interface Reference {
  id: string;
  name: string;
  structure: Structure;
  opacity: number;
  color: string;
}

/** Place the other documents in the active Cartesian coordinate frame. */
export function References({layers, change}: {
  layers: Reference[]; change(values: Record<string, number>): void;
}): JSX.Element {
  const { t } = useLanguage();
  const adjust = (id:string, opacity:number): void => {
    change(Object.fromEntries(layers.map(layer=>[layer.id, layer.id === id ? opacity : layer.opacity])));
  };
  return <div className="compare" role="group" aria-label={t('Overlay structures')}>
    <strong>{t('Overlay structures')}</strong>
    <p>{t(layers.length ? 'Common Cartesian origin · read-only layers' : 'Open another document to compare.')}</p>
    {layers.map(({id,name,color,opacity})=><div className="reference" key={id}>
      <label><input type="checkbox" checked={opacity>0} onChange={e=>adjust(id,e.target.checked ? 0.45 : 0)} />
        <i style={{background:color}} /><span title={name}>{name}</span></label>
      <input aria-label={t('Opacity')+' '+name} type="range" value={Math.round(opacity*100)} min="0" max="100"
        onChange={e=>adjust(id,e.target.valueAsNumber/100)} />
      <small>{Math.round(opacity*100)}%</small>
    </div>)}
    {layers.some(layer=>layer.opacity>0) && <button onClick={()=>change({})}>{t('Clear overlays')}</button>}
  </div>;
}

/** Keep GPU buffers independent from atom picking, editing and history. */
export function ReferenceLayer({layer, renderer, active, bonds, periodic, cell}: {
  layer:Reference; renderer:RendererApi; active:Structure; bonds:boolean; periodic:boolean; cell:boolean;
}): null {
  const { structure, color, opacity } = layer;
  const materials = useRef<THREE.Material[]>([]);
  useEffect(()=>{
    if (!renderer.attachReference) return;
    const group = new THREE.Group();
    const scale = renderer.getScale();
    const size = renderer.getSizeScale?.() ?? 1;
    const builder = new RenderMessageBuilder(structure);
    builder.setShowUnitCell(cell);
    const {data} = builder.getRenderMessage(true);
    const material = new THREE.MeshPhongMaterial({color, transparent:true, depthWrite:false});
    const lines = new THREE.LineBasicMaterial({color, transparent:true, depthWrite:false});
    materials.current = [material,lines];
    const spheres = new THREE.InstancedMesh(new THREE.SphereGeometry(1,16,12),material,data.atoms.length);
    const matrix = new THREE.Matrix4();
    const point = new THREE.Vector3();
    data.atoms.forEach((atom,i)=>{
      const radius = Math.max(0.12,atom.radius*size)*1.04;
      matrix.makeScale(radius,radius,radius).setPosition(point.fromArray(atom.position).multiplyScalar(scale));
      spheres.setMatrixAt(i,matrix);
    });
    group.add(spheres);
    const vertices: number[] = [];
    if (bonds) for (const bond of data.bonds) {
      if (!bond.periodicStub || periodic) vertices.push(...bond.start,...bond.end);
    }
    for (const edge of data.unitCell?.edges ?? []) vertices.push(...edge.start,...edge.end);
    const edges = new THREE.BufferGeometry();
    edges.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    const segments = new THREE.LineSegments(edges,lines);
    segments.scale.setScalar(scale);
    group.add(segments);
    const detach = renderer.attachReference(group);
    return ()=>{
      detach();
      edges.dispose();
      spheres.dispose();
      spheres.geometry.dispose();
      for (const m of materials.current) m.dispose();
      materials.current = [];
    };
  },[structure,renderer,active,color,bonds,periodic,cell]);
  useEffect(()=>{
    for (const m of materials.current) m.opacity = opacity;
    renderer.markDirty();
  },[opacity,structure,renderer,active,color,bonds,periodic,cell]);
  return null;
}
