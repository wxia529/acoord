import { FrameIndex } from './frameIndex.js';
import { Structure } from '../models/structure.js';
import {
  XYZParser,
  CIFParser,
  POSCARParser,
  GJFParser,
  ORCAParser,
  QEParser,
  XDATCARParser,
  OUTCARParser,
  PDBParser,
  STRUParser,
  ACoordParser,
  CellParser,
  CastepParser,
  SIESTAParser,
  OpenMXParser,
  StructureParser,
  QCSchemaParser, ChemicalJsonParser, PymatgenParser,
  XSFParser, CubeParser, MolParser, Mol2Parser,
  CP2KParser,
  ABINITParser,
  NWChemParser,
  LammpsDataParser,
  LammpsDumpParser,
  GROParser,
  GenParser, AimsParser, WannierParser,
  CoordParser, QChemParser,
} from './parsers/index.js';
import type { QEPositionUnit } from './parsers/qeParser.js';
import type { POSCARCoordinateMode } from './parsers/poscarParser.js';

export interface StructureSaveOptions {
  qePositionUnit?: QEPositionUnit;
  vaspCoordinateMode?: POSCARCoordinateMode;
}

interface FormatCapabilities {
  parser?: StructureParser;
  write: 'single' | 'trajectory' | 'none';
  label?: string;
  constraints?: 'full' | 'fixed';
  specialCenters?: boolean;
  molecularOnly?: boolean;
  geometryOnly?: boolean;
}

const FORMATS = new Map<string, FormatCapabilities>([
  ['xyz', { parser: new XYZParser(), write: 'trajectory', label: 'XYZ (.xyz)' }],
  ['cif', { parser: new CIFParser(), write: 'single', label: 'CIF (.cif)' }],
  ['poscar', { constraints: 'full', parser: new POSCARParser(), write: 'single', label: 'VASP POSCAR / .vasp' }],
  ['vasp', { constraints: 'full', parser: new POSCARParser(), write: 'single' }],
  ['gjf', { constraints: 'fixed', specialCenters: true, molecularOnly: true, parser: new GJFParser(), write: 'single', label: 'Gaussian input (.gjf)' }],
  ['com', { constraints: 'fixed', specialCenters: true, molecularOnly: true, parser: new GJFParser(), write: 'single' }],
  ['inp', { specialCenters: true, molecularOnly: true, parser: new ORCAParser(), write: 'single', label: 'ORCA input (.inp)' }],
  ['in', { constraints: 'full', parser: new QEParser(), write: 'single', label: 'QE input (.in)' }],
  ['pwi', { constraints: 'full', parser: new QEParser(), write: 'single' }],
  ['pwo', { parser: new QEParser(), write: 'none' }],
  ['xdatcar', { parser: new XDATCARParser(), write: 'trajectory', label: 'XDATCAR (.xdatcar)' }],
  ['outcar', { parser: new OUTCARParser(), write: 'none' }],
  ['pdb', { parser: new PDBParser(), write: 'single', label: 'PDB (.pdb)' }],
  ['stru', { constraints: 'full', specialCenters: true, parser: new STRUParser(), write: 'single', label: 'ABACUS STRU' }],
  ['acoord', { constraints: 'full', specialCenters: true, parser: new ACoordParser(), write: 'single', label: 'ACoord (.acoord)' }],
  ['cell', { constraints: 'full', parser: new CellParser(), write: 'single', label: 'CASTEP cell (.cell)' }],
  ['castep', { parser: new CastepParser(), write: 'none' }],
  ['fdf', { parser: new SIESTAParser(), write: 'single', label: 'SIESTA fdf (.fdf)' }],
  ['dat', { parser: new OpenMXParser(), write: 'single', label: 'OpenMX input (.dat)' }],
  ['cp2k', { parser: new CP2KParser(), write: 'single', geometryOnly: true, label: 'CP2K (.cp2k)' }],
  ['abi', { parser: new ABINITParser(), write: 'single', geometryOnly: true, label: 'ABINIT (.abi)' }],
  ['nw', { parser: new NWChemParser(), write: 'single', molecularOnly: true, geometryOnly: true, label: 'NWChem (.nw)' }],
  ['data', { parser: new LammpsDataParser(), write: 'single', geometryOnly: true, label: 'LAMMPS data (.data)' }],
  ['dump', { parser: new LammpsDumpParser(), write: 'trajectory', geometryOnly: true, label: 'LAMMPS dump (.dump)' }],
  ['lammpstrj', { parser: new LammpsDumpParser(), write: 'trajectory', geometryOnly: true }],
  ['gro', { parser: new GROParser(), write: 'trajectory', geometryOnly: true, label: 'GROMACS (.gro)' }],
  ['gen', { parser: new GenParser(), write: 'single', label: 'DFTB+ GEN (.gen)' }],
  ['aims', { parser: new AimsParser(), write: 'single', geometryOnly: true, constraints: 'full', label: 'FHI-aims (.aims)' }],
  ['win', { parser: new WannierParser(), write: 'single', geometryOnly: true, label: 'Wannier90 (.win)' }],
  ['coord', { parser: new CoordParser(), write: 'single', geometryOnly: true, constraints: 'fixed', label: 'xTB / Turbomole (.coord)' }],
  ['tmol', { parser: new CoordParser(), write: 'single', geometryOnly: true, constraints: 'fixed' }],
  ['qchem', { parser: new QChemParser(), write: 'single', geometryOnly: true, molecularOnly: true, label: 'Q-Chem (.qchem)' }],
  ['xsf', { parser: new XSFParser(), write: 'single', geometryOnly: true, label: 'XCrySDen (.xsf)' }],
  ['cube', { parser: new CubeParser(), write: 'none' }],
  ['cub', { parser: new CubeParser(), write: 'none' }],
  ['mol', { parser: new MolParser(), write: 'none' }],
  ['sdf', { parser: new MolParser(), write: 'none' }],
  ['mol2', { parser: new Mol2Parser(), write: 'none' }],
  ['qcjson', { parser: new QCSchemaParser(), write: 'none' }],
  ['cjson', { parser: new ChemicalJsonParser(), write: 'none' }],
  ['pmgjson', { parser: new PymatgenParser(), write: 'none' }],
  ['json', { write: 'none' }],
  // Generic logs use content detection.
  ['out', { write: 'none' }],
  ['log', { write: 'none' }],
]);

