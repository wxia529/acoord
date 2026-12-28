import { describe, it } from 'mocha';
import { expect } from 'chai';
import { QCSchemaParser, PymatgenParser, ChemicalJsonParser } from '../src/io/parsers/jsonGeometry.js';

const molecule = { schema_version: 2, schema_name: 'qcschema_molecule', symbols: ['O', 'H'], geometry: [0, 0, 0, 1.8897261246204404, 0, 0] };
const pmg = {
  '@module': 'pymatgen.core.structure',
  '@class': 'Molecule',
  sites: [{ label: 'O', xyz: [0, 0, 0] }, { label: 'H', xyz: [1, 0, 0] }],
};
const chemical = { chemicalJson: 1, atoms: { elements: { number: [8, 1] }, coords: { '3d': [0, 0, 0, 1, 0, 0] } } };

describe('mctc-lib JSON geometry readers', () => {
  for (const [reader, data] of [
    [new QCSchemaParser(), molecule],
    [new PymatgenParser(), pmg],
    [new ChemicalJsonParser(), chemical],
  ] as const) {
    it(`reads a 1 Å pair using ${reader.constructor.name}`, () => {
      const structure = reader.parse(JSON.stringify(data));
      expect(structure.atoms.map(atom => atom.element)).to.deep.equal(['O', 'H']);
      for (const [index, atom] of structure.atoms.entries()) {
        expect(atom.x).to.be.closeTo(index, 1e-6);
        expect(atom.y).to.equal(0);
        expect(atom.z).to.equal(0);
        expect(atom.color).to.match(/^#[\da-f]{6}$/i);
        expect(atom.radius).to.be.greaterThan(0);
      }
      expect(() => reader.serialize(structure)).to.throw(/read-only/);
      for (const invalid of ['', '{}', '[]', '{']) {
        expect(() => reader.parse(invalid)).to.throw();
      }
    });
  }
  it('unwraps QCSchema v1 and converts periodic vectors from bohr', () => {
    const parser = new QCSchemaParser();
    const periodic = { lattice: [4, 0, 0, 1, 5, 0, 0, 0, 6] };
    const payload = { schema_name: 'qcschema_input', schema_version: 1, molecule: { ...molecule, extras: { periodic } } };
    const structure = parser.parse(JSON.stringify(payload));
    expect(structure.unitCell?.a).to.be.closeTo(2.11670884, 1e-6);
    expect(structure.unitCell?.getLatticeVectors()[1][0]).to.be.closeTo(0.52917721, 1e-6);
    expect(() => parser.parse(JSON.stringify({ ...molecule, geometry: [1, 2, 3] }))).to.throw();
    expect(() => parser.parse(JSON.stringify({ ...molecule, schema_version: 3 }))).to.throw();
  });
  it('supports pymatgen fractional sites and rejects mixed occupancy', () => {
    const input = {
      ...pmg,
      '@class': 'Structure',
      lattice: { matrix: [[4, 0, 0], [2, 6, 0], [0, 0, 8]] },
      sites: [{ species: [{ element: 'C', occu: 1 }], abc: [0.5, 0.5, 0] }],
    };
    const reader = new PymatgenParser();
    const structure = reader.parse(JSON.stringify(input));
    expect(structure.atoms[0].getPosition()).to.deep.equal([3, 3, 0]);
    input.sites[0].species[0].occu = 0.5;
    expect(() => reader.parse(JSON.stringify(input))).to.throw(/Disordered/);
  });
  it('converts dimensionless Chemical JSON fractions and rejects unknown numbers', () => {
    const input = {
      'chemical json': 0,
      'unit cell': { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
      atoms: { elements: { number: [8] }, coords: { '3d fractional': [0.25, 0, 0] } },
    };
    const reader = new ChemicalJsonParser();
    expect(reader.parse(JSON.stringify(input)).atoms[0].x).to.be.closeTo(1, 1e-6);
    input.atoms.elements.number[0] = 999;
    expect(() => reader.parse(JSON.stringify(input))).to.throw(/atomic number/);
  });
});
