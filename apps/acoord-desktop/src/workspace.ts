import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '@tauri-apps/api/core';
import { Structure } from 'acoord-core';
import { RecoveryStore, type RecoveryEntry, type Snapshot } from './recovery.js';
import { confirmDiscard } from './files.js';

import type { DisplaySettings } from './Display.js';

export interface Tab {
  field?: import('acoord-core/io/fileSession.js').FieldInput[];
  frames?: import('./parseFile.js').Playback;
  frame?: number;
  revision: number;
  display?: DisplaySettings;
  id: string;
  doc: Snapshot;
  saved?: Structure;
  past: Snapshot[];
  future: Snapshot[];
  selected: string | null;
  selection: string[];
  overlays?: Record<string,number>;
  bonds: boolean;
  periodic: boolean;
  showCell: boolean;
  recovery: RecoveryStore;
}

function makeTab(doc: Snapshot, saved?: Structure): Tab {
  return {
    id: crypto.randomUUID(), revision:0, doc, saved, past: [], future: [], selected: null, selection: [],
    bonds: true, periodic: false, showCell: true, recovery: new RecoveryStore(undefined, false),
  };
}

const home = makeTab({ name: 'Untitled.xyz', structure: new Structure() });
home.saved = home.doc.structure;

/** Return whether a tab differs from its last saved structure. */
export function modified(tab: Tab): boolean {
  return tab.saved !== tab.doc.structure;
}

interface Workspace {
  tabs: Tab[];
  tab: Tab;
  empty: boolean;
  version: number;
  pending: RecoveryEntry[];
  notice: string;
  recoveryError: string;
  report(error: unknown): void;
  setNotice(message: string): void;
  resolveSnapshot(entry: RecoveryEntry, restore: boolean): void;
  open(snapshot: Snapshot, extra?:Pick<Tab,'field'|'frames'>): void;
  close(item: Tab): Promise<void>;
  activate(id: string): void;
  commit(snapshot: Snapshot, selected: string | null, create: boolean, fit: boolean): void;
  patchTab(id:string, fields:Partial<Tab>, revision:number):void;
  patch(fields: Partial<Tab>): void;
  undo(): void;
  redo(): void;
}

/** Keep each document's edits, selection, display flags and crash copy independent. */
export function useWorkspace(t: (s: string) => string): Workspace {
  const [startup] = useState(() => {
    try { return new RecoveryStore(); } catch { return null; }
  });
  const [pending, setPending] = useState(startup?.pending ?? []);
  const [recoveryError, setError] = useState('');
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState('');
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const report = (error: unknown): void => setNotice(error instanceof Error ? error.message : String(error));
  const tab = tabs.find(item => item.id === active) ?? home;
  const empty = tab === home;
  const { doc, past, future } = tab;
  const anyDirty = tabs.some(modified);
  const currentTabs = useRef(tabs);
  currentTabs.current = tabs;
  useEffect(()=>()=>{for(const item of currentTabs.current)item.frames?.dispose();},[]);

  const patchTab = (id:string, fields:Partial<Tab>, revision?:number):void => {
    setTabs(items => items.map(item => {
      if (item.id !== id || (revision !== undefined && item.revision !== revision)) return item;
      const changed = fields.doc && fields.doc.structure !== item.doc.structure;
      const next = { ...item, ...fields, revision:item.revision + (changed ? 1 : 0) };
      if (fields.selection) {
        next.selection = Array.from(new Set(fields.selection)).filter(id => next.doc.structure.getAtom(id));
        next.selected = next.selection.at(-1) ?? null;
      } else if (fields.selected !== undefined) {
        next.selection = fields.selected ? [fields.selected] : [];
      }
      return next;
    }));
  };
  const patch = (fields: Partial<Tab>):void => patchTab(tab.id,fields,fields.doc ? tab.revision : undefined);
  const activate = (id: string): void => {
    setActive(id);
    setNotice('');
    setVersion(v => v + 1);
  };
  const add = (next: Tab): void => {
    setTabs(items => [...items, next]);
    activate(next.id);
  };
  const open:Workspace['open'] = (snapshot,extra) => add({...makeTab(snapshot,snapshot.structure),...extra});
  const close = async (item: Tab): Promise<void> => {
    if (item === home) return;
    try {
      if (modified(item) && !await confirmDiscard()) return;
      if (!currentTabs.current.includes(item)) return;
      item.recovery.clear();
      item.frames?.dispose();
      const list = currentTabs.current;
      const index = list.indexOf(item);
      setTabs(list.filter(value => value.id !== item.id));
      if (item.id === active) activate((list[index + 1] ?? list[index - 1])?.id ?? '');
    } catch (error) { report(error); }
  };
  const resolveSnapshot = (entry: typeof pending[number], restore: boolean): void => {
    if (!startup) return;
    try {
      if (restore) {
        const next = makeTab(home.doc);
        next.doc = next.recovery.recover(entry);
        add(next);
      } else startup.discard(entry);
      setPending(items => items.filter(item => item !== entry));
      setNotice('');
    } catch (error) { report(error); }
  };
  // Native editors can change documents that are not currently focused.
  const written = useRef(new WeakMap<RecoveryStore, Snapshot>());
  useEffect(() => {
    let failure = '';
    for (const item of tabs) {
      const dirty = modified(item);
      const previous = written.current.get(item.recovery);
      if (dirty ? previous === item.doc : !previous) continue;
      try {
        if (dirty) {
          item.recovery.write(item.doc);
          written.current.set(item.recovery,item.doc);
        } else {
          item.recovery.clear();
          written.current.delete(item.recovery);
        }
      } catch (error) {
        failure = item.doc.name + ' · ' + t(dirty ? 'Latest changes could not be backed up. ' : 'Could not remove the recovery copy. ') +
          (error instanceof Error ? error.message : String(error));
      }
    }
    setError(failure);
  },[tabs,t]);

  useEffect(() => {
    if (!anyDirty) return;
    if (isTauri()) {
      const win = getCurrentWindow();
      const listener = win.onCloseRequested(async event => {
        event.preventDefault();
        try {
          const changes = currentTabs.current.filter(modified);
          if (!await confirmDiscard(changes.length)) return;
          if (currentTabs.current.some(item => modified(item) && !changes.includes(item))) return;
          for (const item of changes) item.recovery.clear();
          await win.destroy();
        } catch (error) { report(error); }
      });
      return () => { void listener.then(unlisten => unlisten()); };
    }
    const warn = (event: BeforeUnloadEvent): void => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyDirty]);

  const undo = (): void => {
    const previous = past.at(-1);
    if (previous) {
      patch({ past: past.slice(0, -1), future: [doc, ...future], doc: previous, selected: null });
      activate(active);
    }
  };
  const redo = (): void => {
    if (future.length) {
      patch({ past: [...past, doc], future: future.slice(1), doc: future[0], selected: null });
      activate(active);
    }
  };
  const commit = (snapshot: Snapshot, selected: string | null, create: boolean, fit: boolean): void => {
    if (empty || create) add({ ...makeTab(snapshot), selected, selection: selected ? [selected] : [] });
    else {
      patch({ past: [...past.slice(-29), doc], future: [], doc: snapshot, selected });
      if (fit) setVersion(v => v + 1);
    }
    setNotice('');
  };
  return { report, tabs, tab, empty, version, open, close, activate, commit, patch, patchTab, undo, redo,
    pending, resolveSnapshot, notice, setNotice, recoveryError: recoveryError || (!startup ? t('Recovery storage is unavailable.') : '') };
}