/**
 * Manage structure file I/O
 */
export class FileManager {
  private static readonly DEFAULT_NAME = 'Created by ACoord';

  /** Identify populated properties that this export cannot reliably round-trip. */
  static exportWarnings(frames: Structure[], format: string): string[] {
    const target = this.resolveFormat(format, '');
    const info = FORMATS.get(target);
    if (!info) { throw new Error(`Unknown export format: ${format}`); }
    const warnings = new Set<string>();
    if (info.geometryOnly) { warnings.add('Simulation settings and auxiliary data (geometry export only)'); }
    for (const frame of frames) {
      if (frame.metadata.has('bondOrders')) { warnings.add('Bond orders and types'); }
      if (frame.metadata.has('geometrySource')) { warnings.add('Original calculation settings'); }
      if (info.molecularOnly && frame.unitCell) { warnings.add('Periodic unit cell'); }
      if (frame.metadata.has('vasp.ionicVelocities') && target !== 'vasp' && target !== 'poscar') {
        warnings.add('VASP ionic velocities');
      }
      if (frame.bonds.length && target !== 'acoord') { warnings.add('Explicit bonds and bond styles'); }
      if (target !== 'stru' && frame.metadata.has('struAtomicSpecies')) {
        warnings.add('ABACUS species, pseudopotentials, orbitals and per-atom settings');
      }
      if (target !== 'xyz' && frame.metadata.has('xyzColumnIds')) { warnings.add('Extra XYZ columns'); }
      if (frame.metadata.has('energyEv') && !(target === 'xyz' && frame.metadata.has('xyzRawContent'))) {
        warnings.add('Original frame energies');
      }
      for (const [key, ids] of [['qeRawContent', ['in','pwi']], ['orcaRawContent', ['inp']],
        ['gjfRawContent', ['gjf','com']]] as const) {
        if (frame.metadata.has(key) && !ids.some(id => id === target)) { warnings.add('Calculation input sections'); }
      }
      for (const atom of frame.atoms) {
        if (atom.role !== 'real' && (!info.specialCenters || (target === 'stru' && atom.role === 'dummy'))) {
          warnings.add('Ghost or dummy atom identity');
        }
        const flags = atom.selectiveDynamics;
        if ((!info.constraints && atom.fixed) || (flags?.includes(false) && info.constraints !== 'full' &&
            !(info.constraints === 'fixed' && atom.fixed))) {
          warnings.add('Fixed atoms or directional constraints');
        }
      }
    }
    return [...warnings];
  }

  /** Whether the writer preserves all supplied frames. */
  static supportsTrajectoryExport(format: string): boolean {
    return FORMATS.get(this.resolveFormat(format, ''))?.write === 'trajectory';
  }

