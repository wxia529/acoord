import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { ELEMENT_DATA, parseElement } from '../../utils/elementData.js';
import { StructureParser } from './structureParser.js';
import { addSite, checkGeometry } from './quantumGeometry.js';

type JsonObject = Record<string, unknown>;
type Vector = [number, number, number];

function object(value: unknown): JsonObject {
  if (typeof value !== 'object' || !value || Array.isArray(value)) { throw new Error('Expected JSON object'); }
  return value as JsonObject;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) { throw new Error('Expected JSON array'); }
  return value;
}

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) { throw new Error('Expected finite JSON number'); }
  return value;
}

function vector(value: unknown, factor = 1): Vector {
  const row = array(value);
  if (row.length !== 3) { throw new Error('Expected three components'); }
  return [number(row[0]) * factor, number(row[1]) * factor, number(row[2]) * factor];
}

function symbol(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z]{1,2}$/i.test(value) || !parseElement(value)) {
    throw new Error(`Invalid element symbol: ${value}`);
  }
  return value;
}

function readPositions(
  structure: Structure,
  elements: string[],
  coordinates: unknown,
  factor: number,
  fractional = false,
): Structure {
  const xyz = array(coordinates);
  if (xyz.length !== elements.length * 3) { throw new Error('Coordinate count does not match atom count'); }
  if (fractional && !structure.unitCell) { throw new Error('Fractional coordinates require a unit cell'); }
  elements.forEach((element, i) => {
    const point = vector(xyz.slice(i * 3, i * 3 + 3), factor);
    const position = fractional && structure.unitCell ? structure.unitCell.fractionalToCartesian(...point) : point;
    addSite(structure, element, position);
  });
  checkGeometry(structure);
  return structure;
}

abstract class JsonGeometryReader extends StructureParser {
  serialize(_structure: Structure): string {
    throw new Error(`${this.constructor.name}: read-only geometry format`);
  }
}

/** Read QCSchema molecule v1/v2 and input v1, converting bohr to angstrom. */
export class QCSchemaParser extends JsonGeometryReader {
  parse(content: string): Structure {
    let root = object(JSON.parse(content));
    if (root.schema_name === 'qcschema_input') {
      if (root.schema_version !== 1) { throw new Error('Expected QCSchema input version 1'); }
      root = object(root.molecule);
    }
    if ((root.schema_name ?? 'qcschema_molecule') !== 'qcschema_molecule') {
      throw new Error('Expected QCSchema molecule');
    }
    const version = root.schema_version ?? 2;
    if (version !== 1 && version !== 2) { throw new Error('Unsupported QCSchema molecule version'); }
    const molecule = version === 1 ? object(root.molecule) : root;
    const extras = molecule.extras == null ? {} : object(molecule.extras);
    const structure = new Structure('QCSchema', extras.periodic != null);
    if (extras.periodic != null) {
      const lattice = array(object(extras.periodic).lattice);
      if (lattice.length !== 9) { throw new Error('Expected nine QCSchema lattice components'); }
      structure.unitCell = UnitCell.fromVectors([0, 3, 6].map(i => vector(lattice.slice(i, i + 3), BOHR_TO_ANGSTROM)));
    }
    if (molecule.real !== undefined && array(molecule.real).some(real => real !== true)) {
      throw new Error('QCSchema ghost sites are unsupported');
    }
    return readPositions(structure, array(molecule.symbols).map(symbol), molecule.geometry, BOHR_TO_ANGSTROM);
  }
}

/** Read ordered pymatgen Structure and Molecule objects. */
export class PymatgenParser extends JsonGeometryReader {
  parse(content: string): Structure {
    const root = object(JSON.parse(content));
    const periodic = root['@class'] === 'Structure';
    if (root['@module'] !== 'pymatgen.core.structure' || (!periodic && root['@class'] !== 'Molecule')) {
      throw new Error('Expected a pymatgen Structure or Molecule');
    }
    const structure = new Structure('Pymatgen', periodic);
    if (periodic) {
      const matrix = array(object(root.lattice).matrix);
      if (matrix.length !== 3) { throw new Error('Expected three lattice vectors'); }
      structure.unitCell = UnitCell.fromVectors(matrix.map(row => vector(row)));
    }
    for (const value of array(root.sites)) {
      const site = object(value);
      let element = site.label;
      if (site.species !== undefined) {
        const species = array(site.species);
        if (species.length !== 1 || (object(species[0]).occu ?? 1) !== 1) {
          throw new Error('Disordered pymatgen sites are unsupported');
        }
        element = object(species[0]).element;
      }
      const point = site.xyz === undefined && structure.unitCell
        ? structure.unitCell.fractionalToCartesian(...vector(site.abc))
        : vector(site.xyz);
      addSite(structure, symbol(element), point);
    }
    checkGeometry(structure);
    return structure;
  }
}

const SYMBOLS = new Map(Object.values(ELEMENT_DATA).map(info => [info.atomicNumber, info.symbol]));

/** Read Chemical JSON 0/1 Cartesian or fractional atomic positions. */
export class ChemicalJsonParser extends JsonGeometryReader {
  parse(content: string): Structure {
    const root = object(JSON.parse(content));
    const version = root.chemicalJson ?? root['chemical json'];
    if (version !== 0 && version !== 1) { throw new Error('Expected Chemical JSON version 0 or 1'); }
    const cell = root.unitCell ?? root['unit cell'];
    const structure = new Structure('Chemical JSON', cell != null);
    if (cell != null) {
      const params = object(cell);
      structure.unitCell = new UnitCell(number(params.a), number(params.b), number(params.c),
        number(params.alpha), number(params.beta), number(params.gamma));
    }
    const atoms = object(root.atoms);
    const elements = array(object(atoms.elements).number).map(value => {
      const element = SYMBOLS.get(number(value));
      if (!element) { throw new Error(`Unknown atomic number: ${value}`); }
      return element;
    });
    const coords = object(atoms.coords);
    const fractional = coords['3d'] === undefined;
    const positions = fractional ? coords['3dFractional'] ?? coords['3d fractional'] : coords['3d'];
    return readPositions(structure, elements, positions, 1, fractional);
  }
}
