/**
 * Shared message protocol between extension and webview.
 *
 * This is the single source of truth for all message types exchanged via
 * postMessage.  Both the extension (Node / VS Code API) and the webview
 * (browser / esbuild bundle) import from this file.
 *
 * IMPORTANT: This file must NOT import from any extension-only or
 * webview-only module.  It may only contain plain TypeScript interfaces,
 * types, and constants.
 */

// ============================================================================
// Wire-format data types
// ============================================================================
// These describe the JSON shapes that actually travel over postMessage.

/** Scientific figure settings shared by both clients. */
export interface WireFigureOptions {
  format: 'acoord.style/1';
  preset: 'vesta';
  rotate: [number, number, number];
  elements?: Record<string, {color?: string; scale?: number}>;
  boundary: 'cell' | 'closed' | 'complete';
  style: 'ball-stick' | 'spacefill';
  view: 'top' | 'side' | 'end';
  cell: boolean;
}

/** Resolved physical coordinates, colors and topology for the WebGL adapter. */
export interface WireFigure {
  positions: [number, number, number][];
  colors: [number, number, number][];
  radii: number[];
  bonds: [number, number, boolean][];
  cell: [number, number, number][];
  counts: [number, number, number];
  material: Record<string, number>;
}

export interface FigureRequest {
  command: 'requestFigure';
  request: number;
  options: WireFigureOptions;
}

export type FigureReply = { command: 'figureReady'; request: number } &
  ({ data: WireFigure } | { error: string });

export interface WireAtom {
  id: string;
  element: string;
  color: string;
  position: [number, number, number];
  fractionalPosition?: [number, number, number];
  radius: number;
  selected?: boolean;
  selectable?: boolean;
  fixed?: boolean;
  role?: 'real' | 'dummy' | 'ghost';
  sourceLabel?: string;
  displayLabel?: string;
}

/**
 * Clipboard data for cross-window copy/paste operations.
 * Stored in global clipboard manager shared across all editor sessions.
 */
export interface WireClipboardData {
  sourceSession: string;
  sourceDocument: string;
  timestamp: number;
  atoms: WireAtom[];
  offset: { x: number; y: number; z: number };
}

export interface WireBond {
  key: string;
  atomId1: string;
  atomId2: string;
  start: [number, number, number];
  end: [number, number, number];
  radius: number;
  color: string;
  color1?: string;
  color2?: string;
  selected?: boolean;
  /**
   * Present and true for cross-boundary periodic half-stubs.
   * When set, `end` is a fixed geometric midpoint at the cell boundary rather
   * than another atom's position.  The renderer uses this to avoid recomputing
   * the stub endpoint from live atom positions during drag previews.
   */
  periodicStub?: true;
  displayOnly?: boolean;
}

export interface WireUnitCellEdge {
  start: [number, number, number];
  end: [number, number, number];
  radius?: number;
  color?: string;
}

export interface WireUnitCell {
  corners?: [number, number, number][];
  edges: WireUnitCellEdge[];
}

export interface WireUnitCellParams {
  a: number;
  b: number;
  c: number;
  alpha: number;
  beta: number;
  gamma: number;
}

/**
 * Atom color scheme as it appears on the wire.
 *
 * Used for import/export and manager communication.
 */
export interface WireColorScheme {
  id: string;
  name: string;
  description?: string;
  colors: Record<string, string>;
}

/**
 * Full color scheme with metadata (extension-side only).
 */
export interface ColorScheme extends WireColorScheme {
  isPreset: boolean;
  isReadOnly?: boolean;
  version: number;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
}

export interface WireLightConfig {
  intensity: number;
  color: string;
  /** Flat position fields (webview format) */
  x: number;
  y: number;
  z: number;
}

export type BondSchemeId = 'all' | 'no-sf-shell';

/**
 * Display settings as they appear on the wire.
 *
 * All fields are optional so that partial updates can be sent.
 * This interface is the single source of truth for display settings;
 * the extension-side DisplaySettings type is derived from this.
 */