  static isReadOnlyFormat(filePath: string): boolean {
    const ext = this.getFileExtension(filePath).toLowerCase();
    return FORMATS.get(ext)?.write === 'none';
  }

  /**
   * Whether `filePath` is an ABACUS STRU file.
   *
   * A name that already has an extension is classified by that extension, so
   * only `.stru` matches (`structure.xyz` does not). An extensionless name
   * matches when it contains `STRU` (`STRU`, `STRU_relax`). Both cases use
   * the same rules as file-format detection.
   */
  static isStruFile(filePath: string): boolean {
    return this.getFileExtension(filePath) === 'stru';
  }

  /**
   * Load structure from file content
   */
  static loadStructure(
    filePath: string,
    content: string
  ): Structure {
    const structures = this.loadStructures(filePath, content);
    if (structures.length === 0) {
      throw new Error('No structure found in file');
    }
    return structures[0];
  }

  /** Index large editor trajectories. Conversion and library callers keep ordinary arrays. */
  static loadEditorFrames(filePath: string, content: string): Structure[] {
    if (content.length < 1024 * 1024 || /\.json$/i.test(filePath)) { return this.loadStructures(filePath, content); }
    const ext = this.detectFormat(filePath, content);
    const parser = (ext === 'out' || ext === 'log') && /Program PWSCF/i.test(content)
      ? FORMATS.get('pwo')?.parser : FORMATS.get(ext)?.parser;
    if (parser instanceof XYZParser || parser instanceof XDATCARParser ||
        parser instanceof OUTCARParser || parser instanceof QEParser ||
        parser instanceof LammpsDumpParser || parser instanceof GROParser) {
      const frames = parser.parseTrajectory(content, new FrameIndex(6, content));
      void frames[frames.length - 1];
      return frames;
    }
    return this.loadStructures(filePath, content);
  }

