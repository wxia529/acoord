import { VestaLayer } from './vestaLayer.js';
import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { getDisplayStore as defaultDisplay, getLightingStore as defaultLighting } from '../state/provider.js';
import type { StoreProvider } from '../state/provider.js';
import type { Atom, Structure, UiHooks, UnitCellEdge } from '../types/wire.js';
import { debounce } from '../utils/performance.js';
import type { AtomTarget, RendererHandlers } from './types.js';

const MOUSE = THREE.MOUSE;

// Camera auto-scaling constants
const CAMERA_TARGET_DIMENSION = 30;
const CAMERA_SCALE_MIN = 0.05;
const CAMERA_SCALE_MAX = 5;
const CAMERA_SIZE_SCALE_MIN = 1.5;
const CAMERA_SIZE_SCALE_MAX = 6;

// Restore Three.js r128-era rendering behavior.
// r155+ defaults to sRGB output + color management which darkens the scene
// significantly compared to the legacy linear pipeline.
THREE.ColorManagement.enabled = false;

interface RendererState {
  vesta?: VestaLayer;
  lastStructure?: Structure;
  scene: THREE.Scene | null;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera | null;
  renderer: THREE.WebGLRenderer | null;
  controls: TrackballControls | { update: () => void; enabled?: boolean; target?: THREE.Vector3; dispose?: () => void } | null;
  onCameraMoveCallbacks: (() => void)[];
  targets: Map<string, AtomTarget>;
  /** Compatibility meshes are created only on explicit API access. */
  atomMeshes: Map<string, THREE.Mesh>;
  /** Instanced meshes that visually render atoms (one per radius group). */
  atomInstancedMeshes: THREE.InstancedMesh[];
  /** Maps atom id to its instanced mesh + instance index for matrix updates during drag. */
  atomInstanceIndex: Map<string, { im: THREE.InstancedMesh; index: number }>;
  /**
   * Maps atom id to all bond-half instances that touch this atom (either end).
   * Used by updateAtomPosition() to incrementally recompute bond cylinder
   * matrices without a full renderStructure() rebuild.
   *
   * Each entry describes one half-cylinder:
   *   im      – the InstancedMesh that owns this instance
   *   index   – the instance index within im
   *   atomId1 – atom id at the start (non-midpoint) end of this half
   *   atomId2 – atom id at the far full end (the other endpoint of the bond)
   *   isFirstHalf – true  → half runs from atomId1 toward midpoint
   *                 false → half runs from midpoint toward atomId1
   *                 (atomId2 is always the other endpoint, never in this half)
   *
   * Both atomId1 and atomId2 keys in bondHalfIndex point to the same entry so
   * that moving either endpoint triggers a recompute of both halves.
   */
  bondHalfIndex: Map<string, Array<{
    im: THREE.InstancedMesh;
    index: number;
    atomId1: string;
    atomId2: string;
    isFirstHalf: boolean;
    /**
      * For cross-boundary periodic stubs, the cell-boundary endpoint of the
      * full stub.  During drag, the midpoint between the atom's live position
      * and this fixed boundary point is recalculated, and each half-cylinder
      * is updated accordingly.  Null for ordinary (non-periodic-stub) bond halves.
      */
      fixedEnd: THREE.Vector3 | null;
  }>>;
  bondMeshes: THREE.Mesh[];
  bondLines: THREE.Mesh[];
  /** Instanced meshes that visually render bonds (one per radius group). */
  bondInstancedMeshes: THREE.InstancedMesh[];
  unitCellGroup: THREE.Group | null;
  /** Group containing fixed atom marker meshes (wireframe octahedrons). */
  fixedAtomMarkerGroup: THREE.Group | null;
  /** Maps atom id to its fixed atom marker mesh for position updates during drag. */
  fixedAtomMeshes: Map<string, THREE.Object3D>;
  raycaster: THREE.Raycaster | null;
  mouse: THREE.Vector2 | null;
  dragPlane: THREE.Plane | null;
  lastScale: number;
  lastSizeScale: number;
  extraMeshes: THREE.Mesh[];
  projectionMode: string;
  orthoSize: number;
  setError: (m: string) => void;
  setStatus: (m: string) => void;
  ambientLight: THREE.AmbientLight | null;
  keyLight: THREE.DirectionalLight | null;
  fillLight: THREE.DirectionalLight | null;
  rimLight: THREE.DirectionalLight | null;
  /** Dirty flag: set true whenever the scene needs a re-render. */
  needsRender: boolean;
  /** Status update interval handle for cleanup. */
  statusInterval: ReturnType<typeof setInterval> | null;
  /** requestAnimationFrame handle for cancellation on dispose. */
  animationFrameId: number | null;
}

export class StructureRenderer {
  private readonly runtime: ReturnType<typeof createRuntime>;

  constructor(private readonly handlers: RendererHandlers, providers?: StoreProvider) {
    this.runtime = createRuntime(providers);
  }

  /** Mutable display settings scoped to this renderer. */
  getDisplayStore(): StoreProvider['display'] { return this.runtime.display; }

  /** Mutable lighting settings scoped to this renderer. */
  getLightingStore(): StoreProvider['lighting'] { return this.runtime.lighting; }

  /** Read instance locations for appearance updates without allocating meshes. */
  getAtomInstances(): ReadonlyMap<string, { im: THREE.InstancedMesh; index: number }> {
    return this.runtime.rendererState.atomInstanceIndex;
  }

  init(canvas: HTMLCanvasElement): void {
    this.runtime.rendererState.setError = this.handlers.setError;
    this.runtime.rendererState.setStatus = this.handlers.setStatus;

    if (this.runtime.rendererState.renderer) this.dispose();
    const container = canvas.parentElement ?? document.getElementById('canvas-wrap') ?? document.getElementById('container');
    if (!container) { this.handlers.setError('Container element not found.'); return; }
    const { width, height } = this.runtime.viewportSize(container);
    this.handlers.setStatus('Canvas size: ' + Math.round(width) + 'x' + Math.round(height));

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(this.runtime.display.backgroundColor || '#0d1015');
    this.runtime.rendererState.scene = scene;

    this.runtime.rendererState.projectionMode = this.runtime.display.projectionMode || 'perspective';
    const camera = this.runtime.createCamera(this.runtime.rendererState.projectionMode, width, height);
    camera.position.z = 20;
    this.runtime.rendererState.camera = camera;

    try {
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setSize(width, height);
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.setClearColor(0x222222, 1);
      // Use linear output to match the old Three.js r128 visual appearance.
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      this.runtime.rendererState.renderer = renderer;
    } catch {
      this.handlers.setError('WebGL renderer failed to initialize. Check GPU/WebGL support.');
      return;
    }

    const gl = this.runtime.rendererState.renderer!.getContext();
    if (!gl) {
      this.handlers.setError('WebGL context unavailable. Your system or VS Code may have WebGL disabled.');
      return;
    }

    this.runtime.rendererState.ambientLight = new THREE.AmbientLight(
      this.runtime.resolveLightColor(this.runtime.lighting.ambientColor, '#ffffff'),
      // Three.js r183 BRDF_Lambert divides diffuse intensity by PI in the shader.
      // Multiply intensity by PI to compensate and match old r128 brightness.
      (this.runtime.lighting.ambientIntensity ?? 0.5) * Math.PI
    );
    this.runtime.rendererState.scene.add(this.runtime.rendererState.ambientLight);

    this.runtime.rendererState.keyLight = new THREE.DirectionalLight(
      this.runtime.resolveLightColor(this.runtime.lighting.keyLight?.color, '#CCCCCC'),
      (this.runtime.lighting.keyLight?.intensity ?? 0.7) * Math.PI
    );
    this.runtime.rendererState.scene.add(this.runtime.rendererState.keyLight);

    this.runtime.rendererState.fillLight = new THREE.DirectionalLight(
      this.runtime.resolveLightColor(this.runtime.lighting.fillLight?.color, '#ffffff'),
      (this.runtime.lighting.fillLight?.intensity ?? 0) * Math.PI
    );
    this.runtime.rendererState.scene.add(this.runtime.rendererState.fillLight);

    this.runtime.rendererState.rimLight = new THREE.DirectionalLight(
      this.runtime.resolveLightColor(this.runtime.lighting.rimLight?.color, '#ffffff'),
      (this.runtime.lighting.rimLight?.intensity ?? 0) * Math.PI
    );
    this.runtime.rendererState.scene.add(this.runtime.rendererState.rimLight);

    this.runtime.updateLightsForCamera();

    this.runtime.applyControls(camera);

    camera.lookAt(0, 0, 0);
    this.runtime.rendererState.raycaster = new THREE.Raycaster();
    this.runtime.rendererState.mouse = new THREE.Vector2();
    this.runtime.rendererState.dragPlane = new THREE.Plane();

    this.runtime.observe(container);
    window.addEventListener('beforeunload', this.runtime.dispose);
    this.runtime.onResize();
    this.runtime.animate();
    this.runtime.markDirty();

    this.runtime.rendererState.statusInterval = setInterval(() => {
      const calls = this.runtime.rendererState.renderer ? this.runtime.rendererState.renderer.info.render.calls : 0;
      this.handlers.setStatus('Draw calls: ' + calls);
    }, 1000);
  }

