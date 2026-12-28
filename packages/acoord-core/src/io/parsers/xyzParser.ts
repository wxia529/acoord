import { scientificNumber } from '../../utils/parserUtils.js';
import type { FrameIndex } from '../frameIndex.js';
import { Structure } from '../../models/structure.js';
import { Atom } from '../../models/atom.js';
import { UnitCell } from '../../models/unitCell.js';
import { parseElement, getDefaultAtomRadius } from '../../utils/elementData.js';
import { BRIGHT_SCHEME } from '../../config/presets/color-schemes/index.js';
import { StructureParser } from './structureParser.js';
import { formatCoordinateTriplet } from '../../utils/coordinateFormat.js';

/**
 * XYZ file format parser
 * Format:
 * <number_of_atoms>
 * <comment>
 * <element> <x> <y> <z>
 * ...
 */
export class XYZParser extends StructureParser {
  parse(content: string): Structure {
    const frames = this.parseTrajectory(content);
    if (frames.length === 0) {
      throw new Error('Invalid XYZ format: no frame found');
    }
    return frames[0];
  }

  parseTrajectory(content: string, indexStore?: FrameIndex): Structure[] {
    if (indexStore) {
      let start = 0;
      const next = (): string => {
        const end = content.indexOf('\n', start);
        const line = content.slice(start, end < 0 ? content.length : end).trim();
        start = end < 0 ? content.length : end + 1;
        return line;
      };
      while (start < content.length) {
        const offset = start;
        const row = next();
        if (!row) { continue; }
        const count = /^\d+$/.test(row) ? Number(row) : NaN;
        if (!Number.isSafeInteger(count) || count <= 0 || start >= content.length) {
          throw new Error(`XYZParser: invalid frame at offset ${offset}`);
        }
        const comment = next();
        for (let i = 0; i < count; i++) {
          if (start >= content.length) { throw new Error(`XYZParser: expected ${count} atom rows`); }
          const end = content.indexOf('\n', start);
          start = end < 0 ? content.length : end + 1;
        }
        const stop = start;
        indexStore.add(() => this.parse(content.slice(offset, stop)), this.readEnergy(comment));
      }
      if (!indexStore.frames.length) { throw new Error('XYZParser: no frames'); }
      return indexStore.frames;
    }
    const lines = content.split(/\r?\n/);
    const frames: Structure[] = [];
    let i = 0;

    while (i < lines.length) {
      while (i < lines.length && !lines[i].trim()) {
        i++;
      }
      if (i >= lines.length) {
        break;
      }

      const atomCount = /^\d+$/.test(lines[i].trim()) ? Number(lines[i]) : NaN;
      if (!Number.isSafeInteger(atomCount) || atomCount <= 0) {
        throw new Error(`XYZParser line ${i + 1}: expected atom count`);
      }
      if (i + 1 >= lines.length) {
        throw new Error(`XYZParser line ${i + 2}: missing comment line`);
      }

      const comment = lines[i + 1] || '';
      const structure = new Structure(comment || '');
      const energy = this.readEnergy(comment);
      if (energy !== undefined) { structure.metadata.set('energyEv', energy); }
      const latticeVectors = this.parseLatticeFromComment(comment);
      if (latticeVectors) {
        structure.isCrystal = true;
        structure.unitCell = this.unitCellFromLattice(latticeVectors);
      }

      // Store raw content in metadata for serialization (Strategy 1)
      // Save the complete frame content
      const frameStart = i;
      const frameEnd = i + 2 + atomCount;
      const frameContent = lines.slice(frameStart, Math.min(frameEnd, lines.length)).join('\n');
      structure.metadata.set('xyzRawContent', frameContent);

      const properties = this.parsePropertiesFromComment(comment);
      const speciesIndex = properties?.speciesIndex ?? 0;
      const positionIndex = properties?.positionIndex ?? 1;

      const start = i + 2;
      const end = Math.min(lines.length, start + atomCount);
      for (let lineIndex = start; lineIndex < end; lineIndex++) {
        const parts = lines[lineIndex].trim().split(/\s+/);
        if (parts.length < 4) {
          continue;
        }

        const elementToken = parts[speciesIndex];
        const element = parseElement(elementToken);
        if (!element) {
          continue;
        }

        const x = scientificNumber(parts[positionIndex]);
        const y = scientificNumber(parts[positionIndex + 1]);
        const z = scientificNumber(parts[positionIndex + 2]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          continue;
        }
        structure.addAtom(new Atom(element, x, y, z, undefined, {
          color: BRIGHT_SCHEME.colors[element] || '#C0C0C0',
          radius: getDefaultAtomRadius(element),
        }));
      }

      if (structure.atoms.length !== atomCount) {
        throw new Error(`XYZParser line ${start + 1}: expected ${atomCount} valid atom rows`);
      }
      if (lines.slice(start, end).some(line => line.trim().split(/\s+/).length > 4)) {
        structure.metadata.set('xyzColumnIds', structure.atoms.map(atom => atom.id));
      }
      frames.push(structure);
      i = start + atomCount;
    }

    if (frames.length === 0) {
      throw new Error('Invalid XYZ format: no frame found');
    }

    return frames;
  }

  private readEnergy(comment: string): number | undefined {
    const energy = comment.match(/(?:^|\s)energy(?:_ev)?\s*=\s*([+\-.\dEe]+)(?:\s+eV)?(?=\s|$)/i);
    if (energy && !/\b(?:Ry|Ha|Hartree)\b/i.test(comment)) {
      return Number(energy[1]);
    }
    return undefined;
  }

  serialize(structure: Structure): string {
    return this.serializeTrajectory([structure]);
  }

