import { Structure } from '../../models/structure.js';
import { Atom } from '../../models/atom.js';
import { UnitCell } from '../../models/unitCell.js';
import { parseElement, getDefaultAtomRadius } from '../../utils/elementData.js';
import { BRIGHT_SCHEME } from '../../config/presets/color-schemes/index.js';
import { StructureParser } from './structureParser.js';

/**
 * ACoord native file format parser.
 *
 * .acoord is a JSON-based format that preserves all atom properties including
 * user-specified colors and radii.
 *
 * Radius semantics:
 * - If file specifies radius, use it directly (user has full control)
 * - If file omits radius, use default visual radius (covalent * 0.35)
 * - This differs from XYZ/POSCAR formats which always use visual defaults
 *
 * Users can specify physical radii (e.g., 0.76 for carbon covalent radius)
 * and they will be rendered exactly as specified.
 */

interface ACoordAtom {
  id: string;
  element: string;
  x: number;
  y: number;
  z: number;
  color: string;
  radius: number;
  label?: string;
  fixed?: boolean;
  selectiveDynamics?: [boolean, boolean, boolean];
  role?: 'real' | 'dummy' | 'ghost';
  sourceLabel?: string;
}

interface ACoordUnitCell {
  vectors?: number[][];
  a: number;
  b: number;
  c: number;
  alpha: number;
  beta: number;
  gamma: number;
}

interface ACoordBond {
  atomId1: string;
  atomId2: string;
  radius?: number;
  color?: string;
}

interface ACoordFile {
  version: string;
  atoms: ACoordAtom[];
  unitCell?: ACoordUnitCell;
  bonds?: ACoordBond[];
}

