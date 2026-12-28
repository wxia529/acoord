import { useEffect, useState } from 'react';
import type { JSX } from 'react';

import type { ViewLayout } from './MultiView.js';

export interface Layout {
  viewLayout:ViewLayout;
  sync:boolean;
  left: number;
  right: number;
  explorer: boolean;
  inspector: boolean;
  light: boolean;
  panel: 'coordinates' | 'info' | null;
}
const key = 'acoord.desktop.layout.v1';
export const defaults: Layout = { viewLayout:'single', sync:false, left:230, right:272, explorer:true, inspector:true, light:false, panel:null };

function read(): Layout {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    return {
      viewLayout:['horizontal','vertical','quad'].includes(stored.viewLayout)?stored.viewLayout:'single',
      sync:stored.sync===true,
      left: Number.isFinite(stored.left) ? stored.left : defaults.left,
      right: Number.isFinite(stored.right) ? stored.right : defaults.right,
      explorer: stored.explorer !== false, inspector:stored.inspector !== false, light:stored.light === true,
      panel:['coordinates','info'].includes(stored.panel) ? stored.panel : null,
    };
  } catch { return defaults; }
}

/** Remember window preferences and leave a usable viewport on narrow screens. */
export function useLayout(hideLeft=false,hideRight=false): {
  layout: Layout;
  change(patch: Partial<Layout>): void;
  columns: string;
  grip(side: 'left' | 'right', label: string): JSX.Element;
} {
  const [layout, set] = useState(read);
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = (): void => setWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(layout)); } catch { /* Session-only preferences. */ }
  }, [layout]);
  const change = (patch: Partial<Layout>): void => set(old => ({ ...old, ...patch }));
  const bound = (side: 'left' | 'right', value: number): number =>
    Math.round(Math.max(side === 'left' ? 165 : 212, Math.min(value, width * (side === 'left' ? .23 : .28), 480)));
  const left = bound('left', layout.left);
  const right = bound('right', layout.right);
  const columns = (!hideLeft && layout.explorer ? left + 'px 5px ' : '') + 'minmax(0,1fr)' +
    (!hideRight && layout.inspector ? ' 5px ' + right + 'px' : '');
  function grip(side: 'left' | 'right', label: string): JSX.Element {
    const current = side === 'left' ? left : right;
    const adjust = (size: number): void => change({ [side]:bound(side,size) });
    return <div className="grip" tabIndex={0} role="separator" aria-label={label} aria-orientation="vertical"
      aria-valuenow={current} aria-valuemin={bound(side,0)} aria-valuemax={bound(side,10000)}
      onDoubleClick={() => adjust(defaults[side])}
      onKeyDown={e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          adjust(current + (e.key === 'ArrowRight' ? 10 : -10) * (side === 'left' ? 1 : -1));
        }
      }}
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) adjust(side === 'left' ? e.clientX : width - e.clientX);
      }} />;
  }
  return { layout, change, columns, grip };
}
