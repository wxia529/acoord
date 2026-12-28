import { useRef } from 'react';
import type { JSX, PointerEvent } from 'react';
import type { RendererApi } from 'acoord-3d';
import type { Triple } from 'acoord-core/builders';
import type { AdsorptionSite } from 'acoord-core/interfaces.js';
import { addTranslations, useLanguage } from './i18n.js';

addTranslations({
  'Drag the cut plane': '拖动切面',
  'Drag the plane or its handle. Release to snap to an atomic layer.': '拖动切面或手柄，松开后吸附到最近的原子层。',
  'Show cut on original cell': '在原晶胞上显示切面',
  'Select a marker in the viewport to place the adsorbate.': '点击视窗中的位点标记放置吸附物。',
});

interface SlabGuide {
  kind: 'slab';
  vertices: Triple[];
  step: Triple;
  offset: number;
  move(offset: number | null): void;
}

interface SiteGuide {
  kind: 'sites';
  sites: AdsorptionSite[];
  selected: number;
  select(index: number): void;
}

export type Guide = SlabGuide | SiteGuide;

interface Props {
  guide: Guide | null;
  renderer: RendererApi;
  width: number;
  height: number;
}

interface Drag {
  x: number;
  y: number;
  dx: number;
  dy: number;
  offset: number;
}

const colors = { Atop: '#4adebc', Bridge: '#ffc765', Hollow: '#cb9cff' };

/** Interactive Cartesian guides drawn inside the viewport's SVG overlay. */
export function Sites({ guide, renderer, width, height }: Props): JSX.Element | null {
  const { t } = useLanguage();
  const drag = useRef<Drag | null>(null);
  if (!guide || !width || !height) { return null; }
  const camera = renderer.getCamera();
  camera.updateMatrixWorld();
  const point = camera.position.clone();
  const scale = renderer.getScale();
  const project = (position: Triple): [number, number] => {
    point.fromArray(position).multiplyScalar(scale).project(camera);
    return [(1 + point.x) * width / 2, (1 - point.y) * height / 2];
  };
  if (guide.kind === 'sites') {
    return <g data-guide="sites">
      {guide.sites.map((site, index) => {
        const [cx, cy] = project(site.position);
        const selected = guide.selected === index;
        const label = t(site.kind) + ' ' + (index + 1);
        return <circle key={index} data-site={index} cx={cx} cy={cy} r={selected ? 8 : 5}
          fill={selected ? '#fff' : colors[site.kind]} stroke={selected ? '#1873e8' : '#152339'}
          strokeWidth={selected ? 3 : 1.5} role="button" aria-label={label} aria-pressed={selected}
          tabIndex={0} style={{ pointerEvents: 'all', cursor: 'pointer' }}
          onClick={event => { event.stopPropagation(); guide.select(index); }}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              guide.select(index);
            }
          }}>
          <title>{label}</title>
        </circle>;
      })}
    </g>;
  }

  const points = guide.vertices.map(project);
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  const [ox, oy] = project([0, 0, 0]);
  const [px, py] = project(guide.step);
  // A face-on or high-index plane can project a full period to only a pixel.
  // Keep a usable drag scale in these cases.
  const length = Math.hypot(px - ox, py - oy);
  const scaleFactor = Math.max(1, 80 / Math.max(length, 1));
  const dx = length < 1 ? 0 : (px - ox) * scaleFactor;
  const dy = length < 1 ? -100 : (py - oy) * scaleFactor;
  const begin = (event: PointerEvent<SVGGElement>): void => {
    if (event.button !== 0) { return; }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, dx, dy, offset: guide.offset };
  };
  const end = (): void => {
    if (!drag.current) { return; }
    drag.current = null;
    guide.move(null);
  };
  return <g data-guide="slab" style={{ pointerEvents: 'all', cursor: 'grab', touchAction: 'none' }}
    onPointerDown={begin} onPointerUp={end} onLostPointerCapture={end} onPointerCancel={end}
    onPointerMove={event => {
      const start = drag.current;
      if (!start) { return; }
      const delta = ((event.clientX - start.x) * start.dx + (event.clientY - start.y) * start.dy)
        / (start.dx ** 2 + start.dy ** 2);
      guide.move(Math.max(0, Math.min(1, start.offset + delta)));
    }}>
    <title>{t('Drag the cut plane')}</title>
    <polygon points={points.map(position => position.join(',')).join(' ')}
      fill="#41cbe6" fillOpacity={0.28} stroke="#52e3f2" strokeWidth={2} />
    <circle cx={cx} cy={cy} r={12} fill="#123753" stroke="#84f2ff" strokeWidth={2} />
    <path d="M-6 0 H6 M-2 -4 L-6 0 L-2 4 M2 -4 L6 0 L2 4" fill="none" stroke="#fff"
      strokeWidth={1.6} transform={`translate(${cx} ${cy}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`} />
  </g>;
}