export class ACoordParser extends StructureParser {
  parse(content: string): Structure {
    let data: ACoordFile;
    try {
      data = JSON.parse(content);
    } catch {
      throw new Error('ACoordParser: invalid JSON format');
    }

    if (!data || typeof data !== 'object') { throw new Error('ACoordParser: expected an object'); }
    if (data.version !== '1.0' && data.version !== '1.1') {
      throw new Error(`ACoordParser: unsupported version "${data.version}"`);
    }

    if (!Array.isArray(data.atoms) || data.atoms.length === 0) {
      throw new Error('ACoordParser: no atoms found');
    }

    const structure = new Structure('ACoord Structure');

    for (const atomData of data.atoms) {
      if (!atomData || typeof atomData.element !== 'string') {
        throw new Error('ACoordParser: missing atom element');
      }
      if (atomData.id !== undefined && (typeof atomData.id !== 'string' || !atomData.id.trim() || structure.getAtom(atomData.id))) {
        throw new Error('ACoordParser: invalid or duplicate atom ID');
      }
      if (atomData.selectiveDynamics !== undefined && (!Array.isArray(atomData.selectiveDynamics) ||
          atomData.selectiveDynamics.length !== 3 || atomData.selectiveDynamics.some(flag => typeof flag !== 'boolean'))) {
        throw new Error('ACoordParser: expected three constraint flags');
      }
      const isDummy = atomData.role === 'dummy';
      const isGhost = atomData.role === 'ghost';
      const element = isDummy ? 'X' : parseElement(atomData.element);
      if (!element) {
        throw new Error(`ACoordParser: invalid element "${atomData.element}"`);
      }

      if (!Number.isFinite(atomData.x) || !Number.isFinite(atomData.y) || !Number.isFinite(atomData.z)) {
        throw new Error(`ACoordParser: invalid position for atom ${atomData.id}`);
      }

      const fileRadius = atomData.radius;
      const radius = (typeof fileRadius === 'number' && Number.isFinite(fileRadius) && fileRadius > 0)
        ? fileRadius
        : getDefaultAtomRadius(element);

      const atom = new Atom(element, atomData.x, atomData.y, atomData.z, atomData.id, {
        color: atomData.color || BRIGHT_SCHEME.colors[element] || '#C0C0C0',
        radius,
        label: atomData.label,
        fixed: atomData.fixed ?? false,
        selectiveDynamics: atomData.selectiveDynamics,
        role: isDummy ? 'dummy' : isGhost ? 'ghost' : 'real',
        sourceLabel: atomData.sourceLabel,
      });

      structure.addAtom(atom);
    }

    if (data.unitCell) {
      const uc = data.unitCell;
      if (!Number.isFinite(uc.a) || !Number.isFinite(uc.b) || !Number.isFinite(uc.c) ||
          !Number.isFinite(uc.alpha) || !Number.isFinite(uc.beta) || !Number.isFinite(uc.gamma)) {
        throw new Error('ACoordParser: invalid unit cell parameters');
      }
      structure.unitCell = new UnitCell(uc.a, uc.b, uc.c, uc.alpha, uc.beta, uc.gamma);
      if (uc.vectors !== undefined) {
        const oriented = UnitCell.fromVectors(uc.vectors);
        const parameters = structure.unitCell.getParameters();
        if (oriented.getParameters().some((value, i) => Math.abs(value - parameters[i]) > 1e-6)) {
          throw new Error('ACoordParser: unit cell vectors disagree with parameters');
        }
        structure.unitCell = oriented;
      }
      structure.unitCell.getLatticeVectors();
      if (Math.min(uc.a, uc.b, uc.c) <= 0 || !(structure.unitCell.getVolume() > 0)) {
        throw new Error('ACoordParser: degenerate unit cell');
      }
      structure.isCrystal = true;
    }

    if (data.bonds !== undefined && !Array.isArray(data.bonds)) {
      throw new Error('ACoordParser: expected a list of bonds');
    }
    if (data.bonds) {
      for (const bond of data.bonds) {
        if (!bond || !structure.getAtom(bond.atomId1) || !structure.getAtom(bond.atomId2) ||
            bond.atomId1 === bond.atomId2 || structure.hasBond(bond.atomId1, bond.atomId2)) {
          throw new Error('ACoordParser: invalid or duplicate bond');
        }
        const radius = typeof bond.radius === 'number' && Number.isFinite(bond.radius) && bond.radius > 0
          ? bond.radius
          : undefined;
        const color = typeof bond.color === 'string' && bond.color.length > 0
          ? bond.color
          : undefined;
        structure.addBond(bond.atomId1, bond.atomId2, { radius, color });
      }
    }

    return structure;
  }

  serialize(structure: Structure): string {
    const atoms: ACoordAtom[] = structure.atoms.map(atom => {
      const atomData: ACoordAtom = {
        id: atom.id,
        element: atom.element,
        x: atom.x,
        y: atom.y,
        z: atom.z,
        color: atom.color,
        radius: atom.radius,
      };
      if (atom.label) {
        atomData.label = atom.label;
      }
      if (atom.fixed) {
        atomData.fixed = true;
      }
      if (atom.selectiveDynamics?.some((canMove) => !canMove)) {
        atomData.selectiveDynamics = atom.selectiveDynamics;
      }
      if (atom.role !== 'real') {
        atomData.role = atom.role;
      }
      if (atom.sourceLabel) { atomData.sourceLabel = atom.sourceLabel; }
      return atomData;
    });

    const output: ACoordFile = {
      version: '1.1',
      atoms,
    };

    if (structure.unitCell) {
      output.unitCell = structure.unitCell.toJSON();
    }

    const bonds = structure.bonds;
    if (bonds.length > 0) {
      output.bonds = bonds.map((bond) => {
        const bondData: ACoordBond = {
          atomId1: bond.atomId1,
          atomId2: bond.atomId2,
          radius: bond.radius,
        };
        if (bond.color) {
          bondData.color = bond.color;
        }
        return bondData;
      });
    }

    return JSON.stringify(output, null, 2);
  }
}