  renderStructure(data: Structure, hooks?: Partial<UiHooks>, options?: { fitCamera?: boolean }): void {
    this.runtime.rendererState.lastStructure = data;
    this.runtime.renderStructure(data, hooks, options);
  }

  /** Latest wire geometry for pointer tools, owned by the calling document. */
  getMouseData(): Structure | undefined { return this.runtime.rendererState.lastStructure; }

  /** Resolve the current controls after a projection switch. */
  getNavigationControls(): TrackballControls | null {
    return this.runtime.rendererState.controls as TrackballControls | null;
  }

  fitCamera(): void {
    this.runtime.fitCamera();
  }

  setProjectionMode(mode: 'orthographic' | 'perspective'): void {
    this.runtime.setProjectionMode(mode);
  }

  snapCameraToAxis(axis: string): void {
    this.runtime.snapCameraToAxis(axis);
  }

  getScale(): number {
    return this.runtime.getScale();
  }

  getRaycaster(): THREE.Raycaster {
    return this.runtime.getRaycaster();
  }

  getMouse(): THREE.Vector2 {
    return this.runtime.getMouse();
  }

  /** Live orbit center for saving and restoring a camera pose alongside this.runtime.getCamera(). */
  getCameraTarget(): THREE.Vector3 | undefined {
    return this.runtime.rendererState.controls?.target;
  }

  /** Mount a non-pickable reference group. Its owner disposes the underlying buffers. */
  attachReference(group: THREE.Group): () => void {
    const scene = this.runtime.rendererState.scene;
    if (!scene) throw new Error('Cannot attach a reference before renderer initialization.');
    scene.add(group);
    this.runtime.markDirty();
    return () => {
      scene.remove(group);
      this.runtime.markDirty();
    };
  }

  /** Match reference atom sizes to the active document. */
  getSizeScale(): number {
    return this.runtime.rendererState.lastSizeScale;
  }

  getCamera(): THREE.Camera {
    return this.runtime.getCamera();
  }

  /** All displayed positions, including multiple images with the same editable ID. */
  getPickTargets(): Iterable<AtomTarget> {
    const state = this.runtime.rendererState;
    return state.vesta?.sites ?? state.targets.values();
  }

  getAtomTargets(): ReadonlyMap<string, AtomTarget> {
    return this.runtime.rendererState.targets;
  }

  /** Closest visible sphere along the normalized camera ray, without triangle tests. */
  pickAtom(raycaster: THREE.Raycaster): AtomTarget | undefined {
    const { origin, direction } = raycaster.ray;
    let closest = raycaster.far;
    let hit: AtomTarget | undefined;
    for (const target of this.getPickTargets()) {
      const x = target.position.x - origin.x;
      const y = target.position.y - origin.y;
      const z = target.position.z - origin.z;
      const t = x * direction.x + y * direction.y + z * direction.z;
      if (t + target.radius < raycaster.near || t - target.radius > closest) continue;
      const chord = target.radius ** 2 - (x*x + y*y + z*z - t*t);
      if (chord < 0) continue;
      const distance = t - Math.sqrt(chord);
      if (distance >= raycaster.near && distance <= closest) {
        closest = distance;
        hit = target;
      }
    }
    return hit;
  }

  getAtomMeshes(): Map<string, THREE.Mesh> {
    return this.runtime.getAtomMeshes();
  }

  getBondMeshes(): THREE.Mesh[] {
    return this.runtime.getBondMeshes();
  }

  getDragPlane(): THREE.Plane {
    return this.runtime.getDragPlane();
  }

  setControlsEnabled(enabled: boolean): void {
    this.runtime.setControlsEnabled(enabled);
  }

  addOnCameraMove(callback: () => void): () => void {
    return this.runtime.addOnCameraMove(callback);
  }

  updateLighting(): void {
    this.runtime.updateLighting();
  }

  updateDisplaySettings(): void {
    this.runtime.updateDisplaySettings();
  }

  exportHighResolutionImage(options?: { scale?: number; longEdge?: number; transparent?: boolean }): { dataUrl: string; width: number; height: number } | null {
    return this.runtime.exportHighResolutionImage(options);
  }

  /** Update one instance, or request a rebuild for non-instanced geometry. */
  updateAtomSelection(id: string, color: string, selected: boolean): boolean {
    if (this.runtime.rendererState.vesta) {
      this.runtime.markDirty();
      return this.runtime.rendererState.vesta.select(id, selected);
    }
    const entry = this.runtime.rendererState.atomInstanceIndex.get(id);
    const mesh = this.runtime.rendererState.targets.get(id);
    if (!entry || !mesh) return false;
    const { im, index } = entry;
    const radius = selected ? 1.12 : 1;
    const factor = radius / mesh.initialScale;
    this.runtime._uapMatrix.makeScale(factor, factor, factor).setPosition(mesh.position);
    im.setMatrixAt(index, this.runtime._uapMatrix);
    mesh.radius = mesh.initialRadius * factor;
    const legacy = this.runtime.rendererState.atomMeshes.get(id);
    if (legacy) { legacy.scale.setScalar(mesh.radius); legacy.updateMatrixWorld(); }
    im.setColorAt(index, this.runtime._selectionColor.set(selected ? '#f6d55c' : color));
    im.instanceMatrix.needsUpdate = true;
    im.boundingSphere = null;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.runtime.markDirty();
    return true;
  }

  updateAtomPosition(atomId: string, position: THREE.Vector3): void {
    this.runtime.updateAtomPosition(atomId, position);
  }

  markDirty(): void {
    this.runtime.markDirty();
  }

  rotateCameraBy(axis: string, angleDeg: number): void {
    this.runtime.rotateCameraBy(axis, angleDeg);
  }

  dispose(): void {
    this.runtime.dispose();
  }
}

