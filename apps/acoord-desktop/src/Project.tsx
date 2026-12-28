import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { FileBox, Folder, X } from 'lucide-react';
import { closeFolder, clearRecent, pickFolder, readSelection, recentFiles, watchRecent } from './files.js';
import type { ProjectEntry } from './files.js';
import './project.css';

interface ProjectView {
  openFolder(): void;
  tree: JSX.Element | null;
  recent: JSX.Element | null;
  hasFolder: boolean;
}

function branch(entry: ProjectEntry, open: (item: ProjectEntry) => void, root = false): JSX.Element {
  if (entry.id !== null || entry.file) {
    return <button key={entry.name} onClick={() => open(entry)} title={entry.name}>
      <FileBox /><span>{entry.name}</span>
    </button>;
  }
  return <details key={entry.name} open={root}>
    <summary title={entry.name}><Folder />{entry.name}</summary>
    <div>{entry.children.map(child => branch(child, open))}</div>
  </details>;
}

/** Offer authorized project files and recent selections to the regular document loader. */
export function useProject(
  load: (input: { name: string; text: string }) => Promise<void>,
  report: (e: unknown) => void,
  t: (s: string) => string,
): ProjectView {
  const [folder, setFolder] = useState<ProjectEntry | null>(null);
  const [history, setHistory] = useState<ProjectEntry[]>([]);
  useEffect(() => {
    let active = true;
    const refresh = (): void => {
      void recentFiles().then(items => {
        if (active) setHistory(items ?? []);
      }).catch(report);
    };
    const stop = watchRecent(refresh);
    refresh();
    return () => { active = false; stop(); };
  }, []);

  const open = (entry: ProjectEntry): void => {
    void readSelection(entry).then(load).catch(report);
  };
  const openFolder = (): void => {
    void pickFolder().then(result => {
      if (result) setFolder(result);
    }).catch(report);
  };
  const tree = folder ? <section className="project-tree">
    <h3>{t('Project')}<button title={t('Close folder')} onClick={() => void closeFolder().then(() => setFolder(null)).catch(report)}><X /></button></h3>
    {branch(folder, open, true)}
    {!folder.children.length && <small>{t('Empty folder')}</small>}
  </section> : null;
  const recent = history.length ? <div className="project-recent">
    <h3>{t('Recent files')}<button title={t('Clear recent files')} onClick={() => void clearRecent().catch(report)}><X /></button></h3>
    {history.map((entry, index) => <button key={entry.id ?? index} title={entry.name} onClick={() => open(entry)}>
      <FileBox /><span>{entry.name}</span>
    </button>)}
  </div> : null;
  return { openFolder, tree, recent, hasFolder: folder !== null };
}