  static loadStructures(
    filePath: string,
    content: string
  ): Structure[] {
    const ext = this.detectFormat(filePath, content);
    const parser = this.selectParser(ext, content);

    if (!parser) {
      throw new Error(`Unsupported file format: ${ext}`);
    }

    try {
      const structures = parser.parseTrajectory(content);
      for (const structure of structures) {
        if (FORMATS.get(ext)?.geometryOnly) { structure.metadata.set('geometrySource', ext); }
        this.ensureStructureName(structure, filePath);
      }
      return structures;
    } catch (error) {
      throw new Error(`Failed to parse ${ext} file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Resolve common input extensions using unambiguous geometry directives. */
  static detectFormat(filePath: string, content: string): string {
    const ext = this.getFileExtension(filePath);
    if (ext === 'json') {
      let data: unknown;
      try { data = JSON.parse(content); }
      catch { throw new Error('Invalid JSON structure file'); }
      if (data && typeof data === 'object') {
        if ('@module' in data && data['@module'] === 'pymatgen.core.structure') { return 'pmgjson'; }
        if ('schema_name' in data && String(data.schema_name).startsWith('qcschema_')) { return 'qcjson'; }
        if ('chemicalJson' in data || 'chemical json' in data) { return 'cjson'; }
      }
    }
    if (ext === 'in' || ext === 'inp') {
      if (/^\s*&(?:force_eval|subsys|coord)\b/im.test(content)) { return 'cp2k'; }
      if (/^\s*\$molecule\s*$/im.test(content)) { return 'qchem'; }
      if (/^\s*natom\s+[0-9]+/im.test(content) && /^\s*znucl\s/im.test(content)) { return 'abi'; }
      if (/^\s*geometry\b/im.test(content) && /^\s*end\s*$/im.test(content)) { return 'nw'; }
    }
    return ext;
  }

  private static selectParser(ext: string, content: string): StructureParser | null {

    const directParser = FORMATS.get(ext)?.parser;
    if (directParser) {
      return directParser;
    }

    if (ext === 'out' || ext === 'log') {
      const parsersToTry: StructureParser[] = [
        FORMATS.get('in')?.parser,
        FORMATS.get('inp')?.parser,
        FORMATS.get('gjf')?.parser,
      ].filter((parser): parser is StructureParser => parser !== undefined);

      for (const parser of parsersToTry) {
        try {
          const result = parser.parseTrajectory(content);
          if (result && result.length > 0) {
            return parser;
          }
        } catch {
          continue;
        }
      }
    }

    return null;
  }

  /** In-place saves must preserve the complete document, including inactive frames. */
  static serializeDocument(filePath: string, active: Structure, frames: Structure[]): string {
    const format = this.resolveFormat(filePath, 'xyz');
    if (FORMATS.get(format)?.geometryOnly || (active.metadata.has('geometrySource') && ['in', 'inp'].includes(format))) {
      throw new Error('This reader imports geometry only. Use Save As to avoid overwriting source data.');
    }
    const output = frames.length > 1 ? frames : [active];
    if (output.length > 1 && !this.supportsTrajectoryExport(format)) {
      throw new Error('Cannot overwrite a trajectory with one frame. Use Save As.');
    }
    if (!FrameIndex.lookup(output)) {
      for (const frame of output) { this.ensureStructureName(frame, filePath); }
    }
    return this.saveStructures(output, format);
  }

  /**
   * Save structure to file content
   */
  static saveStructure(
    structure: Structure,
    format: string,
    options?: StructureSaveOptions
  ): string {
    return this.saveStructures([structure], format, options);
  }

  static saveStructures(
    structures: Structure[],
    format: string,
    options?: StructureSaveOptions
  ): string {
    if (!structures || structures.length === 0) {
      throw new Error('No structure available to save');
    }
    const ext = this.resolveFormat(format);
    const parser = FORMATS.get(ext)?.parser;

    if (!parser) {
      throw new Error(`Unsupported export format: ${ext}`);
    }
    if (FORMATS.get(ext)?.write === 'none') {
      throw new Error(`Unsupported export format: ${ext}`);
    }

    if (structures.length > 1 && !this.supportsTrajectoryExport(ext)) {
      throw new Error(`Cannot write multiple frames to ${ext}. Select a single frame.`);
    }

    if (parser instanceof QEParser && options?.qePositionUnit) {
      return parser.serializeWithPositionUnit(structures[0], options.qePositionUnit);
    }
    if (parser instanceof POSCARParser && options?.vaspCoordinateMode) {
      return parser.serializeWithCoordinateMode(structures[0], options.vaspCoordinateMode);
    }
    return parser.serializeTrajectory(structures);
  }

  static ensureStructureName(structure: Structure, _filePath?: string) {
    const current = (structure.name || '').trim();
    if (current) {
      return;
    }

    structure.name = this.DEFAULT_NAME;
  }

  /**
   * Get supported formats
   */
  static getSupportedFormats(): string[] {
    return [...FORMATS.keys()].filter(id => FORMATS.get(id)?.write !== 'none');
  }

  /** One menu entry per writable format, excluding filename aliases. */
  static getExportOptions(): { id: string; label: string }[] {
    return this.getSupportedFormats().flatMap(id => {
      const label = FORMATS.get(id)?.label;
      return label ? [{ id, label }] : [];
    });
  }

  /**
   * Resolve a format string or file path into a supported format
   */
  static resolveFormat(input: string, fallback: string = 'xyz'): string {
    const trimmed = (input || '').trim();
    if (!trimmed) {
      return fallback;
    }
    const ext = this.getFileExtension(trimmed).toLowerCase();
    if (ext) {
      return ext;
    }
    const lowered = trimmed.toLowerCase();
    if (FORMATS.has(lowered)) {
      return lowered;
    }
    return fallback;
  }

  /**
   * Get file extension
   */
  private static getFileExtension(filePath: string): string {
    const baseName = filePath.split(/[/\\]/).pop() || '';
    if (/(?:^|\.)(?:poscar|contcar)(?:\s*\(\d+\))?$/i.test(baseName)) { return 'poscar'; }
    if (/(?:^|\.)vasp(?:\s*\(\d+\))?$/i.test(baseName)) { return 'vasp'; }
    if (/^geometry\.in(?:\.next_step)?$/i.test(baseName)) { return 'aims'; }
    if (/^coord$/i.test(baseName)) { return 'coord'; }
    const dotIndex = baseName.lastIndexOf('.');

    if (dotIndex > 0 && dotIndex < baseName.length - 1) {
      const suffix = baseName.slice(dotIndex + 1).toLowerCase();
      return suffix === 'orca' ? 'inp' : suffix;
    }

    const upper = baseName.toUpperCase();

    if (upper.includes('STRU')) {
      return 'stru';
    }
    if (upper.includes('OUTCAR')) {
      return 'outcar';
    }
    if (upper.includes('XDATCAR')) {
      return 'xdatcar';
    }
    if (upper.includes('POSCAR') || upper.includes('CONTCAR')) {
      return 'poscar';
    }

    return '';
  }
}
