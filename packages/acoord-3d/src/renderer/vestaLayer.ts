import { vestaLighting } from '../vestaLighting.js';
import * as THREE from 'three';
import geometry from '../../../acoord-python/src/acoord/geometry.json';
import fragmentShader from '../../../acoord-python/src/acoord/fragment.glsl';
import type { AtomTarget } from './types.js';
import type { Structure } from '../types/wire.js';

type Figure = NonNullable<Structure['vesta']>;
type Batch = THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

// Adapt the scientific fragment shader to the live trackball. Subtract the
// crystal center before projecting depth so panning and zooming do not change fog.
const vertexShader = `
uniform vec3 center;
uniform float worldScale;
out vec3 n,col;
out vec3 viewPosition;
void main() {
  vec4 world = instanceMatrix * vec4(position, 1.);
  n = mat3(viewMatrix) * mat3(instanceMatrix) * normal;
  col = instanceColor;
  viewPosition = mat3(viewMatrix) * (world.xyz - center) / worldScale;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

interface Image {
  site: AtomTarget;
  index: number;
  offset: THREE.Vector3;
  edges: number[];
}

/** Interactive physical-size layer. Only original IDs are exposed to editing tools. */
export class VestaLayer {
  readonly group = new THREE.Group();
  readonly sites: AtomTarget[] = [];
  private readonly selectedBonds: Set<string>;
  private readonly images = new Map<string, Image[]>();
  private readonly batches: Batch[] = [];
  private readonly spheres: Batch;
  private readonly rods: Batch;
  private readonly dashes: Batch;
  private readonly slots: number[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly tint = new THREE.Color();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly mid = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly direction = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly dimensions = new THREE.Vector3();
  private readonly origin = new THREE.Vector3();

  constructor(
    private readonly figure: Figure,
    private readonly data: Structure,
    private readonly scale: number,
    targets: Map<string, AtomTarget>,
  ) {
    this.selectedBonds = new Set(data.selectedBondKeys);
    const center = new THREE.Vector3();
    for (const vector of figure.cell) center.add(new THREE.Vector3(...vector));
    center.multiplyScalar(scale / 2);
    const batch = (mesh: THREE.BufferGeometry, count: number, primitive: 'sphere' | 'bond' | 'line'): Batch => {
      const uniforms: Record<string, THREE.IUniform> = {
        center: { value: center },
        worldScale: { value: scale },
        ...vestaLighting(figure, primitive),
      };
      const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader,
        fragmentShader,
        glslVersion: THREE.GLSL3,
      });
      const im = new THREE.InstancedMesh(mesh, material, count);
      im.frustumCulled = false;
      this.batches.push(im);
      if (count) this.group.add(im);
      return im;
    };
    const segments =
      figure.positions.length > 2000 ? 16 : figure.positions.length > 500 ? 32 : geometry.segments;
    this.spheres = batch(
      new THREE.SphereGeometry(1, segments, segments / 2),
      figure.positions.length,
      'sphere',
    );
    let regular = 0,
      dashed = 0;
    for (const [, , dash] of figure.bonds)
      this.slots.push(dash ? dashed++ * geometry.dashCount : regular++ * 2);
    const cylinder = (): THREE.CylinderGeometry =>
      new THREE.CylinderGeometry(1, 1, 1, Math.min(segments, 32), 1, true);
    this.rods = batch(cylinder(), regular * 2, 'bond');
    this.dashes = batch(cylinder(), dashed * geometry.dashCount, 'line');
    const source = new Map(data.atoms.map((atom) => [atom.id, atom]));
    const byIndex: Image[] = [];
    figure.siteIds.forEach((id, index) => {
      const atom = source.get(id);
      if (!atom) throw new Error('VESTA image has no source atom.');
      const position = new THREE.Vector3(...figure.positions[index]).multiplyScalar(scale);
      const radius = figure.radii[index] * scale;
      const base = new THREE.Vector3(...atom.position).multiplyScalar(scale);
      const site = { id, position, radius, initialRadius: radius, initialScale: 1 };
      this.sites.push(site);
      const offset = position.clone().sub(base);
      const image = { site, index, offset, edges: [] };
      byIndex.push(image);
      let copies = this.images.get(id);
      if (!copies) {
        copies = [];
        this.images.set(id, copies);
        // Tools operate on the original unwrapped position, independent of the picked image.
        targets.set(id, { ...site, position: base });
      }
      copies.push(image);
    });
    const selected = new Set(data.selectedAtomIds);
    for (const id of this.images.keys()) this.select(id, selected.has(id));
    figure.bonds.forEach(([i, j], k) => {
      byIndex[i].edges.push(k);
      byIndex[j].edges.push(k);
      this.edge(k);
    });
    const edges = data.unitCell?.edges ?? [];
    const cell = batch(cylinder(), edges.length, 'line');
    edges.forEach((edge, k) => {
      this.rod(
        cell,
        k,
        this.a.fromArray(edge.start).multiplyScalar(scale),
        this.b.fromArray(edge.end).multiplyScalar(scale),
        geometry.cellRadius,
        geometry.cellColor,
      );
    });
  }

  private sphere(site: AtomTarget, index: number): void {
    const r = site.radius;
    this.spheres.setMatrixAt(index, this.matrix.makeScale(r, r, r).setPosition(site.position));
    this.spheres.instanceMatrix.needsUpdate = true;
  }

  /** Highlight or restore every displayed translation of a source atom. */
  select(id: string, selected: boolean): boolean {
    const copies = this.images.get(id);
    if (!copies) return false;
    for (const { site, index } of copies) {
      site.radius = site.initialRadius * (selected ? 1.12 : 1);
      this.sphere(site, index);
      this.spheres.setColorAt(
        index,
        selected ? this.tint.set('#f6d55c') : this.tint.fromArray(this.figure.colors[index]),
      );
    }
    if (this.spheres.instanceColor) this.spheres.instanceColor.needsUpdate = true;
    return true;
  }

  /** Preview in world units from the unwrapped model position without accumulating drift. */
  move(id: string, position: THREE.Vector3): void {
    const copies = this.images.get(id);
    if (!copies) return;
    for (const { site, offset, index } of copies) {
      site.position.addVectors(position, offset);
      this.sphere(site, index);
    }
    for (const copy of copies) for (const k of copy.edges) this.edge(k);
  }

  private rod(im: Batch, index: number, a: THREE.Vector3, b: THREE.Vector3, r: number, rgb: number[]): void {
    const d = this.direction.subVectors(b, a);
    const length = d.length();
    this.rotation.setFromUnitVectors(this.up, d.normalize());
    this.dimensions.set(r * this.scale, length, r * this.scale);
    this.origin.addVectors(a, b).multiplyScalar(0.5);
    im.setMatrixAt(index, this.matrix.compose(this.origin, this.rotation, this.dimensions));
    im.setColorAt(index, this.tint.fromArray(rgb));
    im.instanceMatrix.needsUpdate = true;
  }

  private edge(k: number): void {
    const [i, j, dash] = this.figure.bonds[k];
    const p = this.sites[i].position,
      q = this.sites[j].position;
    const hit = this.data.renderBonds[k];
    const slot = this.slots[k];
    if (dash) {
      for (let n = 0; n < geometry.dashCount; n++) {
        const t = geometry.dashStart + geometry.dashSpacing * n;
        this.rod(
          this.dashes,
          slot + n,
          this.a.lerpVectors(p, q, t),
          this.b.lerpVectors(p, q, t + geometry.dashLength),
          geometry.dashRadius,
          geometry.dashColor,
        );
      }
      return;
    }
    const fraction = THREE.MathUtils.clamp(
      0.5 +
        (geometry.splitWeight * (this.figure.radii[i] - this.figure.radii[j]) * this.scale) /
          Math.max(1e-9, p.distanceTo(q)),
      0.01,
      0.99,
    );
    this.mid.lerpVectors(p, q, fraction);
    const r = this.figure.material.bond_radius;
    const highlight = hit.key && this.selectedBonds.has(hit.key);
    const selected = [1, 0.76, 0.25];
    this.rod(this.rods, slot, p, this.mid, r, highlight ? selected : this.figure.colors[i]);
    this.rod(this.rods, slot + 1, this.mid, q, r, highlight ? selected : this.figure.colors[j]);
  }

  /** Release instance buffers, materials and geometries when the document or style changes. */
  dispose(): void {
    this.group.removeFromParent();
    for (const im of this.batches) {
      im.dispose();
      im.geometry.dispose();
      im.material.dispose();
    }
  }
}