export interface WireDisplaySettings {
  showAxes?: boolean;
  backgroundColor?: string;
  unitCellColor?: string;
  unitCellThickness?: number;
  unitCellLineStyle?: 'solid' | 'dashed';
  currentColorScheme?: string;
  currentRadiusScale?: number;
  currentColorByElement?: Record<string, string>;
  currentRadiusByElement?: Record<string, number>;
  manualScale?: number;
  autoScaleEnabled?: boolean;
  bondThicknessScale?: number;
  bondScheme?: BondSchemeId;
  viewZoom?: number;
  scaleAtomsWithLattice?: boolean;
  projectionMode?: 'orthographic' | 'perspective';
  lightingEnabled?: boolean;
  ambientIntensity?: number;
  ambientColor?: string;
  shininess?: number;
  keyLight?: WireLightConfig;
  fillLight?: WireLightConfig;
  rimLight?: WireLightConfig;
}

/**
 * Full render payload sent from extension to webview.
 */
export interface WireRenderData {
  /** Display-only images. siteIds maps each instance to its editable atom. */
  vesta?: WireFigure & { siteIds: string[]; options: WireFigureOptions };
  viewportWarning?: string;
  atoms: WireAtom[];
  bonds: WireBond[];
  renderAtoms: WireAtom[];
  renderBonds: WireBond[];
  unitCell: WireUnitCell | null;
  unitCellParams: WireUnitCellParams | null;
  supercell: [number, number, number];
  selectedAtomId?: string;
  selectedAtomIds: string[];
  selectedBondKey?: string;
  selectedBondKeys: string[];
  trajectoryFrameIndex: number;
  trajectoryFrameCount: number;
}

// ============================================================================
// Extension -> Webview Messages
// ============================================================================

export interface RenderMessage {
  command: 'render';
  /** Base geometry is sent once for an unreplicated cell. */
  reuseBaseGeometry?: boolean;
  /** Original calculation energies, sent on trajectory load only. */
  energySeries?: { values: (number | null)[]; minIndex: number; max: number };
  data: WireRenderData;
  displaySettings?: WireDisplaySettings;
}

export interface ImageSavedMessage {
  command: 'imageSaved';
  data: {
    fileName: string;
  };
}

export interface ImageSaveFailedMessage {
  command: 'imageSaveFailed';
  data: {
    reason: string;
  };
}

export interface ColorSchemesLoadedMessage {
  command: 'colorSchemesLoaded';
  presets: Array<{ id: string; name: string; description?: string }>;
  user: Array<{ id: string; name: string; description?: string }>;
}

export interface ColorSchemeLoadedMessage {
  command: 'colorSchemeLoaded';
  scheme: WireColorScheme | null;
}

export interface ColorSchemeSavedMessage {
  command: 'colorSchemeSaved';
  scheme: {
    id: string;
    name: string;
  } | null;
}

export interface ColorSchemeErrorMessage {
  command: 'colorSchemeError';
  error: string;
}

/**
 * All messages sent from extension to webview.
 */
export type ExtensionToWebviewMessage =
  | FigureReply
  | MousePreviewMessage
  | RenderMessage
  | { command: 'selectionChanged'; selectedAtomIds: string[]; selectedBondKeys: string[] }
  | ImageSavedMessage
  | ImageSaveFailedMessage
  | ColorSchemesLoadedMessage
  | ColorSchemeLoadedMessage
  | ColorSchemeSavedMessage
  | ColorSchemeErrorMessage;

// ============================================================================
// Webview -> Extension Messages
// ============================================================================

export interface GetStateMessage {
  command: 'getState';
}

export interface SetTrajectoryFrameMessage {
  command: 'setTrajectoryFrame';
  frameIndex: number;
}

