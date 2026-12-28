import * as THREE from 'three';
import type { RendererApi } from './types.js';

type Camera = THREE.OrthographicCamera | THREE.PerspectiveCamera;

interface Pose {
  target: THREE.Vector3;
  position: THREE.Vector3;
  up: THREE.Vector3;
  mode: 'orthographic' | 'perspective';
  span: number;
}

function pose(renderer: RendererApi): Pose {
  const camera = renderer.getCamera() as Camera;
  const target = renderer.getCameraTarget?.()?.clone() ?? new THREE.Vector3();
  const ortho = 'isOrthographicCamera' in camera;
  return {
    target, position: camera.position.clone(), up: camera.up.clone(),
    mode: ortho ? 'orthographic' : 'perspective',
    span: ortho ? Math.min(camera.top, camera.right) / camera.zoom : camera.zoom,
  };
}

function equivalent(a: Pose, b: Pose): boolean {
  return a.mode === b.mode && Math.abs(a.span - b.span) < 1e-8
    && a.position.distanceToSquared(b.position) < 1e-12
    && a.up.distanceToSquared(b.up) < 1e-12 && a.target.distanceToSquared(b.target) < 1e-12;
}

function update(renderer: RendererApi): void {
  const camera = renderer.getCamera() as Camera;
  const target = renderer.getCameraTarget?.();
  if (target) camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  if ('isOrthographicCamera' in camera) renderer.getDisplayStore().viewZoom = camera.zoom;
  renderer.markDirty();
}

/** Each settled camera gesture contributes one entry, independent of geometry undo. */
export class ViewHistory {
  private entries: Pose[] = [];
  private index = -1;
  private pending?: ReturnType<typeof setTimeout>;

  constructor(private renderer: RendererApi, private changed: (back: boolean, forward: boolean) => void) {}

  record(): void {
    clearTimeout(this.pending);
    const next = pose(this.renderer);
    if (this.index >= 0 && equivalent(this.entries[this.index], next)) return;
    this.entries.splice(this.index + 1);
    this.entries.push(next);
    if (this.entries.length > 60) this.entries.shift();
    this.index = this.entries.length - 1;
    this.changed(this.index > 0, false);
  }

  schedule(): void {
    clearTimeout(this.pending);
    this.pending = setTimeout(() => this.record(), 200);
  }

  step(delta: -1 | 1): void {
    this.record();
    const next = this.entries[this.index + delta];
    if (!next) return;
    this.index += delta;
    const renderer = this.renderer;
    renderer.setProjectionMode(next.mode);
    const camera = renderer.getCamera() as Camera;
    renderer.getCameraTarget?.()?.copy(next.target);
    camera.position.copy(next.position);
    camera.up.copy(next.up);
    camera.zoom = 'isOrthographicCamera' in camera ? Math.min(camera.top, camera.right) / next.span : next.span;
    update(renderer);
    this.changed(this.index > 0, this.index < this.entries.length - 1);
  }

  dispose(): void {
    clearTimeout(this.pending);
    this.entries = [];
  }
}

/** Project a CSS pixel onto the plane perpendicular to the current viewing direction. */
export function focalPoint(renderer: RendererApi, canvas: HTMLCanvasElement, x: number, y: number): THREE.Vector3 | null {
  const rect = canvas.getBoundingClientRect();
  const target = renderer.getCameraTarget?.();
  if (!target || !rect.width || !rect.height) return null;
  const camera = renderer.getCamera();
  camera.updateMatrixWorld();
  const mouse = renderer.getMouse().set(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height);
  const raycaster = renderer.getRaycaster();
  raycaster.setFromCamera(mouse, camera);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), target);
  return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
}

/** Translate the camera and orbit pivot by the same world-space displacement. */
export function shiftView(renderer: RendererApi, delta: THREE.Vector3): void {
  if (!delta.toArray().every(Number.isFinite)) return;
  renderer.getCameraTarget?.()?.add(delta);
  renderer.getCamera().position.add(delta);
  update(renderer);
}

/** Keep the point under the zoom cursor invariant in either projection. */
export function zoomAt(renderer: RendererApi, canvas: HTMLCanvasElement, x: number, y: number, factor: number): void {
  if (!Number.isFinite(factor) || factor <= 0) return;
  const anchor = focalPoint(renderer, canvas, x, y);
  const camera = renderer.getCamera() as Camera;
  camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, 0.002, 2000);
  update(renderer);
  const result = focalPoint(renderer, canvas, x, y);
  if (result && anchor) shiftView(renderer, anchor.sub(result));
}

/** Point the camera along an arbitrary world direction at unchanged distance. */
export function orient(renderer: RendererApi, direction: THREE.Vector3): void {
  const camera = renderer.getCamera();
  const target = renderer.getCameraTarget?.();
  if (!target || direction.lengthSq() === 0) return;
  const distance = camera.position.distanceTo(target);
  camera.position.copy(direction).normalize().multiplyScalar(distance).add(target);
  camera.up.set(0, 0, 1);
  if (Math.abs(direction.clone().normalize().z) > 0.999) camera.up.set(0, 1, 0);
  update(renderer);
}

/** Apply translation and angular velocities from a six-axis controller in local camera space. */
export function navigateSixAxes(renderer: RendererApi, axes: number[], seconds: number, gain: number): void {
  if (axes.length < 6 || !axes.slice(0, 6).every(Number.isFinite) || seconds <= 0) return;
  const [x, y, z, rx, ry, rz] = axes.slice(0, 6).map(v => Math.abs(v) < 0.04 ? 0 : THREE.MathUtils.clamp(v, -1, 1));
  if (!x && !y && !z && !rx && !ry && !rz) return;
  const amount = Math.min(seconds, 0.05) * gain;
  const camera = renderer.getCamera() as Camera;
  const target = renderer.getCameraTarget?.();
  if (!target) return;
  const world = 'isOrthographicCamera' in camera ? Math.min(camera.right, camera.top) / camera.zoom
    : camera.position.distanceTo(target) * Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
  const shift = new THREE.Vector3(-x, z, 0).applyQuaternion(camera.quaternion).multiplyScalar(world * amount);
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * amount, -rz * amount, ry * amount));
  rotation.premultiply(camera.quaternion).multiply(camera.quaternion.clone().invert());
  camera.position.sub(target).applyQuaternion(rotation).add(target).add(shift);
  camera.up.applyQuaternion(rotation);
  target.add(shift);
  camera.zoom = THREE.MathUtils.clamp(camera.zoom * Math.exp(-2 * y * amount), 0.002, 2000);
  update(renderer);
}
