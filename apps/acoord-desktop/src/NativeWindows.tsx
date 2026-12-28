import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Structure, editAtom } from 'acoord-core';
import { checkSite } from 'acoord-core/builders';
import type { Triple } from 'acoord-core/builders';
import { BottomPanel } from './BottomPanel.js';
import { Viewport } from './Viewport.js';
import type { ViewportHandle } from './Viewport.js';
import type { Tab } from './workspace.js';
import { addTranslations, useLanguage } from './i18n.js';

addTranslations({
  'Detach viewport': '分离三维视图', 'Detach coordinates': '分离坐标表',
  'Detached viewport': '独立三维视图', 'Detached coordinates': '独立坐标表',
  'Move to display': '移动至显示器', 'Allow pop-up windows to detach this view.': '请允许弹出窗口以分离视图。',
  'The document changed. Please retry your edit.': '文档已更改，请重新编辑。',
  'Finish the current operation in the main window.': '请先完成主窗口中的操作。',
  'Connecting to the main window…': '正在连接主窗口…',
  'The document has closed.': '文档已关闭。',
  'Invalid coordinate edit': '无效的坐标编辑',
  'Only the main window can save this document.': '请在主窗口中保存此文档。',
});

type Kind = 'viewport' | 'coordinates';
type Request =
  | { type: 'ready' | 'bye' }
  | { type: 'select'; ids: string[]; revision: number }
  | { type: 'edit'; id: string; position: Triple; revision: number };

interface State {
  kind: Kind;
  name: string;
  revision: number;
  selection: string[];
  bonds: boolean;
  periodic: boolean;
  showCell: boolean;
  light: boolean;
  display?: Tab['display'];
  model?: ReturnType<Structure['toJSON']>;
}

type Reply = { type: 'state'; value: State } | { type: 'error'; message: string } | { type: 'close' };

interface Owner {
  tabs: Tab[];
  tab: Tab;
  blocked: boolean;
  light?: boolean;
  patchTab(id: string, fields: Partial<Tab>, revision: number): void;
  report(error: unknown): void;
}

interface Panel {
  channel: BroadcastChannel;
  tabId: string;
  kind: Kind;
  revision?: number;
  popup?: Window;
}

function release(panel: Panel): void {
  panel.channel.postMessage({ type: 'close' });
  panel.channel.close();
  panel.popup?.close();
}

function publish(panel: Panel, tab: Tab, light: boolean, force = false): void {
  const { doc, revision, selection, bonds, periodic, showCell } = tab;
  const value: State = { kind: panel.kind, name: doc.name, revision, selection, bonds, periodic, showCell, light, display: tab.display };
  if (force || panel.revision !== revision) {
    value.model = doc.structure.toJSON();
    // Only geometry and display properties are needed outside the authoritative window.
    value.model.metadata = [];
  }
  panel.channel.postMessage({ type: 'state', value });
  panel.revision = revision;
}

function receive(panel: Panel, owner: Owner, message: Request): void {
  const tab = owner.tabs.find(item => item.id === panel.tabId);
  if (!tab) return;
  if (message.type === 'ready') return publish(panel, tab, !!owner.light, true);
  if (message.type !== 'select' && message.type !== 'edit') return;
  if (message.revision !== tab.revision) {
    publish(panel, tab, !!owner.light, true);
    throw new Error('The document changed. Please retry your edit.');
  }
  if (owner.blocked) throw new Error('Finish the current operation in the main window.');
  if (message.type === 'select') {
    if (Array.isArray(message.ids) && message.ids.every(id => typeof id === 'string')) {
      owner.patchTab(tab.id, { selection: message.ids }, tab.revision);
    }
    return;
  }
  const { id, position } = message;
  const source = tab.doc.structure;
  const atom = source.getAtom(id);
  if (panel.kind !== 'coordinates' || !atom || !Array.isArray(position) ||
      position.length !== 3 || !position.every(Number.isFinite)) throw new Error('Invalid coordinate edit');
  checkSite(source, position, id);
  const structure = editAtom(source, id, atom.element, position);
  owner.patchTab(tab.id, {
    past: [...tab.past.slice(-29), tab.doc], future: [], doc: { name: tab.doc.name, structure }, selected: id,
  }, tab.revision);
}