export interface MouseEditMessage {
  command: 'mouseEdit';
  request: number;
  finish: boolean;
  edit: {
    ids: string[];
    kind: 'move' | 'distance' | 'angle' | 'dihedral';
    delta: [number, number, number];
    snap: 'none' | 'grid' | 'lattice' | 'angle';
  };
}

export interface MousePreviewMessage {
  command: 'mousePreview';
  request: number;
  atomPositions: SetAtomsPositionsMessage['atomPositions'];
  error?: string;
}

export interface BeginDragMessage {
  command: 'beginDrag';
  atomId: string;
}

export interface EndDragMessage {
  command: 'endDrag';
  cancelled?: boolean;
}

export interface UndoMessage {
  command: 'undo';
}

export interface RedoMessage {
  command: 'redo';
}

export interface SelectAtomMessage {
  command: 'selectAtom';
  atomId: string;
  add?: boolean;
}

export interface SetSelectionMessage {
  command: 'setSelection';
  atomIds: string[];
}

export interface SelectBondMessage {
  command: 'selectBond';
  bondKey?: string;
  add?: boolean;
}

export interface SetBondSelectionMessage {
  command: 'setBondSelection';
  bondKeys: string[];
}

export interface ToggleUnitCellMessage {
  command: 'toggleUnitCell';
}

export interface SetUnitCellMessage {
  command: 'setUnitCell';
  params: WireUnitCellParams;
  scaleAtoms?: boolean;
}

export interface ClearUnitCellMessage {
  command: 'clearUnitCell';
}

export interface CenterToUnitCellMessage {
  command: 'centerToUnitCell';
}

export interface SetSupercellMessage {
  command: 'setSupercell';
  supercell: [number, number, number];
}

export interface AddAtomMessage {
  command: 'addAtom';
  element: string;
  x: number;
  y: number;
  z: number;
}

export interface InsertDummyAtomMessage {
  command: 'insertDummyAtom';
  atomIds: string[];
  centerMode: 'geometry' | 'mass';
}

export interface InsertGhostAtomMessage {
  command: 'insertGhostAtom';
  atomIds: string[];
  centerMode: 'geometry' | 'mass';
  basisElement?: string;
  normalOffset?: number;
}

export interface DeleteAtomMessage {
  command: 'deleteAtom';
  atomId: string;
}

export interface DeleteAtomsMessage {
  command: 'deleteAtoms';
  atomIds: string[];
}

export interface MoveAtomMessage {
  command: 'moveAtom';
  atomId: string;
  x: number;
  y: number;
  z: number;
  preview?: boolean;
}

export interface MoveGroupMessage {
  command: 'moveGroup';
  atomIds: string[];
  dx: number;
  dy: number;
  dz: number;
  preview?: boolean;
}

export interface RotateGroupMessage {
  command: 'rotateGroup';
  atomIds: string[];
  pivot: [number, number, number];
  axis: [number, number, number];
  angle: number;
  preview?: boolean;
}

export interface SetAtomsPositionsMessage {
  command: 'setAtomsPositions';
  atomPositions: Array<{
    id: string;
    x: number;
    y: number;
    z: number;
  }>;
  preview?: boolean;
}

export interface CopyAtomsMessage {
  command: 'copyAtoms';
  atomIds: string[];
  offset: {
    x: number;
    y: number;
    z: number;
  };
}

export interface CopySelectionMessage {
  command: 'copySelection';
  atomIds: string[];
}

export interface PasteSelectionMessage {
  command: 'pasteSelection';
  offset?: {
    x: number;
    y: number;
    z: number;
  };
}

export interface ChangeAtomsMessage {
  command: 'changeAtoms';
  atomIds: string[];
  element: string;
}

export interface SetAtomColorMessage {
  command: 'setAtomColor';
  atomIds: string[];
  color: string;
}

export interface SetAtomRadiusMessage {
  command: 'setAtomRadius';
  atomIds: string[];
  radius: number;
}

