import { Structure } from '../../models/structure.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { StructureParser } from './structureParser.js';
import { addSite, checkGeometry, triple } from './quantumGeometry.js';

const UNIT_SCALE = new Map([
  ['angstrom', 1], ['angstroms', 1], ['au', BOHR_TO_ANGSTROM], ['a.u.', BOHR_TO_ANGSTROM],
  ['bohr', BOHR_TO_ANGSTROM], ['bohrs', BOHR_TO_ANGSTROM], ['atomic', BOHR_TO_ANGSTROM],
  ['nm', 10], ['nanometer', 10], ['nanometers', 10], ['pm', 0.01], ['picometer', 0.01], ['picometers', 0.01],
]);

/** NWChem molecular Cartesian GEOMETRY blocks. */
export class NWChemParser extends StructureParser {
  parse(content: string): Structure {
    const structure = new Structure('NWChem', false);
    let inside = false;
    let found = false;
    let scale = 1;
    for (const line of content.split(/\r?\n/)) {
      const [tag, ...fields] = line.split('#')[0].trim().split(/\s+/);
      if (!tag) { continue; }
      if (/^geometry$/i.test(tag)) {
        if (found) { throw new Error('NWChemParser: multiple geometry blocks'); }
        const options = fields.map(value => value.toLowerCase());
        if (options.some(option => /^(angstrom_to_au|au_to_angstrom)$/.test(option))) {
          throw new Error('NWChemParser: custom conversion factors are unsupported');
        }
        const index = options.indexOf('units');
        const unit = index < 0 ? 'angstroms' : options[index + 1];
        const factor = UNIT_SCALE.get(unit);
        if (!factor) { throw new Error(`NWChemParser: unsupported units ${unit}`); }
        scale = factor;
        found = true;
        inside = true;
      } else if (inside && /^end$/i.test(tag)) {
        inside = false;
      } else if (inside && /^symmetry$/i.test(tag) && /^c1$/i.test(fields[0])) {
        continue;
      } else if (inside) {
        addSite(structure, tag, triple(fields, scale));
      }
    }
    if (inside) { throw new Error('NWChemParser: missing geometry END'); }
    checkGeometry(structure);
    return structure;
  }

  serialize(structure: Structure): string {
    checkGeometry(structure);
    if (structure.unitCell) { throw new Error('NWChemParser: molecular geometry requires a nonperiodic structure'); }
    const rows = structure.atoms.map(atom => `  ${atom.element} ${atom.getPosition().join(' ')}`);
    return ['geometry units angstroms nocenter noautosym', ...rows, 'end', ''].join('\n');
  }
}
