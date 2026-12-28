import * as THREE from 'three';
import type { JSX } from 'react';
import type { RendererApi } from 'acoord-3d';
import type { Structure } from 'acoord-core';
import { measureSites } from 'acoord-core/selection.js';

/** Project a sampled 3D angle arc and its reference planes into the same camera as the atoms. */
export function Measurement({structure,selection,renderer,width,height}:{
  structure:Structure; selection:string[]; renderer:RendererApi; width:number; height:number;
}): JSX.Element | null {
  if (selection.length < 2 || selection.length > 4) return null;
  let value: number;
  try { value = measureSites(structure,selection); } catch { return null; }
  const camera = renderer.getCamera();
  camera.updateMatrixWorld();
  const project = (point:THREE.Vector3): THREE.Vector2 => {
    const v = point.clone().multiplyScalar(renderer.getScale()).project(camera);
    return new THREE.Vector2(width*(1+v.x)/2, height*(1-v.y)/2);
  };
  const points = selection.map(id=>new THREE.Vector3().fromArray(structure.getAtom(id)?.getPosition() ?? []));
  const [a,b,c,d] = points;
  const poly = (vertices:THREE.Vector3[]):string => vertices.map(point=>project(point).toArray().join(',')).join(' ');
  let label = project(a.clone().lerp(b,0.5));
  const arc: THREE.Vector3[] = [];
  if (c) {
    const center = d ? b.clone().lerp(c,0.5) : b;
    const start = a.clone().sub(b);
    const end = (d ?? c).clone().sub(d ? c : b);
    const normal = d ? c.clone().sub(b).normalize() : start.clone().cross(end).normalize();
    if (d) {
      start.projectOnPlane(normal);
      end.projectOnPlane(normal);
    }
    const radius = Math.min(start.length(),end.length()) * 0.58;
    if (normal.lengthSq() > 0 && radius>0) {
      start.setLength(radius);
      for (let step=0; step<=40; step++) {
        arc.push(start.clone().applyAxisAngle(normal, value * Math.PI / 180 * step/40).add(center));
      }
      label = project(arc[20]);
    } else label = project(center);
  }
  const text = value.toFixed(3) + (c ? '°' : ' Å');
  const x = Math.min(width-54,Math.max(54,label.x));
  const y = label.y < 100 ? label.y+30 : Math.min(label.y-23,height-20);
  return <g data-measure={selection.length} fill="none" strokeLinejoin="round" strokeLinecap="round">
    {d && <>
      <polygon points={poly([a,b,c])} fill="#5cb5ff" fillOpacity=".3" stroke="#7cc6ff"/>
      <polygon points={poly([b,c,d])} fill="#ff994a" fillOpacity=".32" stroke="#ffb979"/>
    </>}
    <polyline points={poly(points)} stroke="#071427" strokeWidth="4" opacity=".65"/>
    <polyline points={poly(points)} stroke="#fff5b3" strokeWidth="2" strokeDasharray="5 4"/>
    {arc.length>0 && <polyline points={poly(arc)} stroke="#ffda73" strokeWidth="3"/>}
    {points.map((p,i)=>{
      const pos=project(p);
      return <circle key={i} cx={pos.x} cy={pos.y} r="4" fill="#fff5b3" stroke="#0b1220" strokeWidth="1.5"/>;
    })}
    <line x1={x} y1={y} x2={label.x} y2={label.y} stroke="#ffda73"/>
    <rect data-edit-measure="" style={{pointerEvents:'all',cursor:'ew-resize'}} x={x-47} y={y-13} width="94" height="26" rx="6" fill="#111b29" stroke="#e7c573"/>
    <text data-edit-measure="" style={{pointerEvents:'all',cursor:'ew-resize'}} x={x} y={y+4.5} textAnchor="middle" fontSize="13" fontFamily="sans-serif" fontWeight="600" fill="#fff5b3">{text}</text>
  </g>;
}

/** Rasterize only the measurement, leaving interactive controls out of PNG exports. */
export async function annotatePng(dataUrl:string, svg:SVGSVGElement):Promise<string> {
  const group = svg.querySelector('[data-measure]');
  if (!group) return dataUrl;
  const picture = svg.cloneNode(false) as SVGSVGElement;
  picture.append(group.cloneNode(true));
  const base = new Image();
  const marks = new Image();
  base.src = dataUrl;
  marks.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(picture));
  await Promise.all([base.decode(),marks.decode()]);
  const canvas = document.createElement('canvas');
  canvas.width = base.width;
  canvas.height = base.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot export measurement.');
  ctx.drawImage(base,0,0);
  ctx.drawImage(marks,0,0,canvas.width,canvas.height);
  return canvas.toDataURL();
}