export interface SetAtomFixedMessage {
  command: 'setAtomFixed';
  atomIds: string[];
  fixed: boolean;
}

export interface SetCovalentRadiusMessage {
  command: 'setCovalentRadius';
  atomIds: string[];
}

export interface ApplyDisplaySettingsMessage {
  command: 'applyDisplaySettings';
  atomIds: string[];
}

export interface UpdateDisplaySettingsMessage {
  command: 'updateDisplaySettings';
  settings: WireDisplaySettings;
}

export interface UpdateAtomMessage {
  command: 'updateAtom';
  atomId: string;
  element?: string;
  x?: number;
  y?: number;
  z?: number;
  fractionalPosition?: [number, number, number];
}

export interface SetBondLengthMessage {
  command: 'setBondLength';
  atomIds: string[];
  length: number;
}

export interface SetBondRadiusMessage {
  command: 'setBondRadius';
  bondKeys: string[];
  radius: number;
}

export interface SetGlobalBondRadiusMessage {
  command: 'setGlobalBondRadius';
  radius: number;
}

export interface SetBondColorMessage {
  command: 'setBondColor';
  bondKeys: string[];
  color: string;
}

export interface CreateBondMessage {
  command: 'createBond';
  atomIds: string[];
}

export interface DeleteBondMessage {
  command: 'deleteBond';
  bondKey?: string;
  atomIds?: string[];
  bondKeys?: string[];
}

export interface CalculateBondsMessage {
  command: 'calculateBonds';
  scheme?: BondSchemeId;
}

export interface ClearBondsMessage {
  command: 'clearBonds';
}

export interface SetBondSchemeMessage {
  command: 'setBondScheme';
  scheme: BondSchemeId;
}

export interface SaveStructureMessage {
  command: 'saveStructure';
}

export interface SaveStructureAsMessage {
  command: 'saveStructureAs';
}

export interface SaveRenderedImageMessage {
  command: 'saveRenderedImage';
  dataUrl: string;
  suggestedName?: string;
  width?: number;
  height?: number;
}

export interface OpenSourceMessage {
  command: 'openSource';
}

export interface ReloadStructureMessage {
  command: 'reloadStructure';
}

export interface GetColorSchemesMessage {
  command: 'getColorSchemes';
}

export interface LoadColorSchemeMessage {
  command: 'loadColorScheme';
  schemeId: string;
}

export interface PromptSaveColorSchemeMessage {
  command: 'promptSaveColorScheme';
  /** Colors from the webview's current state; used as fallback if the extension
   *  cannot resolve colors from the active scheme id in session.displaySettings. */
  colors?: Record<string, string>;
}

export interface SaveColorSchemeMessage {
  command: 'saveColorScheme';
  name: string;
  colors: Record<string, string>;
  description?: string;
}

export interface DeleteColorSchemeMessage {
  command: 'deleteColorScheme';
  schemeId: string;
}

export interface ExportColorSchemeMessage {
  command: 'exportColorScheme';
  schemeId: string;
}

export interface ImportColorSchemeMessage {
  command: 'importColorScheme';
}

/**
 * All messages sent from webview to extension.
 */