// All scene objects, scratch buffers and callbacks belong to one canvas.
// Explicit providers stay live for webview clients. Defaults are snapshotted
// so a sibling's lighting and camera settings cannot change this scene.
function createRuntime(providers?: StoreProvider) {
  const display = providers?.display ?? structuredClone(defaultDisplay());
  const lighting = providers?.lighting ?? structuredClone(defaultLighting());

  const rendererState: RendererState = {
    scene: null,
    camera: null,
    renderer: null,
    controls: null,
    onCameraMoveCallbacks: [],
    targets: new Map(),
    atomMeshes: new Map(),
    atomInstancedMeshes: [],
    atomInstanceIndex: new Map(),
    bondHalfIndex: new Map(),
    bondMeshes: [],
    bondLines: [],
    bondInstancedMeshes: [],
    unitCellGroup: null,
    fixedAtomMarkerGroup: null,
    fixedAtomMeshes: new Map(),
    raycaster: null,
    mouse: null,
    dragPlane: null,
    lastScale: 1,
    lastSizeScale: 1,
    extraMeshes: [],
    projectionMode: 'perspective',
    orthoSize: 30,
    setError: () => {},
    setStatus: () => {},
    ambientLight: null,
    keyLight: null,
    fillLight: null,
    rimLight: null,
    needsRender: true,
    statusInterval: null,
    animationFrameId: null,
  };

  /** Mark the scene dirty so animate() will issue a render on the next frame. */
  function markDirty(): void {
    rendererState.needsRender = true;
  }

  function resolveLightColor(value: unknown, fallback: string): string {
    const color = typeof value === 'string' ? value.trim() : '';
    if (/^#[0-9A-Fa-f]{6}$/.test(color)) {
      return color;
    }
    return fallback;
  }

  function getSurfaceShininess(): number {
    const value = Number(display.shininess);
    if (!Number.isFinite(value)) {
      return 50;
    }
    return Math.max(30, Math.min(100, value));
  }

  function setObjectShininess(object: THREE.Object3D | null, shininess: number): void {
    if (!object) return;
    object.traverse((node: THREE.Object3D) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.material) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (material && 'shininess' in material) {
          (material as THREE.MeshPhongMaterial).shininess = shininess;
          material.needsUpdate = true;
        }
      }
    });
  }

  function applySurfaceShininess(): void {
    const shininess = getSurfaceShininess();
    // Update instanced atom meshes (visual rendering meshes).
    for (const im of rendererState.atomInstancedMeshes) {
      setObjectShininess(im, shininess);
    }
    // Update non-selectable extra atom meshes.
    for (const mesh of rendererState.extraMeshes) {
      setObjectShininess(mesh, shininess);
    }
    // Update instanced bond meshes.
    for (const im of rendererState.bondInstancedMeshes) {
      setObjectShininess(im, shininess);
    }
  }

  function viewportSize(container: HTMLElement): { width: number; height: number } {
    const rect = container.getBoundingClientRect();
    // Legacy embeds provide only the outer container, including their sidebar.
    const inset = container.id === 'container' ? 250 : 0;
    return { width: Math.max(1, rect.width - inset), height: Math.max(1, rect.height) };
  }

  function getOrthoFrustum(width: number, height: number) {
    const aspect = width / height;
    const viewSize = Math.max(1, rendererState.orthoSize || 30);
    const halfHeight = viewSize / (2 * Math.min(1, aspect));
    const halfWidth = halfHeight * aspect;
    return { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight };
  }

  function createCamera(mode: string, width: number, height: number): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    if (mode === 'orthographic') {
      const frustum = getOrthoFrustum(width, height);
      const camera = new THREE.OrthographicCamera(
        frustum.left, frustum.right, frustum.top, frustum.bottom, 0.1, 10000
      );
      camera.zoom = display.viewZoom || 1;
      camera.updateProjectionMatrix();
      return camera;
    }
    return new THREE.PerspectiveCamera(75, width / height, 0.1, 10000);
  }

  function applyControls(camera: THREE.Camera): void {
    const ctrl = rendererState.controls as TrackballControls | null;
    if (ctrl && ctrl.dispose) {
      ctrl.dispose();
    }
    const controls = new TrackballControls(camera, rendererState.renderer!.domElement);
    controls.rotateSpeed = 3.0;
    controls.zoomSpeed = 1.2;
    controls.panSpeed = 0.8;
    controls.staticMoving = true;
    controls.mouseButtons = {
      LEFT: MOUSE.PAN,
      MIDDLE: MOUSE.DOLLY,
      RIGHT: MOUSE.ROTATE,
    };
    controls.addEventListener('change', () => {
      markDirty();
    });
    rendererState.controls = controls;
  }

  function animate(): void {
    if (!rendererState.renderer) return;
    rendererState.animationFrameId = requestAnimationFrame(animate);
    if (!rendererState.renderer || !rendererState.controls) return;
    rendererState.controls.update();
    if (!rendererState.needsRender) return;
    for (const cb of rendererState.onCameraMoveCallbacks) {
      cb();
    }
    rendererState.needsRender = false;
    updateLightsForCamera();
    rendererState.renderer.render(rendererState.scene!, rendererState.camera!);
  }

  function updateLightsForCamera(): void {
    if (!rendererState.camera || !rendererState.keyLight ||
        !rendererState.fillLight || !rendererState.rimLight) {
      return;
    }
    const camera = rendererState.camera;
    // Reuse pre-allocated scratch Vector3s — no allocations per frame.
    _keyOffset.set(lighting.keyLight?.x ?? 0, lighting.keyLight?.y ?? 0, lighting.keyLight?.z ?? 10);
    _fillOffset.set(lighting.fillLight?.x ?? -10, lighting.fillLight?.y ?? -5, lighting.fillLight?.z ?? 5);
    _rimOffset.set(lighting.rimLight?.x ?? 0, lighting.rimLight?.y ?? 5, lighting.rimLight?.z ?? -10);

    _keyOffset.applyQuaternion(camera.quaternion);
    _fillOffset.applyQuaternion(camera.quaternion);
    _rimOffset.applyQuaternion(camera.quaternion);

    const distance = 50;
    rendererState.keyLight.position.copy(_keyOffset.normalize().multiplyScalar(distance));
    rendererState.fillLight.position.copy(_fillOffset.normalize().multiplyScalar(distance));
    rendererState.rimLight.position.copy(_rimOffset.normalize().multiplyScalar(distance));
  }

  // Cached reference to the main container element — set on first onResize call.
  let _container: HTMLElement | null = null;
  let _resizeObserver: ResizeObserver | null = null;

  function onResize(): void {
    if (!rendererState.renderer || !rendererState.camera) return;
    if (!_container) return;
    const container = _container;
    const { width, height } = viewportSize(container);
    if (rendererState.camera instanceof THREE.OrthographicCamera) {
      const frustum = getOrthoFrustum(width, height);
      rendererState.camera.left = frustum.left;
      rendererState.camera.right = frustum.right;
      rendererState.camera.top = frustum.top;
      rendererState.camera.bottom = frustum.bottom;
      rendererState.camera.zoom = display.viewZoom || 1;
    } else if (rendererState.camera instanceof THREE.PerspectiveCamera) {
      rendererState.camera.aspect = width / height;
      // Keep the short side in view when a split editor becomes portrait.
      rendererState.camera.zoom = Math.min(1, rendererState.camera.aspect);
    }
    rendererState.camera.updateProjectionMatrix();
    rendererState.renderer.setSize(width, height);
    const ctrl = rendererState.controls as TrackballControls | null;
    if (ctrl && ctrl.handleResize) {
      ctrl.handleResize();
    }
    markDirty();
  }

  // Debounced variant for the window resize event — avoids multiple full
  // renderer resizes when the OS fires a burst of resize events.
  const _onResizeDebounced = debounce(onResize, 50);

  function getAutoScales(atoms: Atom[]): { scale: number; sizeScale: number } {
    if (!atoms || atoms.length === 0) return { scale: 1, sizeScale: 1 };
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const atom of atoms) {
      const x = atom.position[0], y = atom.position[1], z = atom.position[2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    if (!Number.isFinite(maxDim) || maxDim <= 0) return { scale: 1, sizeScale: 1 };
    const scale = Math.min(Math.max(CAMERA_TARGET_DIMENSION / maxDim, CAMERA_SCALE_MIN), CAMERA_SCALE_MAX);
    const sizeScale = Math.min(Math.max(10 / Math.sqrt(maxDim), CAMERA_SIZE_SCALE_MIN), CAMERA_SIZE_SCALE_MAX);
    return { scale, sizeScale };
  }

  function getConfiguredAtomRadius(atom: Atom): number {
    return Number.isFinite(atom.radius) ? atom.radius : 0.1;
  }

  function disposeMaterial(material: THREE.Material | THREE.Material[] | null | undefined): void {
    if (!material) return;
    if (Array.isArray(material)) {
      for (const item of material) { if (item) item.dispose(); }
      return;
    }
    material.dispose();
  }

  function disposeObject3D(object: THREE.Object3D | null): void {
    if (!object) return;
    object.traverse((node: THREE.Object3D) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      disposeMaterial(mesh.material as THREE.Material | THREE.Material[]);
    });
  }

  function disposeInstancedMesh(im: THREE.InstancedMesh | null): void {
    if (!im) return;
    im.dispose();
    if (im.geometry) im.geometry.dispose();
    disposeMaterial(im.material as THREE.Material | THREE.Material[]);
  }

  function createUnitCellEdgeMesh(start: THREE.Vector3, end: THREE.Vector3, radius: number, color: string): THREE.Mesh | null {
    const direction = end.clone().sub(start);
    const length = direction.length();
    if (length <= 1e-6) return null;
    const geometry = new THREE.CylinderGeometry(radius, radius, length, 12);
    const material = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    const up = new THREE.Vector3(0, 1, 0);
    mesh.quaternion.setFromUnitVectors(up, direction.clone().normalize());
    return mesh;
  }

  /**
   * Build a world-space matrix for a half-cylinder instance.
   *
   * The geometry is a unit-height cylinder along Y.  We position it at the
   * midpoint of [from, to], orient it along the from→to direction, and scale
   * the Y axis to the actual half-length.  X/Z scale stays 1 because the
   * geometry already encodes the bond radius at creation time.
   *
   * Reused by both renderStructure() and updateAtomPosition() so the two paths
   * are guaranteed to produce identical matrices.
   */
  const _cmUp   = new THREE.Vector3(0, 1, 0);
  const _cmAxis  = new THREE.Vector3();
  const _cmQuat  = new THREE.Quaternion();
  const _cmDummy = new THREE.Object3D();
  const _cmXAxis = new THREE.Vector3(1, 0, 0);

  // Scratch objects for updateLightsForCamera — avoids 3 allocations per rendered frame.
  const _keyOffset  = new THREE.Vector3();
  const _fillOffset = new THREE.Vector3();
  const _rimOffset  = new THREE.Vector3();

  // Scratch objects for buildCylinderMatrix — no allocations per call.
  const _cmCenter = new THREE.Vector3();
  const _cmDir    = new THREE.Vector3();

  function buildCylinderMatrix(from: THREE.Vector3, to: THREE.Vector3, target: THREE.Matrix4): void {
    _cmCenter.addVectors(from, to).multiplyScalar(0.5);
    _cmDir.subVectors(to, from);
    const halfLen = _cmDir.length();
    _cmDir.normalize();

    _cmDummy.position.copy(_cmCenter);

    if (halfLen > 1e-6 && _cmDir.length() > 0.0001) {
      _cmAxis.crossVectors(_cmUp, _cmDir);
      if (_cmAxis.length() > 0.0001) {
        const angle = Math.acos(Math.max(-1, Math.min(1, _cmUp.dot(_cmDir))));
        _cmQuat.setFromAxisAngle(_cmAxis.normalize(), angle);
        _cmDummy.quaternion.copy(_cmQuat);
      } else {
        // Parallel or anti-parallel to Y
        _cmDummy.quaternion.set(0, 0, 0, 1);
        if (_cmUp.dot(_cmDir) < 0) {
          _cmDummy.quaternion.setFromAxisAngle(_cmXAxis, Math.PI);
        }
      }
    } else {
      _cmDummy.quaternion.set(0, 0, 0, 1);
    }

    _cmDummy.scale.set(1, halfLen, 1);
    _cmDummy.updateMatrix();
    target.copy(_cmDummy.matrix);
  }

  // Scratch objects for updateAtomPosition — avoids 4 allocations per drag event.
  const _selectionColor = new THREE.Color();
  const _uapMatrix = new THREE.Matrix4();
  const _uapPos    = new THREE.Vector3();
  const _uapQuat   = new THREE.Quaternion();
  const _uapSca    = new THREE.Vector3();
  // Scratch Vector3 for midpoint computation in bond-half updates.
  const _uapMid    = new THREE.Vector3();

  function buildUnitCellGroup(edges: UnitCellEdge[], scale: number): THREE.Group | null {
    if (!Array.isArray(edges) || edges.length === 0) return null;

    const color = display.unitCellColor || '#FF6600';
    const thickness = Number.isFinite(display.unitCellThickness)
      ? Math.max(0.5, Math.min(6, display.unitCellThickness)) : 1;
    const style = display.unitCellLineStyle === 'dashed' ? 'dashed' : 'solid';
    const radius = Math.max(0.01, thickness * 0.03);
    const dashLength = 0.45;
    const gapLength = 0.28;
    const group = new THREE.Group();

    for (const edge of edges) {
      const start = new THREE.Vector3(edge.start[0] * scale, edge.start[1] * scale, edge.start[2] * scale);
      const end = new THREE.Vector3(edge.end[0] * scale, edge.end[1] * scale, edge.end[2] * scale);
      const direction = end.clone().sub(start);
      const edgeLength = direction.length();
      if (edgeLength <= 1e-6) continue;

      if (style === 'solid') {
        const solidMesh = createUnitCellEdgeMesh(start, end, radius, color);
        if (solidMesh) group.add(solidMesh);
        continue;
      }

      const edgeDirection = direction.clone().normalize();
      let cursor = 0;
      while (cursor < edgeLength) {
        const segStart = cursor;
        const segEnd = Math.min(edgeLength, cursor + dashLength);
        if (segEnd > segStart + 1e-4) {
          const s = start.clone().addScaledVector(edgeDirection, segStart);
          const e = start.clone().addScaledVector(edgeDirection, segEnd);
          const dashMesh = createUnitCellEdgeMesh(s, e, radius, color);
          if (dashMesh) group.add(dashMesh);
        }
        cursor += dashLength + gapLength;
      }
    }

    return group.children.length > 0 ? group : null;
  }

  function renderStructure(data: Structure, uiHooks?: Partial<UiHooks>, options?: { fitCamera?: boolean }): void {
    let scale = display.manualScale;
    let sizeScale = 1;
    if (display.autoScaleEnabled) {
      const auto = getAutoScales(data.atoms || []);
      scale = auto.scale;
      sizeScale = auto.sizeScale;
    }
    const switchingStyle = !!rendererState.vesta || !!data.vesta;
    if (data.vesta) sizeScale = scale;
    rendererState.lastScale = scale;
    rendererState.lastSizeScale = sizeScale;

    for (const mesh of rendererState.atomMeshes.values()) {
      rendererState.scene!.remove(mesh);
      disposeObject3D(mesh);
    }
    rendererState.atomMeshes.clear();
    rendererState.vesta?.dispose();
    rendererState.vesta = undefined;
    rendererState.targets.clear();
    rendererState.atomInstanceIndex.clear();

    for (const im of rendererState.atomInstancedMeshes) {
      rendererState.scene!.remove(im);
      disposeInstancedMesh(im);
    }
    rendererState.atomInstancedMeshes = [];

    for (const mesh of rendererState.extraMeshes) {
      rendererState.scene!.remove(mesh);
      disposeObject3D(mesh);
    }
    rendererState.extraMeshes = [];

    for (const line of rendererState.bondLines) {
      rendererState.scene!.remove(line);
      disposeObject3D(line);
    }
    rendererState.bondLines = [];
    rendererState.bondMeshes = [];

    for (const im of rendererState.bondInstancedMeshes) {
      rendererState.scene!.remove(im);
      disposeInstancedMesh(im);
    }
    rendererState.bondInstancedMeshes = [];
    rendererState.bondHalfIndex.clear();

    if (rendererState.unitCellGroup) {
      rendererState.scene!.remove(rendererState.unitCellGroup);
      disposeObject3D(rendererState.unitCellGroup);
      rendererState.unitCellGroup = null;
    }

    const selectedSet = new Set(data.selectedAtomIds || []);
    const renderAtoms = data.renderAtoms || data.atoms;
    const renderBonds = data.renderBonds || data.bonds;
    const surfaceShininess = getSurfaceShininess();

    if (data.vesta) {
      rendererState.vesta = new VestaLayer(data.vesta, data, scale, rendererState.targets);
      rendererState.scene?.add(rendererState.vesta.group);
    }
    if (rendererState.scene) {
      rendererState.scene.background = new THREE.Color(data.vesta ? '#ffffff' : display.backgroundColor || '#0d1015');
    }
    if (renderAtoms && !data.vesta) {
      // --- Instanced rendering for selectable atoms ---
      // Group atoms by rounded radius so that all atoms sharing the same visual
      // radius can share a single InstancedMesh (one draw call per group).
      const selectableAtoms = renderAtoms.filter((atom) => {
        if (!Number.isFinite(atom.position[0]) || !Number.isFinite(atom.position[1]) || !Number.isFinite(atom.position[2])) return false;
        return atom.selectable !== false && atom.role !== 'ghost';
      });
      const nonSelectableAtoms = renderAtoms.filter((atom) => {
        if (!Number.isFinite(atom.position[0]) || !Number.isFinite(atom.position[1]) || !Number.isFinite(atom.position[2])) return false;
        return atom.selectable === false && atom.role !== 'ghost';
      });
      const ghostAtoms = renderAtoms.filter((atom) => {
        if (!Number.isFinite(atom.position[0]) || !Number.isFinite(atom.position[1]) || !Number.isFinite(atom.position[2])) return false;
        return atom.role === 'ghost';
      });

      // Build instanced meshes for selectable atoms grouped by radius key.
      if (selectableAtoms.length > 0) {
        // Map: radiusKey → list of atoms
        const byRadius = new Map<number, typeof selectableAtoms>();
        for (const atom of selectableAtoms) {
          const isSelected = !!atom.selected || selectedSet.has(atom.id);
          const configuredRadius = getConfiguredAtomRadius(atom);
          const sphereRadius = Math.max(configuredRadius * sizeScale, 0.12) * (isSelected ? 1.12 : 1);
          // Round to 3 decimal places as map key.
          const key = Math.round(sphereRadius * 1000) / 1000;
          if (!byRadius.has(key)) byRadius.set(key, []);
          byRadius.get(key)!.push(atom);
        }

        const dummy = new THREE.Object3D();
        const _color = new THREE.Color();

        for (const [radiusKey, atoms] of byRadius) {
          // Reduce vertex work for dense interactive views. PNG export uses full detail.
          const geo = selectableAtoms.length >= 5000
            ? new THREE.SphereGeometry(radiusKey, 8, 6)
            : new THREE.SphereGeometry(radiusKey, 16, 12);
          // Use a single shared material; per-instance color is handled via
          // instanceColor buffer — MeshPhongMaterial supports it.
          const mat = new THREE.MeshPhongMaterial({
            specular: new THREE.Color(0x333333),
            shininess: surfaceShininess,
          });
          const im = new THREE.InstancedMesh(geo, mat, atoms.length);
          im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(atoms.length * 3), 3);

          for (let i = 0; i < atoms.length; i++) {
            const atom = atoms[i];
            const isSelected = !!atom.selected || selectedSet.has(atom.id);
            dummy.position.set(atom.position[0] * scale, atom.position[1] * scale, atom.position[2] * scale);
            dummy.updateMatrix();
            im.setMatrixAt(i, dummy.matrix);
            _color.set(isSelected ? '#f6d55c' : atom.color);
            im.setColorAt(i, _color);

            rendererState.targets.set(atom.id, {
              id: atom.id, position: dummy.position.clone(), radius: radiusKey,
              initialRadius: radiusKey, initialScale: isSelected ? 1.12 : 1,
            });
            rendererState.atomInstanceIndex.set(atom.id, { im, index: i });
          }

          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          rendererState.scene!.add(im);
          rendererState.atomInstancedMeshes.push(im);
        }
      }

      // Non-selectable atoms (e.g. ghost/extra atoms) — individual meshes since
      // they don't need selection/drag support.  A single shared unit-sphere
      // geometry (radius = 1) is reused for every atom; each mesh is scaled to
      // the desired radius.  This satisfies §6.1: no separate geometry per atom.
      if (nonSelectableAtoms.length > 0) {
        const sharedGhostGeo = new THREE.SphereGeometry(1, 16, 12);
        for (const atom of nonSelectableAtoms) {
          const configuredRadius = getConfiguredAtomRadius(atom);
          const sphereRadius = Math.max(configuredRadius * sizeScale, 0.12);
          const material = new THREE.MeshPhongMaterial({
            color: new THREE.Color(atom.color),
            specular: new THREE.Color(0x333333),
            shininess: surfaceShininess,
          });
          const mesh = new THREE.Mesh(sharedGhostGeo, material);
          mesh.scale.set(sphereRadius, sphereRadius, sphereRadius);
          mesh.position.set(atom.position[0] * scale, atom.position[1] * scale, atom.position[2] * scale);
          rendererState.scene!.add(mesh);
          rendererState.extraMeshes.push(mesh);
        }
      }

      // Ghost atoms are basis-only centers: render them as translucent wireframe
      // shells so they cannot be confused with real nuclei. They keep an
      // invisible solid hit target and remain fully selectable/draggable.
      if (ghostAtoms.length > 0) {
        const sharedGhostGeo = new THREE.SphereGeometry(1, 16, 12);
        for (const atom of ghostAtoms) {
          const isSelected = !!atom.selected || selectedSet.has(atom.id);
          const configuredRadius = getConfiguredAtomRadius(atom);
          const sphereRadius = Math.max(configuredRadius * sizeScale, 0.18) * (isSelected ? 1.12 : 1);
          const material = new THREE.MeshBasicMaterial({
            color: new THREE.Color(isSelected ? '#f6d55c' : '#8fd3ff'),
            transparent: true,
            opacity: 0.72,
            wireframe: true,
            depthWrite: false,
          });
          const shell = new THREE.Mesh(sharedGhostGeo, material);
          shell.scale.set(sphereRadius, sphereRadius, sphereRadius);
          shell.position.set(atom.position[0] * scale, atom.position[1] * scale, atom.position[2] * scale);
          shell.userData = { atomId: atom.id };
          rendererState.scene!.add(shell);
          rendererState.extraMeshes.push(shell);
          if (atom.selectable !== false) {
            rendererState.targets.set(atom.id, {
              id: atom.id, position: shell.position, radius: sphereRadius,
              initialRadius: sphereRadius, initialScale: 1,
            });
          }
        }
      }
    }

    if (renderBonds && !data.vesta) {
      // Pre-compute all bond half-cylinder data, then group by radius key for instancing.
      // atomId1/atomId2 are carried through so bondHalfIndex can be populated below.
      interface BondHalf {
        from: THREE.Vector3;
        to: THREE.Vector3;
        halfLen: number;
        color: string;
        bondRadius: number;
        emissive: string;
        bondKey: string | undefined;
        /** Atom id at the non-midpoint end of this half (the "owning" atom). */
        ownAtomId: string | undefined;
        /** Atom id at the other full end of the bond (used during drag to find the far position). */
        otherAtomId: string | undefined;
        /** True → this half runs from ownAtom end toward midpoint. */
        isFirstHalf: boolean;
        /**
         * For cross-boundary periodic stubs, the cell-boundary endpoint of the
         * full stub.  Both color-halves of a periodic stub share the same fixedEnd.
         * During drag, the midpoint is recalculated from the atom's live position
         * and this fixed point.  Null for ordinary (non-periodic-stub) bond halves.
         */
        fixedEnd: THREE.Vector3 | null;
      }
      const bondHalves: BondHalf[] = [];

      for (const bond of renderBonds) {
        const isSelectedBond = !!bond.selected;
        const highlightBond =
          isSelectedBond ||
          !!(bond.atomId1 && bond.atomId2 && selectedSet.has(bond.atomId1) && selectedSet.has(bond.atomId2));
        const start = new THREE.Vector3(bond.start[0] * scale, bond.start[1] * scale, bond.start[2] * scale);
        const end = new THREE.Vector3(bond.end[0] * scale, bond.end[1] * scale, bond.end[2] * scale);
        const length = start.distanceTo(end);
        const bondRadius = Math.max(bond.radius * sizeScale, 0.03) * (highlightBond ? 1.35 : 1);
        const midpoint = start.clone().add(end).multiplyScalar(0.5);
        const emissive = isSelectedBond ? '#704214' : '#000000';

        // First half: from atomId1's end toward midpoint
        bondHalves.push({
          from: start, to: midpoint, halfLen: length / 2,
          color: bond.color1 || bond.color, bondRadius, emissive, bondKey: bond.key,
          // For periodic stubs, BOTH halves belong to atomId1 (the stub's owning
          // atom).  The stub is entirely on one atom's side of the cell boundary,
          // so dragging atomId1 should update both halves, and dragging atomId2
          // should not affect this stub at all.
          ownAtomId: bond.atomId1, otherAtomId: bond.periodicStub ? bond.atomId1 : bond.atomId2, isFirstHalf: true,
          // For periodic stubs, store the WireBond's `end` (the cell-boundary
          // endpoint of the full stub) so that during drag we can recompute the
          // midpoint from the atom's new position and this fixed boundary point.
          fixedEnd: bond.periodicStub ? end.clone() : null,
        });
        // Second half: from midpoint toward atomId2's end
        bondHalves.push({
          from: midpoint, to: end, halfLen: length / 2,
          color: bond.color2 || bond.color, bondRadius, emissive, bondKey: bond.key,
          ownAtomId: bond.periodicStub ? bond.atomId1 : bond.atomId2, otherAtomId: bond.atomId1, isFirstHalf: false,
          fixedEnd: bond.periodicStub ? end.clone() : null,
        });
      }

      // Group bond halves by (bondRadius, emissive) key for instancing.
      const byBondRadius = new Map<string, BondHalf[]>();
      for (const half of bondHalves) {
        const key = `${Math.round(half.bondRadius * 1000)}_${half.emissive}`;
        if (!byBondRadius.has(key)) byBondRadius.set(key, []);
        byBondRadius.get(key)!.push(half);
      }

      const _color = new THREE.Color();
      const _matrix = new THREE.Matrix4();

      // Shared low-poly cylinder geometry for bond hit-testing
      // Scale is applied per-mesh via mesh.scale.set()
      const hitTestCylinderGeometry = new THREE.CylinderGeometry(1, 1, 1, 4);
      const hitTestCylinderMaterial = new THREE.MeshBasicMaterial({ visible: false });

      for (const [, halves] of byBondRadius) {
        const firstHalf = halves[0];
        // Use half-length = 1 in geometry; we scale each instance via matrix.
        const geo = new THREE.CylinderGeometry(firstHalf.bondRadius, firstHalf.bondRadius, 1, 8);
        const mat = new THREE.MeshPhongMaterial({
          specular: new THREE.Color(0x333333),
          emissive: new THREE.Color(firstHalf.emissive),
          shininess: surfaceShininess,
        });
        const im = new THREE.InstancedMesh(geo, mat, halves.length);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(halves.length * 3), 3);

        for (let i = 0; i < halves.length; i++) {
          const half = halves[i];

          // Use shared buildCylinderMatrix so updateAtomPosition() produces
          // identical results when it recomputes the same half during drag.
          buildCylinderMatrix(half.from, half.to, _matrix);
          im.setMatrixAt(i, _matrix);
          _color.set(half.color);
          im.setColorAt(i, _color);

          // Register this half in bondHalfIndex under BOTH endpoint atoms so
          // that updateAtomPosition() finds it regardless of which end moves.
          // Only register for atoms that have a hit-mesh (selectable atoms);
          // periodic ghost atoms have fixed positions and are never dragged.
          if (half.ownAtomId && half.otherAtomId) {
            const entry = {
              im,
              index: i,
              atomId1: half.ownAtomId,
              atomId2: half.otherAtomId,
              isFirstHalf: half.isFirstHalf,
              fixedEnd: half.fixedEnd,
            };
            // Register under ownAtomId (the non-midpoint end of this half).
            if (rendererState.targets.has(half.ownAtomId)) {
              if (!rendererState.bondHalfIndex.has(half.ownAtomId)) {
                rendererState.bondHalfIndex.set(half.ownAtomId, []);
              }
              rendererState.bondHalfIndex.get(half.ownAtomId)!.push(entry);
            }
            // Also register under otherAtomId so that when the far end moves,
            // this half (which shares the midpoint) is also recomputed.
            // For periodic stubs, fixedEnd is set (the midpoint is a fixed boundary
            // point, not derived from otherAtom's position), so skip this registration
            // to prevent wrong updates when the far atom moves.
            if (!half.fixedEnd && rendererState.targets.has(half.otherAtomId)) {
              if (!rendererState.bondHalfIndex.has(half.otherAtomId)) {
                rendererState.bondHalfIndex.set(half.otherAtomId, []);
              }
              rendererState.bondHalfIndex.get(half.otherAtomId)!.push(entry);
            }
          }

          // Invisible hit-test mesh for bond selection.
          // Use shared geometry scaled to match bond dimensions.
          if (half.bondKey) {
            // Derive center and quaternion from the already-computed matrix.
            const center = new THREE.Vector3();
            const quat   = new THREE.Quaternion();
            const scl    = new THREE.Vector3();
            _matrix.decompose(center, quat, scl);

            const hitMesh = new THREE.Mesh(hitTestCylinderGeometry, hitTestCylinderMaterial);
            hitMesh.scale.set(firstHalf.bondRadius, half.halfLen, firstHalf.bondRadius);
            hitMesh.position.copy(center);
            hitMesh.quaternion.copy(quat);
            hitMesh.userData = { bondKey: half.bondKey };
            rendererState.scene!.add(hitMesh);
            rendererState.bondMeshes.push(hitMesh);
            rendererState.bondLines.push(hitMesh);
          }
        }

        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        rendererState.scene!.add(im);
        rendererState.bondInstancedMeshes.push(im);
      }
    }

    if (!data.vesta && data.unitCell && data.unitCell.edges && data.unitCell.edges.length > 0) {
      const unitCellGroup = buildUnitCellGroup(data.unitCell.edges, scale);
      if (unitCellGroup) {
        rendererState.scene!.add(unitCellGroup);
        rendererState.unitCellGroup = unitCellGroup;
      }
    }

    // Fixed atom markers: 3D cross markers visible on atom surface
    // Clear existing markers
    if (rendererState.fixedAtomMarkerGroup) {
      rendererState.scene!.remove(rendererState.fixedAtomMarkerGroup);
      disposeObject3D(rendererState.fixedAtomMarkerGroup);
    }
    rendererState.fixedAtomMarkerGroup = new THREE.Group();
    rendererState.fixedAtomMeshes.clear();

    // Add markers for fixed atoms (only for selectable atoms)
    const fixedAtoms = renderAtoms ? renderAtoms.filter(atom => atom.fixed && atom.selectable !== false) : [];
    for (const atom of fixedAtoms) {
      const configuredRadius = getConfiguredAtomRadius(atom);
      const sphereRadius = Math.max(configuredRadius * sizeScale, 0.12);

      // Create 3D cross: three lines extending in ±X, ±Y, ±Z
      // Lines go from center to 1.3x radius, so tips extend beyond sphere surface
      const crossLength = sphereRadius * 1.3;
      const crossGeometry = new THREE.BufferGeometry();
      const positions = new Float32Array([
        // X-axis line: -crossLength to +crossLength
        -crossLength, 0, 0, crossLength, 0, 0,
        // Y-axis line
        0, -crossLength, 0, 0, crossLength, 0,
        // Z-axis line
        0, 0, -crossLength, 0, 0, crossLength,
      ]);
      crossGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

      const crossMaterial = new THREE.LineBasicMaterial({
        color: 0xffffff,
      });

      const cross = new THREE.LineSegments(crossGeometry, crossMaterial);
      cross.position.set(
        atom.position[0] * scale,
        atom.position[1] * scale,
        atom.position[2] * scale
      );

      rendererState.fixedAtomMarkerGroup.add(cross);
      rendererState.fixedAtomMeshes.set(atom.id, cross);
    }
    if (rendererState.fixedAtomMarkerGroup.children.length > 0) {
      rendererState.scene!.add(rendererState.fixedAtomMarkerGroup);
    }

    if (uiHooks) {
      if (uiHooks.updateCounts) {
        uiHooks.updateCounts(data.atoms.length, data.bonds ? data.bonds.length : 0);
      }
      if (uiHooks.updateAtomList) {
        uiHooks.updateAtomList(data.atoms, data.selectedAtomIds || [], data.selectedAtomId || null);
      }
    }

    if (options && options.fitCamera) {
      fitCamera(switchingStyle);
    }
    markDirty();
  }

  function fitCamera(keepDirection = false): void {
    if (rendererState.targets.size === 0) return;
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const { position, radius } of rendererState.vesta?.sites ?? rendererState.targets.values()) {
      box.expandByPoint(point.copy(position).addScalar(radius));
      box.expandByPoint(point.copy(position).addScalar(-radius));
    }
    if (rendererState.vesta) {
      for (const corner of rendererState.lastStructure?.unitCell?.corners ?? []) {
        box.expandByPoint(point.fromArray(corner).multiplyScalar(getScale()));
      }
    }
    const direction = new THREE.Vector3(0, 0, 1);
    if (keepDirection && rendererState.camera) {
      rendererState.camera.getWorldDirection(direction).negate();
    }
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const center = box.getCenter(new THREE.Vector3());

    if (rendererState.camera instanceof THREE.OrthographicCamera) {
      const cam = rendererState.camera;
      const targetSize = Math.max(maxDim * 1.2, 1);
      rendererState.orthoSize = targetSize;
      const cameraDistance = Math.max(targetSize * 2, 20);
      cam.position.copy(center).addScaledVector(direction, cameraDistance);
      cam.near = Math.max(0.1, cameraDistance / 100);
      cam.far = Math.max(1000, cameraDistance * 10);
      onResize();
    } else {
      const cam = rendererState.camera as THREE.PerspectiveCamera;
      const fov = cam.fov * (Math.PI / 180);
      const halfSpan = Math.max(size.x, size.y) / 2;
      const cameraDistance = size.z / 2 + 1.15 * halfSpan / (Math.tan(fov / 2) * (display.viewZoom || 1));
      cam.position.copy(center).addScaledVector(direction, cameraDistance);
      cam.near = Math.max(0.1, cameraDistance / 100);
      cam.far = Math.max(1000, cameraDistance * 10);
      cam.updateProjectionMatrix();
    }
    const ctrl = rendererState.controls as TrackballControls;
    if (ctrl && ctrl.target) {
      ctrl.target.copy(center);
    }
    rendererState.controls!.update();
    markDirty();
  }

  // axis: 'a'|'b'|'c'|'-a'|'-b'|'-c'  →  snap camera to look along that axis
  function snapCameraToAxis(axis: string): void {
    if (!rendererState.camera) return;

    const ctrl = rendererState.controls as TrackballControls;
    const target = (ctrl && ctrl.target) ? ctrl.target.clone() : new THREE.Vector3();

    // Compute current camera distance from target so we preserve zoom level
    const dist = rendererState.camera.position.distanceTo(target);
    const d = Math.max(dist, 1);

    let pos: THREE.Vector3;
    let up: THREE.Vector3;
    switch (axis) {
      case 'a':  pos = new THREE.Vector3(d, 0, 0);  up = new THREE.Vector3(0, 0, 1); break;
      case '-a': pos = new THREE.Vector3(-d, 0, 0); up = new THREE.Vector3(0, 0, 1); break;
      case 'b':  pos = new THREE.Vector3(0, d, 0);  up = new THREE.Vector3(0, 0, 1); break;
      case '-b': pos = new THREE.Vector3(0, -d, 0); up = new THREE.Vector3(0, 0, 1); break;
      case 'c':  pos = new THREE.Vector3(0, 0, d);  up = new THREE.Vector3(0, 1, 0); break;
      case '-c': pos = new THREE.Vector3(0, 0, -d); up = new THREE.Vector3(0, 1, 0); break;
      default: return;
    }

    rendererState.camera.position.copy(target).add(pos);
    rendererState.camera.up.copy(up);
    rendererState.camera.lookAt(target);
    rendererState.camera.updateProjectionMatrix();

    if (ctrl && ctrl.target) {
      ctrl.target.copy(target);
    }
    if (rendererState.controls) rendererState.controls.update();
    markDirty();
  }

  function setProjectionMode(mode: string): void {
    const nextMode = mode === 'orthographic' ? 'orthographic' : 'perspective';
    if (rendererState.projectionMode === nextMode) return;
    if (!rendererState.renderer || !rendererState.camera) return;

    const container = _container;
    if (!container) return;
    const { width, height } = viewportSize(container);
    const oldCamera = rendererState.camera;
    const ctrl = rendererState.controls as TrackballControls | null;
    const previousTarget = ctrl && ctrl.target ? ctrl.target.clone() : null;
    const newCamera = createCamera(nextMode, width, height);
    newCamera.position.copy(oldCamera.position);
    newCamera.up.copy(oldCamera.up);
    newCamera.quaternion.copy(oldCamera.quaternion);
    newCamera.near = oldCamera.near;
    newCamera.far = oldCamera.far;

    rendererState.camera = newCamera;
    rendererState.projectionMode = nextMode;
    applyControls(newCamera);
    const newCtrl = rendererState.controls as TrackballControls | null;
    if (newCtrl && newCtrl.target && previousTarget) {
      newCtrl.target.copy(previousTarget);
      newCamera.lookAt(previousTarget);
    }
    onResize();
  }

  function getRaycaster(): THREE.Raycaster { return rendererState.raycaster!; }
  function getMouse(): THREE.Vector2 { return rendererState.mouse!; }
  function getCamera(): THREE.Camera { return rendererState.camera!; }
  function getAtomMeshes(): Map<string, THREE.Mesh> {
    const { atomMeshes, targets } = rendererState;
    if (targets.size && !atomMeshes.size) {
      const geometry = new THREE.SphereGeometry(1, 6, 4);
      const material = new THREE.MeshBasicMaterial({ visible: false });
      for (const target of targets.values()) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData.atomId = target.id;
        mesh.scale.setScalar(target.radius);
        mesh.position.copy(target.position);
        mesh.updateMatrixWorld();
        atomMeshes.set(target.id, mesh);
      }
    }
    return atomMeshes;
  }
  function getBondMeshes(): THREE.Mesh[] { return rendererState.bondMeshes; }
  function getDragPlane(): THREE.Plane { return rendererState.dragPlane!; }

  function setControlsEnabled(enabled: boolean): void {
    const ctrl = rendererState.controls as TrackballControls | null;
    if (ctrl && ctrl.enabled !== undefined) {
      ctrl.enabled = enabled;
    }
  }

  function addOnCameraMove(callback: () => void): () => void {
    rendererState.onCameraMoveCallbacks.push(callback);
    return () => {
      const index = rendererState.onCameraMoveCallbacks.indexOf(callback);
      if (index >= 0) rendererState.onCameraMoveCallbacks.splice(index, 1);
    };
  }

  function getScale(): number { return rendererState.lastScale || 1; }

  function updateLighting(): void {
    if (!rendererState.ambientLight || !rendererState.keyLight ||
        !rendererState.fillLight || !rendererState.rimLight || !rendererState.camera) {
      return;
    }
    const enabled = lighting.lightingEnabled !== false;
    rendererState.ambientLight.intensity = enabled ? (lighting.ambientIntensity ?? 0.5) * Math.PI : 0;
    rendererState.keyLight.intensity = enabled ? (lighting.keyLight?.intensity ?? 0.7) * Math.PI : 0;
    rendererState.fillLight.intensity = enabled ? (lighting.fillLight?.intensity ?? 0) * Math.PI : 0;
    rendererState.rimLight.intensity = enabled ? (lighting.rimLight?.intensity ?? 0) * Math.PI : 0;
    rendererState.ambientLight.color.set(resolveLightColor(lighting.ambientColor, '#ffffff'));
    rendererState.keyLight.color.set(resolveLightColor(lighting.keyLight?.color, '#CCCCCC'));
    rendererState.fillLight.color.set(resolveLightColor(lighting.fillLight?.color, '#ffffff'));
    rendererState.rimLight.color.set(resolveLightColor(lighting.rimLight?.color, '#ffffff'));
    applySurfaceShininess();
    updateLightsForCamera();
    markDirty();
  }

  /**
   * Apply lightweight display-setting changes that do NOT require rebuilding geometry.
   *
   * Handled here (mutate existing scene objects):
   *   - showAxes         – toggle axes helper visibility
   *   - backgroundColor  – set scene background color
   *   - unitCellColor    – recolor existing unit-cell mesh materials
   *
   * NOT handled here (require a full renderStructure() call to rebuild geometry):
   *   - unitCellThickness  – tube radius is baked into BufferGeometry at render time
   *   - unitCellLineStyle  – dashed vs. solid uses different material/geometry types
   *
   * Callers that change thickness or line style must call renderStructure() directly
   * (see interactionDisplay.ts rerenderStructure).
   */
  function updateDisplaySettings(): void {
    if (!rendererState.vesta && rendererState.scene && display.backgroundColor) {
      rendererState.scene.background = new THREE.Color(display.backgroundColor);
    }
    if (rendererState.unitCellGroup && display.unitCellColor) {
      const nextColor = new THREE.Color(display.unitCellColor);
      rendererState.unitCellGroup.traverse((node: THREE.Object3D) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.material) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) {
          if (material && 'color' in material) {
            (material as THREE.MeshBasicMaterial).color.set(nextColor);
          }
        }
      });
    }
    markDirty();
  }

  function exportHighResolutionImage(options?: { scale?: number; longEdge?: number; transparent?: boolean }): { dataUrl: string; width: number; height: number } | null {
    if (!rendererState.renderer || !rendererState.camera || !rendererState.scene) return null;

    const renderer = rendererState.renderer;
    const camera = rendererState.camera;
    const scene = rendererState.scene;
    const requestedScale = options && Number.isFinite(Number(options.scale)) ? Number(options.scale) : 4;
    const background = scene.background;
    const clearAlpha = renderer.getClearAlpha();

    const originalSize = renderer.getSize(new THREE.Vector2());
    const originalWidth = Math.max(1, Math.round(originalSize.x));
    const originalHeight = Math.max(1, Math.round(originalSize.y));
    const scale = options?.longEdge && Number.isFinite(options.longEdge) && options.longEdge > 0
      ? options.longEdge / Math.max(originalWidth, originalHeight)
      : Math.max(1, requestedScale);
    const originalPixelRatio = renderer.getPixelRatio();
    const perspectiveAspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : null;
    const orthoFrustum = camera instanceof THREE.OrthographicCamera ? {
      left: camera.left,
      right: camera.right,
      top: camera.top,
      bottom: camera.bottom,
      zoom: camera.zoom,
    } : null;

    const maxTextureSize = (renderer.capabilities as { maxTextureSize?: number })?.maxTextureSize || 8192;
    const targetWidthRaw = Math.max(1, Math.round(originalWidth * scale));
    const targetHeightRaw = Math.max(1, Math.round(originalHeight * scale));
    const maxTarget = Math.max(targetWidthRaw, targetHeightRaw);
    const limitScale = maxTarget > maxTextureSize ? maxTextureSize / maxTarget : 1;
    const targetWidth = Math.max(1, Math.floor(targetWidthRaw * limitScale));
    const targetHeight = Math.max(1, Math.floor(targetHeightRaw * limitScale));

    const originals = new Map<THREE.InstancedMesh, THREE.SphereGeometry>();
    try {
      for (const mesh of rendererState.atomInstancedMeshes) {
        const geometry = mesh.geometry;
        if (geometry instanceof THREE.SphereGeometry && geometry.parameters.widthSegments < 16) {
          originals.set(mesh, geometry);
          mesh.geometry = new THREE.SphereGeometry(geometry.parameters.radius, 16, 12);
        }
      }
      if (options?.transparent) {
        scene.background = null;
        renderer.setClearAlpha(0);
      }
      renderer.setPixelRatio(1);
      renderer.setSize(targetWidth, targetHeight, false);
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.aspect = targetWidth / targetHeight;
      } else if (camera instanceof THREE.OrthographicCamera) {
        const frustum = getOrthoFrustum(targetWidth, targetHeight);
        camera.left = frustum.left; camera.right = frustum.right;
        camera.top = frustum.top; camera.bottom = frustum.bottom;
        camera.zoom = display.viewZoom || 1;
      }
      camera.updateProjectionMatrix();
      updateLightsForCamera();
      renderer.render(scene, camera);
      return {
        dataUrl: renderer.domElement.toDataURL('image/png'),
        width: targetWidth,
        height: targetHeight,
      };
    } finally {
      for (const [mesh, geometry] of originals) {
        mesh.geometry.dispose();
        mesh.geometry = geometry;
      }
      scene.background = background;
      renderer.setClearAlpha(clearAlpha);
      renderer.setPixelRatio(originalPixelRatio);
      renderer.setSize(originalWidth, originalHeight, false);
      if (camera instanceof THREE.PerspectiveCamera && perspectiveAspect !== null) {
        camera.aspect = perspectiveAspect;
      } else if (camera instanceof THREE.OrthographicCamera && orthoFrustum) {
        camera.left = orthoFrustum.left; camera.right = orthoFrustum.right;
        camera.top = orthoFrustum.top; camera.bottom = orthoFrustum.bottom;
        camera.zoom = orthoFrustum.zoom;
      }
      camera.updateProjectionMatrix();
      updateLightsForCamera();
      renderer.render(scene, camera);
    }
  }

  function updateAtomPosition(atomId: string, position: THREE.Vector3): void {
    rendererState.vesta?.move(atomId, position);
    rendererState.targets.get(atomId)?.position.copy(position);
    const hitMesh = rendererState.atomMeshes.get(atomId);
    if (hitMesh) {
      hitMesh.position.copy(position);
      hitMesh.updateMatrixWorld();
    }
    // Update the corresponding instance in the InstancedMesh so the visual moves too.
    const entry = rendererState.atomInstanceIndex.get(atomId);
    if (entry) {
      const { im, index } = entry;
      im.getMatrixAt(index, _uapMatrix);
      // Decompose, replace translation, recompose — using pre-allocated scratch objects.
      _uapMatrix.decompose(_uapPos, _uapQuat, _uapSca);
      _uapPos.copy(position);
      _uapMatrix.compose(_uapPos, _uapQuat, _uapSca);
      im.setMatrixAt(index, _uapMatrix);
      im.instanceMatrix.needsUpdate = true;
      im.boundingSphere = null;
    }

    // Incrementally update all bond half-cylinders that have this atom as an
    // endpoint.  Each entry is registered under BOTH endpoint atoms, so when
    // atom A moves we find both halves of every A-B bond here.
    // We look up the current world position of each endpoint from atomMeshes
    // (always up to date) and recompute only the affected instance matrices.
    const halfEntries = rendererState.bondHalfIndex.get(atomId);
    if (halfEntries && halfEntries.length > 0) {
      // Track which InstancedMeshes were touched so we upload only once each.
      const dirtyIMs = new Set<THREE.InstancedMesh>();

      for (const he of halfEntries) {
        // Resolve world positions for both full endpoints.
        // For the atom being dragged, use the new position directly.
        // For the other atom, read its current hit-mesh position.
        const posA = he.atomId1 === atomId
          ? position
          : rendererState.targets.get(he.atomId1)?.position;

        if (!posA) continue;

        // For cross-boundary periodic stubs, fixedEnd stores the cell-boundary
        // endpoint of the full stub.  We recalculate the midpoint between the
        // atom's live position and this boundary point, then draw each half.
        // Using the raw position of the other atom would produce a wrong bond
        // that crosses the entire cell.
        let to: THREE.Vector3;
        let from: THREE.Vector3;
        if (he.fixedEnd) {
          // Periodic stub: both halves belong to the same atom (atomId1).
          // `fixedEnd` is the cell-boundary endpoint of the full stub.
          // Recompute the midpoint between the atom's live position and the
          // fixed boundary point, then assign the correct segment.
          _uapMid.addVectors(posA, he.fixedEnd).multiplyScalar(0.5);
          from = he.isFirstHalf ? posA    : _uapMid;
          to   = he.isFirstHalf ? _uapMid : he.fixedEnd;
        } else {
          // Ordinary bond: recompute midpoint from both live atom positions.
          const posB = he.atomId2 === atomId
            ? position
            : rendererState.targets.get(he.atomId2)?.position;
          if (!posB) continue;
          // midpoint between the two full atom endpoints — use scratch to avoid allocation.
          _uapMid.addVectors(posA, posB).multiplyScalar(0.5);
          from = he.isFirstHalf ? posA    : _uapMid;
          to   = he.isFirstHalf ? _uapMid : posA;
        }

        buildCylinderMatrix(from, to, _uapMatrix);
        he.im.setMatrixAt(he.index, _uapMatrix);
        dirtyIMs.add(he.im);
      }

      for (const im of dirtyIMs) {
        im.boundingSphere = null;
        im.instanceMatrix.needsUpdate = true;
      }
    }

    // Update fixed atom marker position
    const fixedMarker = rendererState.fixedAtomMeshes.get(atomId);
    if (fixedMarker) {
      fixedMarker.position.copy(position);
    }

    markDirty();
  }

  // axis: 'tiltUp'|'tiltDown'|'rotateLeft'|'rotateRight'|'rollCCW'|'rollCW'
  // Rotates the camera around controls.target by angleDeg.
  function rotateCameraBy(axis: string, angleDeg: number): void {
    if (!rendererState.camera) return;
    const ctrl = rendererState.controls as TrackballControls;
    const target = (ctrl && ctrl.target) ? ctrl.target.clone() : new THREE.Vector3();

    const rad = (angleDeg * Math.PI) / 180;
    const cam = rendererState.camera;

    // The three camera-space axes
    const forward = new THREE.Vector3().subVectors(target, cam.position).normalize();
    const right = new THREE.Vector3().crossVectors(forward, cam.up).normalize();
    // re-orthogonalise up in case of floating-point drift
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();

    let rotAxis: THREE.Vector3;
    let angle = rad;
    switch (axis) {
      case 'tiltUp':    rotAxis = right;   break;
      case 'tiltDown':  rotAxis = right;   angle = -rad; break;
      case 'rotateLeft':  rotAxis = up;    break;
      case 'rotateRight': rotAxis = up;    angle = -rad; break;
      case 'rollCCW': rotAxis = forward; break;
      case 'rollCW':  rotAxis = forward; angle = -rad; break;
      default: return;
    }

    const q = new THREE.Quaternion().setFromAxisAngle(rotAxis, angle);
    // Rotate camera position around target
    const offset = new THREE.Vector3().subVectors(cam.position, target).applyQuaternion(q);
    cam.position.copy(target).add(offset);
    // Rotate camera up vector
    cam.up.copy(up).applyQuaternion(q);
    cam.lookAt(target);
    cam.updateProjectionMatrix();

    if (ctrl && ctrl.target) ctrl.target.copy(target);
    if (rendererState.controls) rendererState.controls.update();
    markDirty();
  }

  function dispose(): void {
    if (rendererState.animationFrameId !== null) {
      cancelAnimationFrame(rendererState.animationFrameId);
      rendererState.animationFrameId = null;
    }
    _resizeObserver?.disconnect();
    _resizeObserver = null;
    _container = null;
    window.removeEventListener('resize', _onResizeDebounced);
    window.removeEventListener('beforeunload', dispose);
    if (rendererState.statusInterval) {
      clearInterval(rendererState.statusInterval);
      rendererState.statusInterval = null;
    }
    for (const mesh of rendererState.atomMeshes.values()) {
      rendererState.scene?.remove(mesh);
      disposeObject3D(mesh);
    }
    rendererState.atomMeshes.clear();
    rendererState.vesta?.dispose();
    rendererState.vesta = undefined;
    rendererState.targets.clear();
    rendererState.atomInstanceIndex.clear();

    for (const im of rendererState.atomInstancedMeshes) {
      rendererState.scene?.remove(im);
      disposeInstancedMesh(im);
    }
    rendererState.atomInstancedMeshes = [];

    for (const mesh of rendererState.extraMeshes) {
      rendererState.scene?.remove(mesh);
      disposeObject3D(mesh);
    }
    rendererState.extraMeshes = [];

    for (const mesh of rendererState.bondMeshes) {
      rendererState.scene?.remove(mesh);
      disposeObject3D(mesh);
    }
    rendererState.bondMeshes = [];
    rendererState.bondLines = [];

    for (const im of rendererState.bondInstancedMeshes) {
      rendererState.scene?.remove(im);
      disposeInstancedMesh(im);
    }
    rendererState.bondInstancedMeshes = [];
    rendererState.bondHalfIndex.clear();

    if (rendererState.unitCellGroup) {
      rendererState.scene?.remove(rendererState.unitCellGroup);
      disposeObject3D(rendererState.unitCellGroup);
      rendererState.unitCellGroup = null;
    }

    if (rendererState.fixedAtomMarkerGroup) {
      rendererState.scene?.remove(rendererState.fixedAtomMarkerGroup);
      disposeObject3D(rendererState.fixedAtomMarkerGroup);
      rendererState.fixedAtomMarkerGroup = null;
    }
    rendererState.fixedAtomMeshes.clear();

    const ctrl = rendererState.controls as TrackballControls | null;
    if (ctrl && ctrl.dispose) {
      ctrl.dispose();
    }
    rendererState.controls = null;
    rendererState.onCameraMoveCallbacks.length = 0;

    if (rendererState.renderer) {
      rendererState.renderer.dispose();
      rendererState.renderer = null;
    }

    rendererState.ambientLight = null;
    rendererState.keyLight = null;
    rendererState.fillLight = null;
    rendererState.rimLight = null;
    rendererState.lastStructure = undefined;
    rendererState.scene = null;
    rendererState.camera = null;
    rendererState.raycaster = null;
    rendererState.mouse = null;
    rendererState.dragPlane = null;
  }

  function observe(container: HTMLElement): void {
    _container = container;
    if (typeof ResizeObserver !== 'undefined') {
      _resizeObserver?.disconnect();
      _resizeObserver = new ResizeObserver(onResize);
      _resizeObserver.observe(container);
    } else {
      window.addEventListener('resize', _onResizeDebounced);
    }
  }

  return {
    display, lighting, rendererState, _uapMatrix, observe,
    _selectionColor, markDirty, resolveLightColor, viewportSize,
    createCamera, applyControls, animate, updateLightsForCamera,
    onResize, renderStructure, fitCamera, snapCameraToAxis,
    setProjectionMode, getRaycaster, getMouse, getCamera,
    getAtomMeshes, getBondMeshes, getDragPlane, setControlsEnabled,
    addOnCameraMove, getScale, updateLighting, updateDisplaySettings,
    exportHighResolutionImage, updateAtomPosition, rotateCameraBy, dispose,
  };
}
