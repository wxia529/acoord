import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { RendererApi } from 'acoord-3d';
import type { Structure } from 'acoord-core';
import type * as THREE from 'three';
import { Viewport, type ViewportHandle, type ViewportProps } from './Viewport.js';
import { addTranslations, useLanguage } from './i18n.js';

export type ViewLayout = 'single' | 'horizontal' | 'vertical' | 'quad';
interface DocumentChoice {
  key: object;
  name: string;
  structure: Structure;
  display?: ViewportProps['display'];
  showBonds?: boolean;
  showPeriodic?: boolean;
  showCell?: boolean;
}
interface Props extends ViewportProps {
  layout: ViewLayout;
  sync: boolean;
  documents: DocumentChoice[];
}

addTranslations({
  'Same document': '当前文档',
  'Compare document': '对比文档',
  'View pane': '视窗',
});

interface Panel {
  handle: { current: ViewportHandle | null };
  engine: RendererApi | null;
  keys: WeakMap<object, object>;
}

function panelKey(panel: Panel, base: object): object {
  let key = panel.keys.get(base);
  if (!key) {
    key = {};
    panel.keys.set(base, key);
  }
  return key;
}

// Link camera directions and magnification. Different structures keep their
// own fitted centers, while identical scenes also share pan and orbit target.
function syncView(source: RendererApi, other: RendererApi, sameDocument: boolean): void {
  const from = source.getCamera() as THREE.OrthographicCamera;
  const to = other.getCamera() as THREE.OrthographicCamera;
  const a = source.getCameraTarget?.();
  const b = other.getCameraTarget?.();
  if (!a || !b) return;
  const direction = from.position.clone().sub(a).normalize();
  const distance = sameDocument ? from.position.distanceTo(a) : to.position.distanceTo(b);
  const target = sameDocument ? a : b;
  const position = direction.multiplyScalar(distance).add(target);
  if (position.distanceToSquared(to.position) < 1e-12 && target.distanceToSquared(b) < 1e-12
    && from.up.distanceToSquared(to.up) < 1e-12 && to.zoom === from.zoom) return;
  b.copy(target);
  to.position.copy(position);
  to.up.copy(from.up);
  to.lookAt(b);
  to.zoom = from.zoom;
  other.getDisplayStore().viewZoom = from.zoom;
  to.updateProjectionMatrix();
  to.updateMatrixWorld();
  other.markDirty();
}

const initialAxes = [undefined, 'a', 'b', 'c'] as const;
const emptySelection: string[] = [];
const noLayers: ViewportProps['references'] = [];

/** Independent scene lifetimes with one active document and optional comparisons. */
export function MultiView({ ref, layout, sync, documents, ...props }: Props): JSX.Element {
  const { t } = useLanguage();
  const [panels] = useState<Panel[]>(() => initialAxes.map(() =>
    ({ handle: { current: null }, engine: null, keys: new WeakMap() })));
  const [comparison, setComparison] = useState<(object | undefined)[]>([]);
  const [active, setActive] = useState(0);
  const count = layout === 'quad' ? 4 : layout === 'single' ? 1 : 2;
  const focus = active < count ? active : 0;
  const columns = layout === 'vertical' ? 1 : Math.min(count, 2);
  const frames = panels.slice(0, count).map((panel, index) => {
    const other = !props.live && index > 0 && documents.find(doc => doc.key === comparison[index] && doc.key !== props.viewKey);
    const base = other ? other.key : props.viewKey;
    return { panel, other, base, viewKey: index ? panelKey(panel, base) : base };
  });
  const link = (index: number): void => {
    if (!sync || index !== focus) return;
    const current = frames[index];
    const engine = current.panel.engine;
    if (!engine) return;
    for (const frame of frames) {
      if (frame.panel !== current.panel && frame.panel.engine) syncView(engine, frame.panel.engine, current.base === frame.base);
    }
  };
  useLayoutEffect(() => {
    if (active >= count) setActive(0);
    link(focus);
  }, [count, sync, comparison, props.viewKey, props.structure, props.documentId]);

  useImperativeHandle(ref, () => ({
    mouseAction: action => panels[focus].handle.current?.mouseAction(action),
    axis: axis => { panels[focus].handle.current?.axis(axis); },
    fit: () => { panels[focus].handle.current?.fit(); },
    rememberView: key => {
      frames.forEach(({ panel, other }, i) => {
        if (!other) panel.handle.current?.rememberView(i ? panelKey(panel, key) : key);
      });
    },
    exportPng: async () => {
      const handle = panels[focus].handle.current;
      if (!handle) throw new Error('Viewport unavailable.');
      return handle.exportPng();
    },
  }));

  return <div style={{ position: 'absolute', inset: 0, display: 'grid', gap: 2,
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${count / columns}, minmax(0, 1fr))`, background: 'var(--edge)' }}>
    {frames.map(({ panel, other, viewKey }, i) => {
      const label = t('View pane') + ' ' + (i + 1);
      const readOnly = other ? {
        readOnly:true, structure: other.structure,
        display: other.display,
        showBonds: other.showBonds ?? true,
        showPeriodic: other.showPeriodic ?? false,
        showCell: other.showCell ?? true,
        mode: 'select' as const,
        guide: null,
        references: noLayers,
        selection: emptySelection,
        selectedId: null,
        onSelect: () => {},
        onSelectMany: () => {},
        onContext: () => {},
      } : {};
      return <div key={i} role="group" aria-label={label} data-view={i + 1} data-active={i === focus}
        onPointerDownCapture={() => setActive(i)}
        onWheelCapture={() => setActive(i)}
        onFocusCapture={() => setActive(i)}
        style={{ position: 'relative', overflow: 'hidden' }}>
        <Viewport {...props} {...readOnly} viewKey={viewKey} ref={panel.handle} initialAxis={initialAxes[i]}
          onReady={engine => { panel.engine = engine; }} onViewChange={() => link(i)} />
        {count > 1 && <>
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none',
            boxShadow: i === focus ? 'inset 0 0 0 2px var(--accent)' : undefined }} />
          {i > 0 && !props.live && <select title={t('Compare document')} aria-label={t('Compare document') + ' ' + (i + 1)}
            style={{ position: 'absolute', top: 6, right: 6, width: 'auto', maxWidth: '50%', padding: '3px 5px',
              margin: 0, fontSize: 11, background: 'var(--surface)', opacity: 0.94 }}
            value={other ? documents.indexOf(other) : -1}
            onChange={event => {
              const key = documents[Number(event.target.value)]?.key;
              // The newly loaded comparison's initial fit must not drive the
              // linked group. Keep the original document's orientation.
              if (sync) setActive(0);
              setComparison(keys => {
                const next = keys.slice();
                next[i] = key;
                return next;
              });
            }}>
            <option value={-1}>{t('Same document')}</option>
            {documents.map((doc, index) => doc.key !== props.viewKey &&
              <option key={index} value={index}>{doc.name}</option>)}
          </select>}
        </>}
      </div>;
    })}
  </div>;
}