export type WebviewToExtensionMessage =
  | { command: 'saveFigureStyle'; options: WireFigureOptions }
  | { command: 'setViewportStyle'; options: WireFigureOptions | null }
  | FigureRequest
  | MouseEditMessage
  | GetStateMessage
  | SetTrajectoryFrameMessage
  | BeginDragMessage
  | EndDragMessage
  | UndoMessage
  | RedoMessage
  | SelectAtomMessage
  | SetSelectionMessage
  | SelectBondMessage
  | SetBondSelectionMessage
  | ToggleUnitCellMessage
  | SetUnitCellMessage
  | ClearUnitCellMessage
  | CenterToUnitCellMessage
  | SetSupercellMessage
  | AddAtomMessage
  | InsertDummyAtomMessage
  | InsertGhostAtomMessage
  | DeleteAtomMessage
  | DeleteAtomsMessage
  | MoveAtomMessage
  | MoveGroupMessage
  | RotateGroupMessage
  | SetAtomsPositionsMessage
  | CopyAtomsMessage
  | CopySelectionMessage
  | PasteSelectionMessage
  | ChangeAtomsMessage
  | SetAtomColorMessage
  | SetAtomRadiusMessage
  | SetAtomFixedMessage
  | SetCovalentRadiusMessage
  | ApplyDisplaySettingsMessage
  | UpdateDisplaySettingsMessage
  | UpdateAtomMessage
  | SetBondLengthMessage
  | SetBondRadiusMessage
  | SetGlobalBondRadiusMessage
  | SetBondColorMessage
  | CreateBondMessage
  | DeleteBondMessage
  | CalculateBondsMessage
  | ClearBondsMessage
  | SetBondSchemeMessage
  | SaveStructureMessage
  | SaveStructureAsMessage
  | SaveRenderedImageMessage
  | OpenSourceMessage
  | ReloadStructureMessage
  | GetColorSchemesMessage
  | LoadColorSchemeMessage
  | PromptSaveColorSchemeMessage
  | SaveColorSchemeMessage
  | DeleteColorSchemeMessage
  | ExportColorSchemeMessage
  | ImportColorSchemeMessage;

// ============================================================================
// Utility types
// ============================================================================

/**
 * Extract message type by command.
 * Example: MessageByCommand<'render'> resolves to RenderMessage
 */
export type MessageByCommand<C extends string> = Extract<
  ExtensionToWebviewMessage | WebviewToExtensionMessage,
  { command: C }
>;

/**
 * Get all valid command strings.
 */
export type MessageCommand =
  | ExtensionToWebviewMessage['command']
  | WebviewToExtensionMessage['command'];

// Dedicated volume panel and worker. No structure document or editing session is mutated.
export type WireTriple = [number, number, number];
export interface WireVolumeOptions {
  channel: number;
  levels: number[];
  positive: boolean;
  negative: boolean;
  repeats: WireTriple;
  bohr: boolean;
  operation: 'source' | 'add' | 'subtract' | 'map' | 'resample' | 'resize';
  shape?: WireTriple;
  secondary: number;
  hkl: WireTriple;
  offset: number;
  axis: 0 | 1 | 2;
  window: number;
  view: 'surface' | 'slice' | 'average' | 'volume';
}
export type VolumeRequest =
  | { command: 'openGrid'; second: boolean; name: string; data: ArrayBuffer; sibling?:ArrayBuffer }
  | { command: 'drawGrid'; options: WireVolumeOptions }
  | { command: 'exportGrid'; options: WireVolumeOptions; format: 'cube' | 'xsf' | 'dx' | 'xyz' };
export interface WireVolumeMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  colors?: Float32Array;
  negative: boolean;
}
export type VolumeResponse =
  | { command: 'gridError'; message: string }
  | { command: 'gridReady'; name: string; second: boolean; shape: WireTriple; channels: {label:string; peak:number; density:boolean; suggested?:number; signed?:boolean}[] }
  | { command: 'gridFile'; name:string; text:string }
  | { command: 'gridView'; bonds?: [number,number][]; meshes:WireVolumeMesh[]; atoms:{position:WireTriple; color:number[]; radius:number}[];
      lines: number[]; slice?: {pixels:Uint8ClampedArray; size:number; range:number; aspect:number}; volume?:{shape:WireTriple; axes:[WireTriple,WireTriple,WireTriple]; origin:WireTriple; pixels:Uint8Array; threshold:number; periodic:boolean[]}; average?:number[][]; mappingRange?:number };

export type VolumePanelRequest = VolumeRequest | {command:'gridMounted'} | { command:'saveGrid'; name:string; content:string } | {command:'closeGrid'} | {command:'pickGrid';second:boolean};
