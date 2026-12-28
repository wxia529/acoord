import { vaspScale } from './vaspScale.js';
import { Structure } from '../../models/structure.js';
import { Atom } from '../../models/atom.js';
import { UnitCell } from '../../models/unitCell.js';
import { parseElement, getDefaultAtomRadius } from '../../utils/elementData.js';
import { BRIGHT_SCHEME } from '../../config/presets/color-schemes/index.js';
import { scientificNumber, expandElements, fractionalToCartesian } from '../../utils/parserUtils.js';
import { StructureParser } from './structureParser.js';
import { formatCoordinateTriplet } from '../../utils/coordinateFormat.js';

export type POSCARCoordinateMode = 'direct' | 'cartesian';

const VELOCITIES = 'vasp.ionicVelocities';

interface VelocityBlock {
  mode: string;
  rows: Record<string, string>;
}

function isVelocityBlock(value: unknown): value is VelocityBlock {
  return !!value && typeof value === 'object' && 'mode' in value && typeof value.mode === 'string' &&
    'rows' in value && !!value.rows && typeof value.rows === 'object';
}

interface ParsedHeader {
  name: string;
  latticeVectors: number[][];
  cartesianScale: number[];
  elements: string[];
  counts: number[];
  hasSelectiveDynamics: boolean;
  coordinateMode: POSCARCoordinateMode;
  atomStartLine: number;
}

/**
 * POSCAR / CONTCAR parser (VASP)
 */
