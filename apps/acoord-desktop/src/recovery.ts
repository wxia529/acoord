import { Structure } from 'acoord-core';

export interface Snapshot {
  name: string;
  structure: Structure;
}

export interface RecoveryEntry {
  key: string;
  raw: string;
  name: string;
}

const PREFIX = 'acoord.desktop.recovery.';

function decode(raw: string): { name: string; structure: ReturnType<Structure['toJSON']> } {
  const data = JSON.parse(raw, (_, value: unknown) =>
    value && typeof value === 'object' && 'acoordMapEntries' in value && Array.isArray(value.acoordMapEntries)
      ? new Map(value.acoordMapEntries) : value);
  if (data?.version !== 1 || typeof data.name !== 'string' || !data.name.trim() ||
      !Array.isArray(data.structure?.atoms) || !data.structure.atoms.length) {
    throw new Error('Invalid recovery data');
  }
  return data;
}

/** Keep unrelated tabs and unresolved startup copies separate from the active document. */
export class RecoveryStore {
  readonly pending: RecoveryEntry[] = [];
  private active?: RecoveryEntry;

  constructor(private readonly storage: () => Storage = () => window.localStorage, scan = true) {
    if (!scan) return;
    const db = this.storage();
    for (let index = 0; index < db.length; index++) {
      const key = db.key(index);
      if (!key?.startsWith(PREFIX)) continue;
      const raw = db.getItem(key);
      if (raw === null) continue;
      let name: string;
      try {
        name = decode(raw).name;
      } catch {
        name = 'Unreadable snapshot';
      }
      this.pending.push({ key, raw, name });
    }
  }

  /** Only replace or remove the exact revision this window last saw. */
  private check(entry: RecoveryEntry): void {
    if (this.storage().getItem(entry.key) !== entry.raw) {
      throw new Error('The recovery copy changed in another window. Reload to review it.');
    }
  }

  /** Restore a user-selected snapshot while keeping a recoverable copy on disk. */
  recover(entry: RecoveryEntry): Snapshot {
    this.check(entry);
    const { name, structure } = decode(entry.raw);
    const ids = new Set<string>();
    for (const atom of structure.atoms) {
      if (!atom || typeof atom.id !== 'string' || !atom.id || ids.has(atom.id) ||
          typeof atom.element !== 'string' || !atom.element ||
          ![atom.x, atom.y, atom.z].every(Number.isFinite)) {
        throw new Error('Invalid atom in recovery data');
      }
      ids.add(atom.id);
    }
    const restored = Structure.fromJSON(structure);
    this.active = entry;
    return { name, structure: restored };
  }

  /** Delete a specific startup copy only after explicit discard. */
  discard(entry: RecoveryEntry): void {
    this.check(entry);
    this.storage().removeItem(entry.key);
  }

  /** Replace the active recovery record atomically, leaving the last copy intact on failure. */
  write(snapshot: Snapshot): void {
    if (this.active) this.check(this.active);
    const key = this.active?.key ?? PREFIX + crypto.randomUUID();
    const raw = JSON.stringify({ version: 1, name: snapshot.name, structure: snapshot.structure.toJSON() },
      (_, value: unknown) => value instanceof Map ? { acoordMapEntries: Array.from(value) } : value);
    this.storage().setItem(key, raw);
    this.active = { key, raw, name: snapshot.name };
  }

  /** Forget the active recovery copy after saving, undoing all changes or closing. */
  clear(): void {
    if (!this.active) return;
    this.discard(this.active);
    this.active = undefined;
  }
}