/** Pin each detached window to one document; only the owner can commit changes. */
export function useNativeWindows(owner: Owner): (kind: Kind) => Promise<void> {
  const current = useRef(owner);
  const panels = useRef(new Map<string, Panel>());
  useLayoutEffect(() => {
    current.current = owner;
    for (const [token, panel] of panels.current) {
      const tab = owner.tabs.find(item => item.id === panel.tabId);
      if (!tab || panel.popup?.closed) {
        release(panel);
        panels.current.delete(token);
      } else {
        publish(panel, tab, !!owner.light);
      }
    }
  }, [owner.tabs, owner.light]);
  useEffect(() => {
    const dispose = (): void => {
      for (const panel of panels.current.values()) release(panel);
      panels.current.clear();
    };
    window.addEventListener('pagehide', dispose);
    return () => { window.removeEventListener('pagehide', dispose); dispose(); };
  }, []);

  return async kind => {
    if (!owner.tab.doc.structure.atoms.length) return;
    const token = crypto.randomUUID();
    try {
      const channel = new BroadcastChannel('acoord-view-' + token);
      const panel: Panel = { channel, tabId: owner.tab.id, kind };
      panels.current.set(token, panel);
      channel.onmessage = ({ data }: MessageEvent<Request>) => {
        if (data.type === 'bye') {
          channel.close();
          panels.current.delete(token);
          return;
        }
        try { receive(panel, current.current, data); }
        catch (error) {
          channel.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      };
      if (isTauri()) {
        await invoke('detach_view', { token });
      } else {
        const url = new URL(window.location.href);
        url.hash = 'view-' + token;
        const popup = window.open(url.href, '_blank', 'popup,width=820,height=640');
        if (!popup) throw new Error('Allow pop-up windows to detach this view.');
        panel.popup = popup;
      }
    } catch (error) {
      panels.current.get(token)?.channel.close();
      panels.current.delete(token);
      owner.report(error);
    }
  };
}

/** Identify a detached renderer before mounting the workspace and its recovery handlers. */
export function isNativeWindow(): boolean {
  return /^#view-[a-f0-9-]{36}$/i.test(location.hash);
}

interface WebScreen extends Screen {
  availLeft: number;
  availTop: number;
  label: string;
}

function DisplayPicker({ report }: { report(error: unknown): void }): JSX.Element | null {
  const { t } = useLanguage();
  const [displays, setDisplays] = useState<string[]>([]);
  const screens = useRef<WebScreen[]>([]);
  const browser = window as Window & { getScreenDetails?: () => Promise<{ screens: WebScreen[] }> };
  useEffect(() => {
    if (isTauri()) void invoke<string[]>('view_displays').then(setDisplays).catch(report);
  }, []);
  if (!isTauri() && !browser.getScreenDetails) return null;
  if (!displays.length && browser.getScreenDetails) {
    return <button onClick={() => {
      void browser.getScreenDetails?.().then(result => {
        screens.current = result.screens;
        setDisplays(result.screens.map((screen, i) => screen.label || String(i + 1)));
      }).catch(report);
    }}>{t('Move to display')}</button>;
  }
  if (!displays.length) return null;
  return <select style={{ maxWidth: 180, width: 'auto', padding: 6, margin: 0 }}
    aria-label={t('Move to display')} value="" onChange={event => {
      const index = Number(event.target.value);
      if (isTauri()) void invoke('move_view', { index }).catch(report);
      else {
        const screen = screens.current[index];
        window.moveTo(screen.availLeft, screen.availTop);
      }
    }}>
    <option value="" disabled>{t('Move to display')}</option>
    {displays.map((name, index) => <option key={index} value={index}>{name}</option>)}
  </select>;
}

/** Display a synchronized, document-bound viewport or editable coordinate table. */
export function NativeWindow(): JSX.Element {
  const { t } = useLanguage();
  const channel = useRef<BroadcastChannel | null>(null);
  const viewport = useRef<ViewportHandle>(null);
  const viewKey = useRef({});
  const [state, setState] = useState<State | null>(null);
  const [structure, setStructure] = useState<Structure | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(false);
  const report = (reason: unknown): void => setError(reason instanceof Error ? reason.message : String(reason));
  const send = (message: Request): void => channel.current?.postMessage(message);
  const select = (ids: string[]): void => {
    if (state) send({ type: 'select', revision: state.revision, ids });
  };

  useEffect(() => {
    const bus = new BroadcastChannel('acoord-' + location.hash.slice(1));
    channel.current = bus;
    const ready = (): void => send({ type: 'ready' });
    const retry = window.setInterval(ready, 1000);
    const timeout = window.setTimeout(() => {
      window.clearInterval(retry);
      setError('The document has closed.');
    }, 20000);
    const exit = (): void => {
      if (isTauri()) void invoke('close_view').catch(report);
      else window.close();
    };
    const closed = (): void => send({ type: 'bye' });
    const monitor = window.setInterval(() => { if (window.opener?.closed) exit(); }, 1500);
    bus.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.type === 'close') return exit();
      if (data.type === 'error') return setError(data.message);
      if (data.type !== "state") return;
      window.clearTimeout(timeout);
      window.clearInterval(retry);
      const next = data.value;
      document.title = next.name + ' · ACoord';
      if (next.model) {
        setStructure(Structure.fromJSON(next.model));
        delete next.model;
      }
      setState(next);
    };
    window.addEventListener('pagehide', closed);
    ready();
    return () => {
      window.clearInterval(retry);
      window.clearInterval(monitor);
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', closed);
      bus.close();
    };
  }, []);
  const title = state?.kind === 'coordinates' ? 'Detached coordinates' : 'Detached viewport';
  const selection = state?.selection ?? [];
  const selected = selection.at(-1) ?? null;
  return <main className={'detached' + (state?.light ? ' light' : '')}>
    <style>{'.detached .bottom-panel{flex:1;height:auto!important;max-height:none}.detached .bottom-resize,.detached .bottom-close{display:none}.detached header{flex-wrap:wrap;padding:6px 12px}.detached header strong{margin-right:auto}.detached .stage{flex:1;min-height:0}'}</style>
    <header><strong>{t(title)}</strong><span className="filename">{state?.name}</span><DisplayPicker report={report} /></header>
    {error && <div role="alert">{t(error)} <button onClick={() => setError('')}>{t('Dismiss')}</button></div>}
    {!state || !structure ? <p>{t('Connecting to the main window…')}</p>
      : state.kind === 'coordinates' ? <BottomPanel key={state.revision} structure={structure} selected={selected}
        select={id => select(id ? [id] : [])} report={report} t={t}
        panel={info ? 'info' : 'coordinates'} setPanel={panel => setInfo(panel === 'info')}
        apply={(next, id) => {
          const atom = id && next.getAtom(id);
          if (atom) send({ type: 'edit', revision: state.revision, id: atom.id, position: atom.getPosition() });
        }} /> : <div className="stage">
        <Viewport readOnly ref={viewport} mode="select" guide={null} references={[]} live={false}
          drawing={() => {}} dragging={() => {}} commit={() => {}} report={report}
          structure={structure} selectedId={selected} selection={selection}
          onSelectMany={select} onSelect={id => select(id ? [id] : [])} onContext={() => {}}
          documentId={0} viewKey={viewKey.current} background={state.light ? '#e8edf4' : '#0c111b'}
          display={state.display} showBonds={state.bonds} showPeriodic={state.periodic} showCell={state.showCell} />
        <div className="tools"><button onClick={() => viewport.current?.fit()}>{t('Fit')}</button></div>
      </div>}
    {state && <footer className="status">
      {state.kind === 'viewport' && <span>{t(state.display?.mode ?? 'Ball and stick')}</span>}
      {structure?.atoms.length} {t('atoms')} · {selection.length} {t('selected')} · r{state.revision}</footer>}
  </main>;
}
