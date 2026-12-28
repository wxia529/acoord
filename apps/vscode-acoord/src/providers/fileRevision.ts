import { createHash } from 'node:crypto';

/** Track the disk revision of each open frame set without retaining a second document. */
export class FileRevision {
  private readonly digests = new WeakMap<object, string>();

  remember(document: object, bytes: Uint8Array): void {
    this.digests.set(document, createHash('sha256').update(bytes).digest('hex'));
  }

  check(document: object, bytes: Uint8Array): void {
    const expected = this.digests.get(document);
    if (expected && expected !== createHash('sha256').update(bytes).digest('hex')) {
      throw new Error('File changed on disk. Save As to keep your edits or reload the source.');
    }
  }
}
