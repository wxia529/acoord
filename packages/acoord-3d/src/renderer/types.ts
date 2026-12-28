import type * as THREE from 'three';
import type { Structure, Atom } from '../types/wire.js';

export interface RendererHandlers {
  setError: (message: string) => void;
  setStatus: (message: string) => void;
}

export interface UiHooks {
  updateCounts: (atomCount: number, bondCount: number) => void;
  updateAtomList: (atoms: Atom[], selectedIds: string[], selectedId: string | null) => void;
}

export interface AtomTarget {
  id: string;
  position: THREE.Vector3;
  radius: number;
  initialRadius: number;
  initialScale: number;
}

export interface RendererApi {
  getMouseData?(): Structure | undefined;
  getNavigationControls?(): import('three/examples/jsm/controls/TrackballControls.js').TrackballControls | null;
  getDisplayStore(): import('../state/provider.js').StoreProvider['display'];
  getLightingStore(): import('../state/provider.js').StoreProvider['lighting'];
  getAtomInstances?(): ReadonlyMap<string, { im: THREE.InstancedMesh; index: number }>;
  getPickTargets?(): Iterable<AtomTarget>;
  getAtomTargets(): ReadonlyMap<string, AtomTarget>;
  pickAtom(raycaster: THREE.Raycaster): AtomTarget | undefined;
  init(canvas: HTMLCanvasElement): void;
  renderStructure(structure: Structure, hooks?: Partial<UiHooks>, options?: { fitCamera?: boolean }): void;
  fitCamera(): void;
  setProjectionMode(mode: 'orthographic' | 'perspective'): void;
  snapCameraToAxis(axis: string): void;
  getScale(): number;
  getSizeScale?(): number;
  attachReference?(group: THREE.Group): () => void;
  getRaycaster(): THREE.Raycaster;
  getMouse(): THREE.Vector2;
  getCamera(): THREE.Camera;
  getCameraTarget?(): THREE.Vector3 | undefined;
  getAtomMeshes(): Map<string, THREE.Mesh>;
  getBondMeshes(): THREE.Mesh[];
  getDragPlane(): THREE.Plane;
  setControlsEnabled(enabled: boolean): void;
  addOnCameraMove(callback: () => void): void | (() => void);
  updateLighting(): void;
  updateDisplaySettings(): void;
  exportHighResolutionImage(options?: { scale?: number; longEdge?: number; transparent?: boolean }): { dataUrl: string; width: number; height: number } | null;
  updateAtomSelection(id: string, color: string, selected: boolean): boolean;
  updateAtomPosition(atomId: string, position: THREE.Vector3): void;
  markDirty(): void;
  rotateCameraBy(axis: string, angleDeg: number): void;
  dispose(): void;
}
