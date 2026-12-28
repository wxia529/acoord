import * as THREE from 'three';
import type { RendererApi, AtomTarget } from './renderer/types.js';
import type { Bond, Structure } from './types/wire.js';
export interface Point {
  x: number;
  y: number;
}
interface Site extends Point {
  target: AtomTarget;
  radius: number;
}
interface Segment {
  a: Point;
  b: Point;
  bond: Bond;
}
/** Shortest projected distance to a finite bond or brush stroke. */
export function segmentDistance(p: Point, a: Point, b: Point): number {
  const x = b.x - a.x,
    y = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)));
  return Math.hypot(p.x - a.x - x * t, p.y - a.y - y * t);
}
/** Even-odd polygon rule for freehand selections. */
export function insideLasso(p: Point, path: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const a = path[i],
      b = path[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Per-camera index. Narrow sphere tests to candidates in the cursor tile. */
export class Hits {
  private stamp = '';
  private data?: Structure;
  sites: Site[] = [];
  numbers = new Map<string, number>();
  private tiles = new Map<number, Site[]>();
  private edges = new Map<number, Segment[]>();
  private big: Site[] = [];
  private long: Segment[] = [];
  private ray = new THREE.Raycaster();
  constructor(
    private engine: RendererApi,
    private canvas: HTMLCanvasElement,
  ) {}
  /** Invalidate after a local position preview. */
  invalidate(): void {
    this.stamp = '';
  }
  /** Reproject when the camera, viewport or render payload changes. */
  refresh(): void {
    const camera = this.engine.getCamera();
    camera.updateMatrixWorld();
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    const data = this.engine.getMouseData?.();
    const stamp = [w, h, ...camera.matrixWorld.elements, ...camera.projectionMatrix.elements].join(',');
    if (stamp === this.stamp && data === this.data) return;
    if (this.data !== data) {
      this.numbers.clear();
      data?.atoms.forEach((atom, index) => this.numbers.set(atom.id, index));
    }
    this.data = data;
    this.stamp = stamp;
    this.tiles.clear();
    this.edges.clear();
    this.sites = [];
    this.big = [];
    this.long = [];
    const v = new THREE.Vector3();
    const project = (): Point => ({ x: ((1 + v.x) * w) / 2, y: ((1 - v.y) * h) / 2 });
    const add = <T>(
      map: Map<number, T[]>,
      large: T[],
      value: T,
      x: number,
      y: number,
      x2: number,
      y2: number,
    ): void => {
      if (x2 - x > 320 || y2 - y > 320) {
        large.push(value);
        return;
      }
      for (let i = Math.floor(x / 40); i <= Math.floor(x2 / 40); i++)
        for (let j = Math.floor(y / 40); j <= Math.floor(y2 / 40); j++) {
          const key = i + j * 65536;
          const list = map.get(key);
          if (list) list.push(value);
          else map.set(key, [value]);
        }
    };
    for (const target of this.engine.getPickTargets?.() ?? this.engine.getAtomTargets().values()) {
      const depth = -v.copy(target.position).applyMatrix4(camera.matrixWorldInverse).z;
      v.copy(target.position).project(camera);
      if (!(Math.abs(v.z) <= 1)) continue;
      const radius =
        (target.radius * h * camera.projectionMatrix.elements[5]) /
        2 /
        (camera instanceof THREE.PerspectiveCamera ? Math.max(0.0001, depth - target.radius) : 1);
      const site = { ...project(), target, radius };
      const { x, y } = site;
      this.sites.push(site);
      add(this.tiles, this.big, site, x - radius, y - radius, x + radius, y + radius);
    }
    const screen = (xyz: Bond['start']): Point => {
      v.fromArray(xyz).multiplyScalar(this.engine.getScale()).project(camera);
      return project();
    };
    for (const bond of data?.renderBonds ?? []) {
      const a = screen(bond.start),
        b = screen(bond.end);
      if (!Number.isFinite(a.x + a.y + b.x + b.y)) continue;
      add(
        this.edges,
        this.long,
        { a, b, bond },
        Math.min(a.x, b.x) - 6,
        Math.min(a.y, b.y) - 6,
        Math.max(a.x, b.x) + 6,
        Math.max(a.y, b.y) + 6,
      );
    }
  }
  /** Pick the frontmost atom under a CSS pixel. */
  atom(p: Point): Site | undefined {
    const ray = this.ray;
    ray.setFromCamera(
      new THREE.Vector2((2 * p.x) / this.canvas.clientWidth - 1, 1 - (2 * p.y) / this.canvas.clientHeight),
      this.engine.getCamera(),
    );
    let best = Infinity,
      hit: Site | undefined;
    const test = (site: Site): void => {
      const { position, radius } = site.target;
      const d = ray.ray.distanceSqToPoint(position);
      if (d > radius * radius) return;
      const depth =
        Math.sqrt(Math.max(0, position.distanceToSquared(ray.ray.origin) - d)) -
        Math.sqrt(radius * radius - d);
      if (depth < best) {
        best = depth;
        hit = site;
      }
    };
    this.tiles.get(Math.floor(p.x / 40) + 65536 * Math.floor(p.y / 40))?.forEach(test);
    this.big.forEach(test);
    return hit;
  }
  /** Pick the closest projected bond segment within six pixels. */
  bond(p: Point): Segment | undefined {
    let best = 6,
      hit: Segment | undefined;
    const test = (s: Segment): void => {
      const d = segmentDistance(p, s.a, s.b);
      if (d < best) {
        best = d;
        hit = s;
      }
    };
    this.edges.get(Math.floor(p.x / 40) + 65536 * Math.floor(p.y / 40))?.forEach(test);
    this.long.forEach(test);
    return hit;
  }
}
