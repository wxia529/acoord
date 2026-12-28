import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX, PointerEvent } from 'react';
import type { RendererApi } from 'acoord-3d';
import type { Structure } from 'acoord-core';
import { transformPositions, transformSites, type Transform } from 'acoord-core/selection.js';
import type { Triple } from 'acoord-core/builders';
import { useLanguage } from './i18n.js';

interface GizmoProps {
  mode: 'move' | 'rotate';
  structure: Structure;
  selection: string[];
  renderer: RendererApi;
  width: number;
  height: number;
  preview(next: Map<string,Triple> | null): void;
  commit(next: Structure): void;
  report(e: unknown): void;
}

interface Point {
  x: number;
  y: number;
}

interface Drag {
  pointer: number;
  handle: SVGElement;
  origin: Point;
  center: Point;
  axis: Triple;
  direction: Point;
  pixelsPerAngstrom: number;
  facing: number;
  angle: number;
  lastAngle: number;
  value: number;
  frame?: number;
  transform?: Transform;
}

const axes: { name: string; vector: Triple; color: string }[] = [
  { name: 'X', vector: [1, 0, 0], color: '#ff6969' },
  { name: 'Y', vector: [0, 1, 0], color: '#54d78a' },
  { name: 'Z', vector: [0, 0, 1], color: '#589eff' },
];

function angleAt(state: Drag, pointer: Point): number {
  // Resolve the projected ellipse back to its circular parameter. The signed
  // foreshortening also reverses the screen winding for a back-facing axis.
  const x = pointer.x - state.center.x;
  const y = pointer.y - state.center.y;
  const { x: u, y: v } = state.direction;
  return Math.atan2((x * u + y * v) / state.facing, y * u - x * v);
}