export class POSCARParser extends StructureParser {
  /** Read geometry and require a single frame with a valid ionic velocity block. */
  parse(content: string): Structure {
    const lines = content.split(/\r?\n/);
    const header = this.parseHeader(lines);
    const structure = new Structure(header.name, true);
    structure.unitCell = UnitCell.fromVectors(header.latticeVectors);
    structure.isCrystal = true;

    const totalAtoms = header.counts.reduce((sum, count) => sum + count, 0);
    if (!Number.isSafeInteger(totalAtoms) || totalAtoms > lines.length - header.atomStartLine) {
      throw new Error(`POSCARParser line ${header.atomStartLine}: atom count exceeds available coordinates`);
    }
    const orderedElements = expandElements(header.elements, header.counts);

    let lineIndex = header.atomStartLine;
    let atomIndex = 0;
    while (lineIndex < lines.length && atomIndex < totalAtoms) {
      const raw = lines[lineIndex].trim();
      lineIndex++;
      if (!raw) {
        continue;
      }

      const parts = this.tokenizeDataLine(raw);
      if (parts.length < 3) {
        throw new Error(`POSCARParser line ${lineIndex}: expected three coordinates`);
      }


      let x = this.parseNumber(parts[0]);
      let y = this.parseNumber(parts[1]);
      let z = this.parseNumber(parts[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new Error(`POSCARParser line ${lineIndex}: invalid coordinates`);
      }

      if (header.coordinateMode === 'direct') {
        [x, y, z] = fractionalToCartesian(x, y, z, header.latticeVectors);
      } else {
        x *= header.cartesianScale[0];
        y *= header.cartesianScale[1];
        z *= header.cartesianScale[2];
      }

      const element = orderedElements[atomIndex] || 'X';
      const atom = new Atom(element, x, y, z, undefined, {
        color: BRIGHT_SCHEME.colors[element] || '#C0C0C0',
        radius: getDefaultAtomRadius(element),
      });
      if (header.hasSelectiveDynamics && (parts.length < 6 || parts.slice(3, 6).some(v => !/^[tf]$/i.test(v)))) {
        throw new Error(`POSCARParser line ${lineIndex}: expected three T/F flags`);
      }
      if (header.hasSelectiveDynamics) {
        const flags = parts.slice(3, 6).map((value) => value.toUpperCase());
        const selectiveDynamics: [boolean, boolean, boolean] = [
          flags[0] !== 'F',
          flags[1] !== 'F',
          flags[2] !== 'F'
        ];
        atom.selectiveDynamics = selectiveDynamics;
        atom.fixed = selectiveDynamics.every((flag) => !flag);
      }
      structure.addAtom(atom);
      atomIndex++;
    }

    if (structure.atoms.length === 0) {
      throw new Error('Invalid POSCAR format: no atoms found');
    }

    if (atomIndex !== totalAtoms) {
      throw new Error(`POSCARParser line ${lineIndex + 1}: expected ${totalAtoms} sites, found ${atomIndex}`);
    }
    this.readVelocities(lines, lineIndex, structure);
    return structure;
  }

  private readVelocities(lines: string[], start: number, structure: Structure): void {
    let end = lines.length;
    while (end > start && !lines[end - 1].trim()) { end--; }
    if (end === start) { return; }

    // VASP writes a blank Cartesian mode line in CONTCAR.
    const mode = this.stripComment(lines[start]);
    if (mode && !/^(?:d(?:irect)?|c(?:artesian)?|k(?:artesian)?)$/i.test(mode)) {
      throw new Error(`POSCARParser line ${start + 1}: unsupported trailing data or multiple frames`);
    }
    const block: VelocityBlock = { mode, rows: Object.create(null) };
    let row = start + 1;
    while (row < end && !lines[row].trim()) { row++; }
    if (end - row !== structure.atoms.length) {
      throw new Error(`POSCARParser line ${row + 1}: expected one velocity per atom (${structure.atoms.length} rows)`);
    }
    for (const atom of structure.atoms) {
      const fields = this.tokenizeDataLine(lines[row]);
      if (fields.length !== 3 || fields.some(v => !Number.isFinite(scientificNumber(v)))) {
        throw new Error(`POSCARParser line ${row + 1}: invalid ionic velocity`);
      }
      block.rows[atom.id] = lines[row++];
    }
    structure.metadata.set(VELOCITIES, block);
  }

  serialize(structure: Structure): string {
    return this.serializeWithCoordinateMode(structure, 'direct');
  }

  /** Serialize a POSCAR using Direct or Cartesian atomic coordinates. */
  serializeWithCoordinateMode(structure: Structure, coordinateMode: POSCARCoordinateMode): string {
    const lines: string[] = [];
    lines.push((structure.name || '').trim() || 'Created by ACoord');
    lines.push('1.0');

    const latticeVectors = structure.unitCell
      ? structure.unitCell.getLatticeVectors()
      : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (const vec of latticeVectors) {
      lines.push(formatCoordinateTriplet(vec));
    }

    const grouped = new Map<string, Atom[]>();
    for (const atom of structure.atoms) {
      let group = grouped.get(atom.element);
      if (!group) {
        group = [];
        grouped.set(atom.element, group);
      }
      group.push(atom);
    }
    const elements = Array.from(grouped.keys());
    const orderedAtoms = elements.flatMap((element) => grouped.get(element) ?? []);
    lines.push(elements.join(' '));
    lines.push(elements.map((element) => grouped.get(element)?.length ?? 0).join(' '));

    const hasSelectiveDynamics = orderedAtoms.some((atom) =>
      atom.fixed || atom.selectiveDynamics?.some((canMove) => !canMove)
    );
    if (hasSelectiveDynamics) {
      lines.push('Selective dynamics');
    }
    lines.push(coordinateMode === 'direct' ? 'Direct' : 'Cartesian');

    for (const atom of orderedAtoms) {
      let fx = atom.x;
      let fy = atom.y;
      let fz = atom.z;
      if (coordinateMode === 'direct' && structure.unitCell) {
        const frac = structure.unitCell.cartesianToFractional(atom.x, atom.y, atom.z);
        fx = frac[0];
        fy = frac[1];
        fz = frac[2];
      }

      let row = formatCoordinateTriplet([fx, fy, fz]);
      if (hasSelectiveDynamics) {
        const sd = atom.selectiveDynamics ?? (atom.fixed
          ? [false, false, false] as [boolean, boolean, boolean]
          : [true, true, true] as [boolean, boolean, boolean]);
        const flags = sd.map(f => f ? 'T' : 'F').join('  ');
        row += `  ${flags}`;
      }
      lines.push(row);
    }

    // The serializer groups sites by element. Reorder velocities with their atoms.
    const velocities = structure.metadata.get(VELOCITIES);
    if (isVelocityBlock(velocities) && orderedAtoms.some(atom => Object.hasOwn(velocities.rows, atom.id))) {
      lines.push(velocities.mode);
      for (const atom of orderedAtoms) {
        lines.push(velocities.rows[atom.id] ?? '0 0 0');
      }
    }
    return lines.join('\n');
  }

  private parseHeader(lines: string[]): ParsedHeader {
    if (lines.length < 8) {
      throw new Error('Invalid POSCAR format');
    }

    const name = (lines[0] || '').trim();
    const rawA = this.parseVector(lines[2] || '');
    const rawB = this.parseVector(lines[3] || '');
    const rawC = this.parseVector(lines[4] || '');
    const rawVectors = [rawA, rawB, rawC];
    const cartesianScale = vaspScale(this.tokenizeDataLine(lines[1]), rawVectors);
    if (!cartesianScale) { throw new Error('POSCARParser lines 2–5: invalid scaling factors or singular lattice'); }
    const latticeVectors = rawVectors.map(row => row.map((value, axis) => value * cartesianScale[axis]));

    let index = 5;
    const firstDataTokens = this.tokenizeDataLine(lines[index] || '');
    if (firstDataTokens.length === 0) {
      throw new Error('Invalid POSCAR format: missing element/count line');
    }

    let elements: string[] = [];
    let counts: number[] = [];
    if (this.tokensAreAllIntegers(firstDataTokens)) {
      counts = firstDataTokens.map(Number);
      elements = this.parseElementsFromTitle(name, counts.length);
    } else {
      elements = this.parseElementTokens(firstDataTokens);
      index += 1;
      const countTokens = this.tokenizeDataLine(lines[index] || '');
      if (!this.tokensAreAllIntegers(countTokens)) {
        throw new Error(`POSCARParser line ${index + 1}: expected integer atom counts`);
      }
      counts = countTokens.map(Number);
    }

    if (counts.length === 0 || counts.some(value => !Number.isSafeInteger(value) || value < 0)) {
      throw new Error('Invalid POSCAR format: missing atom counts');
    }
    if (elements.length < counts.length) {
      const fromTitle = this.parseElementsFromTitle(name, counts.length);
      if (fromTitle.length >= counts.length) {
        elements = fromTitle;
      }
    }
    while (elements.length < counts.length) {
      elements.push('X');
    }
    if (elements.length > counts.length) {
      elements = elements.slice(0, counts.length);
    }

    index += 1;
    let hasSelectiveDynamics = false;
    const lineAtIndex = (lines[index] || '').trim();
    if (lineAtIndex && lineAtIndex[0].toLowerCase() === 's') {
      hasSelectiveDynamics = true;
      index += 1;
    }

    let coordinateMode: POSCARCoordinateMode = 'direct';
    const modeTokens = this.tokenizeDataLine(lines[index] || '');
    const firstToken = (modeTokens[0] || '').toLowerCase();
    const looksLikeCoordinate =
      modeTokens.length >= 3 &&
      Number.isFinite(this.parseNumber(modeTokens[0])) &&
      Number.isFinite(this.parseNumber(modeTokens[1])) &&
      Number.isFinite(this.parseNumber(modeTokens[2]));
    if (!looksLikeCoordinate) {
      if (firstToken.startsWith('c') || firstToken.startsWith('k')) {
        coordinateMode = 'cartesian';
      } else {
        coordinateMode = 'direct';
      }
      index += 1;
    }

    return {
      name,
      latticeVectors,
      cartesianScale,
      elements,
      counts,
      hasSelectiveDynamics,
      coordinateMode,
      atomStartLine: index,
    };
  }

  private parseVector(line: string): number[] {
    const values = this.tokenizeDataLine(line).slice(0, 3).map((token) => this.parseNumber(token));
    if (values.length !== 3 || values.some((value) => !Number.isFinite(value))) {
      throw new Error('Invalid POSCAR format: invalid lattice vector');
    }
    return values;
  }

  private tokenizeDataLine(line: string): string[] {
    const cleaned = this.stripComment(line);
    if (!cleaned) {
      return [];
    }
    return cleaned.trim().split(/\s+/).filter((token) => token.length > 0);
  }

  private stripComment(line: string): string {
    const raw = (line || '').trim();
    if (!raw) {
      return '';
    }
    const commentIndex = raw.indexOf('!');
    if (commentIndex >= 0) {
      return raw.slice(0, commentIndex).trim();
    }
    return raw;
  }

  private parseNumber(token: string): number {
    return scientificNumber(token);
  }

  private tokensAreAllIntegers(tokens: string[]): boolean {
    return tokens.length > 0 && tokens.every((token) => /^[-+]?\d+$/.test(token));
  }

  private parseElementTokens(tokens: string[]): string[] {
    const elements: string[] = [];
    for (const token of tokens) {
      const element = this.parseElementToken(token);
      if (element) {
        elements.push(element);
      }
    }
    return elements;
  }

  private parseElementToken(token: string): string | null {
    const cleaned = (token || '').replace(/^['"]|['"]$/g, '').trim();
    if (!cleaned) {
      return null;
    }

    const symbolMatch = cleaned.match(/[A-Za-z]+/);
    if (!symbolMatch) {
      return null;
    }
    const candidate = symbolMatch[0];
    const parsed = parseElement(candidate);
    return parsed || null;
  }

  private parseElementsFromTitle(title: string, expectedCount: number): string[] {
    const found: string[] = [];
    const matches = (title || '').match(/[A-Z][a-z]?/g) || [];
    for (const candidate of matches) {
      const symbol = parseElement(candidate);
      if (!symbol) {
        continue;
      }
      if (!found.includes(symbol)) {
        found.push(symbol);
      }
      if (found.length >= expectedCount) {
        break;
      }
    }
    return found;
  }

}
