import { invoke, isTauri } from '@tauri-apps/api/core';

import { FIELD_LIMIT } from 'acoord-core/io/fileSession.js';

/** Use the same file handles for recent files, native selections and browser drops. */
export async function openFile(): Promise<ProjectEntry[]> {
  if (isTauri()) return invoke<ProjectEntry[]>('open_file');
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.oncancel = () => resolve([]);
    input.onchange = () => resolve(browserEntries(Array.from(input.files ?? [])));
    input.click();
  });
}

/** Wrap browser files without decoding a potentially binary field. */
export function browserEntries(files: File[]): ProjectEntry[] {
  return files.map((file) => ({ name: file.name, id: null, file, children: [] }));
}

/** Save to a user-selected destination or request a browser download. */
export async function saveFile(name: string, text: string): Promise<string | null> {
  if (isTauri()) {
    return invoke<string | null>('save_file', { name, text });
  }

  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  try {
    download(name, url);
    return name;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

/** Export a PNG from the renderer through the native dialog or browser. */
export async function savePng(name: string, dataUrl: string): Promise<boolean> {
  if (!dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('Expected PNG data');
  }
  return isTauri() ? invoke<boolean>('save_png', { name, dataUrl }) : download(name, dataUrl);
}

function download(name: string, url: string): boolean {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
    return true;
  } finally {
    link.remove();
  }
}

/** Ask the user whether pending edits may be discarded. */
export async function confirmDiscard(count = 1): Promise<boolean> {
  const chinese = document.documentElement.lang.startsWith('zh');
  if (isTauri()) return invoke<boolean>('confirm_discard', { count, chinese });
  if (chinese)
    return window.confirm(count > 1 ? `放弃全部 ${count} 个文档的未保存更改？` : '放弃未保存的更改？');
  return window.confirm(
    count > 1 ? `Discard unsaved changes in all ${count} documents?` : 'Discard unsaved changes?',
  );
}

export interface ProjectEntry {
  name: string;
  id: number | null;
  children: ProjectEntry[];
  file?: File;
}

const browserHistory: ProjectEntry[] = [];
const changeEvent = 'acoord-recent-changed';

function changed(): void {
  window.dispatchEvent(new Event(changeEvent));
}

async function readBrowserFile(file: File): Promise<ArrayBuffer> {
  if (file.size > FIELD_LIMIT) throw new Error('File exceeds 512 MiB');
  const bytes = await file.arrayBuffer();
  const index = browserHistory.findIndex((item) => item.file === file);
  if (index >= 0) browserHistory.splice(index, 1);
  browserHistory.unshift({ name: file.name, file, id: null, children: [] });
  browserHistory.splice(8);
  changed();
  return bytes;
}

/** Subscribe to changes in the current window's file history. */
export function watchRecent(refresh: () => void): () => void {
  window.addEventListener(changeEvent, refresh);
  return () => window.removeEventListener(changeEvent, refresh);
}

/** Return authorized native handles or the browser's in-memory session history. */
export async function recentFiles(): Promise<ProjectEntry[]> {
  return isTauri() ? invoke<ProjectEntry[]>('recent_files') : [...browserHistory];
}

/** Clear recent selections without deleting any documents. */
export async function clearRecent(): Promise<void> {
  if (isTauri()) await invoke('clear_recent');
  else browserHistory.length = 0;
  changed();
}

/** Resolve a picker-issued handle without accepting arbitrary filesystem paths. */
export async function readSelection(item: ProjectEntry): Promise<ArrayBuffer> {
  if (item.file) return readBrowserFile(item.file);
  const input = await invoke<ArrayBuffer>('read_selection', { id: item.id });
  changed();
  return input;
}

function browserTree(files: File[]): ProjectEntry {
  const root: ProjectEntry = { name: '', id: null, children: [] };
  const folders = new Map<string, ProjectEntry>();
  for (const file of files) {
    const parts = file.webkitRelativePath.split('/');
    root.name = parts[0];
    let current = root;
    let key = '';
    for (const name of parts.slice(1, -1)) {
      key += '/' + name;
      let folder = folders.get(key);
      if (!folder) {
        folder = { name, id: null, children: [] };
        current.children.push(folder);
        folders.set(key, folder);
      }
      current = folder;
    }
    current.children.push({ name: file.name, id: null, file, children: [] });
  }
  return root;
}

/** Select a directory and enumerate files without reading their contents. */
export async function pickFolder(): Promise<ProjectEntry | null> {
  if (isTauri()) return invoke<ProjectEntry | null>('open_folder');
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.setAttribute('webkitdirectory', '');
    input.multiple = true;
    input.hidden = true;
    input.oncancel = () => {
      input.remove();
      resolve(null);
    };
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      input.remove();
      resolve(files.length ? browserTree(files) : null);
    };
    document.body.append(input);
    input.click();
  });
}

/** Release the current directory selection after the user closes the project. */
export async function closeFolder(): Promise<void> {
  if (isTauri()) await invoke('close_folder');
}