/** World-axis translation and rotation handles for the selected Cartesian centroid. */
export function Gizmo({ mode, structure, selection, renderer, width, height, preview, commit, report }: GizmoProps): JSX.Element | null {
  const { language } = useLanguage();
  const drag = useRef<Drag | null>(null);
  const [feedback, setFeedback] = useState<{ axis: string; value: number } | null>(null);
  const moving = mode === 'move';

  const finish = (accept: boolean): void => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    if (state.frame !== undefined) cancelAnimationFrame(state.frame);
    if (state.handle.hasPointerCapture(state.pointer)) state.handle.releasePointerCapture(state.pointer);
    renderer.setControlsEnabled(true);
    setFeedback(null);
    preview(null);
    if (accept && state.transform) {
      try { commit(transformSites(structure,selection,state.transform)); }
      catch (error) { report(error); }
    }
  };

  useLayoutEffect(() => {
    const cancel = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(false);
      }
    };
    const blur = (): void => finish(false);
    window.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', cancel, true);
      window.removeEventListener('blur', blur);
      finish(false);
    };
  }, [mode, structure, renderer, selection]);

  if (!selection.length || width <= 0 || height <= 0 || (!moving && selection.length < 2)) return null;
  const camera = renderer.getCamera();
  camera.updateMatrixWorld();
  const center = camera.position.clone().setScalar(0);
  for (const id of selection) {
    const atom = structure.getAtom(id);
    if (!atom) return null;
    center.x += atom.x / selection.length;
    center.y += atom.y / selection.length;
    center.z += atom.z / selection.length;
  }
  const scale = renderer.getScale();
  const projected = center.clone();
  function project(offset: Triple): Point {
    projected.fromArray(offset).add(center).multiplyScalar(scale).project(camera);
    return { x: (1 + projected.x) * width / 2, y: (1 - projected.y) * height / 2 };
  }
  const base = project([0, 0, 0]);
  const cameraDirection = camera.getWorldDirection(center.clone());
  const radius = Math.min(82, width * 0.19, height * 0.19);
  const directions = axes.map(({ vector }) => {
    const tip = project(vector);
    return { x: tip.x - base.x, y: tip.y - base.y };
  });
  // In an orthographic projection the two screen rows of the projected
  // Cartesian basis have equal norm, measured here in logical pixels per Å.
  const pixels = Math.hypot(...directions.map(v => v.x));
  if (!(pixels > 0) || !Number.isFinite(pixels)) return null;

  const begin = (event: PointerEvent<SVGElement>, axis: Triple, direction: Point, length: number): void => {
    if (drag.current || event.button !== 0 || !event.isPrimary) return;
    event.stopPropagation();
    event.preventDefault();
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!rect) return;
    const origin = { x: event.clientX, y: event.clientY };
    const pivot = { x: rect.left + base.x, y: rect.top + base.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    renderer.setControlsEnabled(false);
    const facing = -cameraDirection.getComponent(axis.indexOf(1));
    const state: Drag = {
      pointer: event.pointerId, handle: event.currentTarget,
      origin, center: pivot, axis, direction, pixelsPerAngstrom: length,
      facing: (facing < 0 ? -1 : 1) * Math.max(0.18, Math.abs(facing)),
      angle: 0, lastAngle: 0, value: 0,
    };
    state.lastAngle = angleAt(state, origin);
    drag.current = state;
  };

  const update = (event: PointerEvent<SVGGElement>, final: boolean): void => {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - state.origin.x;
    const dy = event.clientY - state.origin.y;
    let value: number;
    if (moving) {
      value = (dx * state.direction.x + dy * state.direction.y) / state.pixelsPerAngstrom;
    } else {
      const current = angleAt(state, { x: event.clientX, y: event.clientY });
      const delta = current - state.lastAngle;
      state.angle += Math.atan2(Math.sin(delta), Math.cos(delta));
      state.lastAngle = current;
      value = state.angle * 180 / Math.PI;
    }
    if (state.frame !== undefined) cancelAnimationFrame(state.frame);
    const render = (): void => {
      state.frame = undefined;
      if (drag.current !== state || state.value === value) return;
      state.value = value;
      const [x, y, z] = state.axis;
      try {
        state.transform = Math.abs(value) < 1e-8 ? undefined : moving
          ? { offset: [x * value, y * value, z * value] }
          : { offset: [0, 0, 0], axis: state.axis, degrees: value };
        setFeedback({ axis: axes[state.axis.indexOf(1)].name, value });
        if (!final) preview(state.transform ? transformPositions(structure,selection,state.transform) : null);
      } catch (error) {
        state.transform = undefined;
        finish(false);
        report(error);
      }
    };
    if (final) {
      render();
      finish(true);
    } else {
      state.frame = requestAnimationFrame(render);
    }
  };

  const projectedCenter = { ...base };
  if (moving && drag.current && feedback) {
    const shift = directions[drag.current.axis.indexOf(1)];
    projectedCenter.x += shift.x * feedback.value;
    projectedCenter.y += shift.y * feedback.value;
  }
  const { x, y } = projectedCenter;
  return <g transform={`translate(${x} ${y})`} style={{ pointerEvents: 'none', userSelect: 'none' }}
    onPointerMove={event => update(event, false)}
    onPointerUp={event => update(event, true)}
    onPointerCancel={() => finish(false)} onLostPointerCapture={() => finish(false)}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
    {axes.map(({ name, vector, color }, index) => {
      const v = directions[index];
      const length = Math.hypot(v.x, v.y);
      // A view exactly down one axis collapses its projection. Give that
      // handle an offset diagonal and use the unforeshortened screen scale.
      const depth = length < pixels * 0.12;
      const direction = depth ? { x: -Math.SQRT1_2, y: -Math.SQRT1_2 } : { x: v.x / length, y: v.y / length };
      const angle = Math.atan2(direction.y, direction.x) * 180 / Math.PI;
      const active = feedback?.axis === name;
      const title = language === 'zh' ? (moving ? '沿轴移动' : '绕轴旋转') : (moving ? 'Move along' : 'Rotate around');
      const radiusX = radius - index * 3;
      const radiusY = radiusX * Math.max(0.18, Math.abs(cameraDirection.getComponent(index)));
      const labelX = direction.x * (moving ? radius + 12 : radiusY + 10);
      const labelY = direction.y * (moving ? radius + 12 : radiusY + 10);
      const hit = {
        'data-gizmo': (moving ? 'move-' : 'rotate-') + name.toLowerCase(),
        'aria-label': title + ' ' + name,
        style: { pointerEvents: 'stroke' as const, cursor: moving ? 'move' : 'grab', touchAction: 'none' },
        onPointerDown: (event: PointerEvent<SVGElement>) => begin(event, vector, direction, depth ? pixels : length),
        stroke: 'transparent', strokeWidth: 14, fill: 'none',
      };
      return <g key={name} stroke={color} strokeWidth={active ? 4 : 2.7} fill="none">
        {moving ? <g transform={`rotate(${angle})`}>
          <path d={`M6 0 H${radius - 9}`} strokeDasharray={depth ? '4 3' : undefined} />
          <path d={`M${radius - 11} -5 l12 5 -12 5 Z`} fill={color} stroke="none" />
          <line x1={6} y1={0} x2={radius + 3} y2={0} {...hit}><title>{title} {name}</title></line>
        </g> : <g transform={`rotate(${angle + 90})`}>
          <ellipse rx={radiusX} ry={radiusY} strokeDasharray={radiusY < radiusX * 0.2 ? '5 3' : undefined} />
          <ellipse rx={radiusX} ry={radiusY} {...hit}><title>{title} {name}</title></ellipse>
        </g>}
        <text x={labelX} y={labelY} fill={color} stroke="var(--surface)" paintOrder="stroke"
          fontSize={12} fontWeight={700} textAnchor="middle" dominantBaseline="central">{name}</text>
      </g>;
    })}
    <circle r={4} fill="var(--text)" stroke="var(--surface)" />
    {feedback && <g transform={`translate(0 ${-radius - 31})`}>
      <rect x={-54} y={-12} width={108} height={24} rx={5} fill="var(--surface)" />
      <text data-gizmo-value="" fill="var(--text)" fontSize={12} textAnchor="middle" dominantBaseline="central">
        {feedback.axis} {feedback.value.toFixed(moving ? 3 : 1)}{moving ? ' Å' : '°'}
      </text>
    </g>}
  </g>;
}
