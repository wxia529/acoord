import { expect } from 'chai';
import { FileRevision } from '../../../providers/fileRevision.js';

describe('File revision tracking', () => {
  it('isolates editors and detects same-size changes', () => {
    const db = new FileRevision();
    const first = {};
    const second = {};
    const beginning = Buffer.from('a');
    const changed = Buffer.from('b');
    db.remember(first, beginning);
    db.remember(second, beginning);
    expect(() => db.check(first, beginning)).not.to.throw();
    expect(() => db.check(first, changed)).to.throw(/changed on disk/);
    db.remember(first, changed);
    expect(() => db.check(first, changed)).not.to.throw();
    expect(() => db.check(second, changed)).to.throw();
  });
});