  serializeTrajectory(structures: Structure[]): string {
    if (!structures || structures.length === 0) {
      return '';
    }

    const chunks: string[] = [];
    for (const structure of structures) {
      chunks.push(this.serializeSingleFrame(structure));
    }
    return chunks.join('\n');
  }

  private serializeSingleFrame(structure: Structure): string {
    // Strategy 1: Use saved raw content and replace coordinate section
    const savedRawContent = structure.metadata.get('xyzRawContent') as string | undefined;
    if (!savedRawContent) {
      // Fallback to default generation if no raw content saved
      return this.generateDefaultXYZ(structure);
    }

    // Replace comment and coordinate section
    return this.replaceXYZSections(savedRawContent, structure);
  }

  private generateDefaultXYZ(structure: Structure): string {
    const lines: string[] = [];
    lines.push(structure.atoms.length.toString());
    let comment = structure.name || 'Structure';
    if (structure.unitCell) {
      const vectors = structure.unitCell.getLatticeVectors();
      const lattice = vectors
        .flat()
        .map((value) => value.toFixed(10))
        .join(' ');
      const pbc = 'T T T';
      const properties = 'Properties=species:S:1:pos:R:3';
      comment = `${comment} Lattice="${lattice}" ${properties} pbc="${pbc}"`;
    }
    lines.push(comment);

    for (const atom of structure.atoms) {
      lines.push(
        `${atom.element.padEnd(4)}  ${formatCoordinateTriplet([atom.x, atom.y, atom.z])}`
      );
    }

    return lines.join('\n');
  }

  private replaceXYZSections(rawContent: string, structure: Structure): string {
    const lines = rawContent.split(/\r?\n/);
    const resultLines: string[] = [];

    // Line 0: atom count (update to current atom count)
    resultLines.push(structure.atoms.length.toString());

    let comment = lines[1] ?? '';
    const properties = this.parsePropertiesFromComment(comment);
    const ids = structure.metadata.get('xyzColumnIds');
    if (Array.isArray(ids) && (ids.length !== structure.atoms.length ||
        structure.atoms.some((atom, index) => ids[index] !== atom.id))) {
      throw new Error('XYZ: cannot safely match extra columns after adding, deleting or reordering atoms.');
    }
    const lattice = this.parseLatticeFromComment(comment);
    if (structure.unitCell && (!lattice ||
        !this.sameCell(this.unitCellFromLattice(lattice), structure.unitCell))) {
      const field = `Lattice="${structure.unitCell.getLatticeVectors().flat().join(' ')}"`;
      comment = lattice ? comment.replace(/Lattice\s*=\s*"[^"]+"/i, field) : `${comment} ${field}`.trim();
    } else if (lattice && !structure.unitCell) {
      comment = comment.replace(/Lattice\s*=\s*"[^"]+"/i, '').replace(/pbc\s*=\s*"[^"]+"/i, '').trim();
    }
    resultLines.push(comment);
    structure.atoms.forEach((atom, index) => {
      const xyz = formatCoordinateTriplet([atom.x, atom.y, atom.z]);
      if (properties || Array.isArray(ids)) {
        const fields = lines[index + 2]?.trim().split(/\s+/) ?? [];
        fields[properties?.speciesIndex ?? 0] = atom.element;
        fields.splice(properties?.positionIndex ?? 1, 3, ...xyz.trim().split(/\s+/));
        resultLines.push(fields.join(' '));
      } else {
        resultLines.push(`${atom.element.padEnd(4)}  ${xyz}`);
      }
    });

    return resultLines.join('\n');
  }

  private sameCell(a: UnitCell, b: UnitCell): boolean {
    const other = b.getLatticeVectors().flat();
    return a.getLatticeVectors().flat().every((value, i) => Math.abs(value - other[i]) < 1e-10);
  }

  private parseLatticeFromComment(comment: string): number[][] | null {
    const match = comment.match(/Lattice\s*=\s*"([^"]+)"/i);
    if (!match) {
      return null;
    }
    const values = match[1]
      .trim()
      .split(/\s+/)
      .map((value) => parseFloat(value))
      .filter((value) => Number.isFinite(value));
    if (values.length !== 9) {
      return null;
    }
    return [
      [values[0], values[1], values[2]],
      [values[3], values[4], values[5]],
      [values[6], values[7], values[8]],
    ];
  }

  private unitCellFromLattice(vectors: number[][]): UnitCell {
    return UnitCell.fromVectors(vectors);
  }

  private parsePropertiesFromComment(comment: string): { speciesIndex: number; positionIndex: number } | null {
    const match = comment.match(/Properties\s*=\s*([^\s]+)/i);
    if (!match) {
      return null;
    }
    const spec = match[1].trim();
    const parts = spec.split(':');
    const fields: Array<{ name: string; count: number }> = [];
    for (let i = 0; i + 2 < parts.length; i += 3) {
      const name = parts[i].toLowerCase();
      const count = parseInt(parts[i + 2], 10);
      if (!Number.isFinite(count)) {
        continue;
      }
      fields.push({ name, count });
    }
    if (fields.length === 0) {
      return null;
    }
    let speciesIndex = -1;
    let positionIndex = -1;
    let cursor = 0;
    for (const field of fields) {
      if (field.name === 'species' || field.name === 'element') {
        speciesIndex = cursor;
      }
      if (field.name === 'pos') {
        positionIndex = cursor;
      }
      cursor += field.count;
    }
    if (speciesIndex < 0 || positionIndex < 0) {
      return null;
    }
    return { speciesIndex, positionIndex };
  }
}
