import { vestaLighting } from './vestaLighting.js';
import geometrySpec from '../../acoord-python/src/acoord/geometry.json';
import * as THREE from 'three';
import vertexShader from '../../acoord-python/src/acoord/vertex.glsl';
import fragmentShader from '../../acoord-python/src/acoord/fragment.glsl';

type Vec = [number, number, number];
export interface FigureData {
  positions: Vec[];
  colors: Vec[];
  radii: number[];
  bonds: [number, number, boolean][];
  cell: Vec[];
  counts: Vec;
  material: Record<string, number>;
}
export interface FigureOptions {
  format: 'acoord.style/1';
  preset: 'vesta';
  rotate: [number, number, number];
  elements?: Record<string, { color?: string; scale?: number }>;
  boundary: 'cell' | 'closed' | 'complete';
  style: 'ball-stick' | 'spacefill';
  view: 'top' | 'side' | 'end';
  cell: boolean;
}

const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const precision = 'precision highp float;\n';

// Keep the same vertex order and diagonals as the ModernGL reference.
function mesh(sphere: boolean, segments: number): THREE.InstancedBufferGeometry {
  const points: number[] = [],
    indices: number[] = [];
  const rows = sphere ? segments / 2 : 1;
  for (let j = 0; j <= rows; j++) {
    const phi = Math.PI * (j / rows - 0.5);
    const r = sphere ? Math.cos(phi) : 1;
    for (let i = 0; i <= segments; i++) {
      const angle = (2 * Math.PI * i) / segments;
      points.push(r * Math.cos(angle), r * Math.sin(angle), sphere ? Math.sin(phi) : j);
      if (i < segments && j < rows) {
        const a = j * (segments + 1) + i,
          b = a + segments + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('local', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** Draw a physical-space reference figure using the same two shaders as ModernGL. */
export function renderFigure(
  renderer: THREE.WebGLRenderer,
  data: FigureData,
  options: FigureOptions,
  size: number,
): void {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const cell = data.cell.map((v) => new THREE.Vector3(...v));
  const center = cell.reduce((v, a) => v.add(a), new THREE.Vector3()).multiplyScalar(0.5);
  const x = cell[options.view === 'end' ? 1 : 0].clone().normalize();
  const z = x
    .clone()
    .cross(cell[options.view === 'top' ? 1 : 2])
    .normalize();
  const basis = new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z).transpose();
  const turn = new THREE.Euler(...(options.rotate.map(THREE.MathUtils.degToRad) as Vec), 'ZYX');
  const project = (p: THREE.Vector3): THREE.Vector3 => p.sub(center).applyMatrix4(basis).applyEuler(turn);
  const positions = data.positions.map((p) => project(new THREE.Vector3(...p)));
  const spheres: number[] = [],
    sticks: number[] = [],
    lines: number[] = [];
  const extent = new THREE.Vector3();
  const bound = (p: THREE.Vector3, r: number): void => {
    extent.x = Math.max(extent.x, Math.abs(p.x) + r);
    extent.y = Math.max(extent.y, Math.abs(p.y) + r);
    extent.z = Math.max(extent.z, Math.abs(p.z) + r);
  };
  const rod = (out: number[], p: THREE.Vector3, q: THREE.Vector3, r: number, c: Vec): void => {
    const axis = q.clone().sub(p);
    const unit = axis.clone().normalize();
    const seed = axes.reduce((a, b) => (Math.abs(unit.dot(a)) <= Math.abs(unit.dot(b)) ? a : b));
    const u = unit.clone().cross(seed).setLength(r);
    out.push(...p.toArray(), ...u.toArray(), ...unit.cross(u).toArray(), ...axis.toArray(), ...c);
  };
  positions.forEach((p, i) => {
    const r = data.radii[i];
    spheres.push(...p.toArray(), r, 0, 0, 0, r, 0, 0, 0, r, ...data.colors[i]);
    bound(p, r);
  });
  for (const [i, j, dashed] of data.bonds) {
    const a = positions[i],
      b = positions[j];
    if (dashed) {
      for (let n = 0; n < geometrySpec.dashCount; n++) {
        const t = geometrySpec.dashStart + geometrySpec.dashSpacing * n;
        rod(
          lines,
          a.clone().lerp(b, t),
          a.clone().lerp(b, t + geometrySpec.dashLength),
          geometrySpec.dashRadius,
          geometrySpec.dashColor as Vec,
        );
      }
    } else {
      const split = THREE.MathUtils.clamp(
        0.5 + (geometrySpec.splitWeight * (data.radii[i] - data.radii[j])) / a.distanceTo(b),
        0.01,
        0.99,
      );
      const mid = a.clone().lerp(b, split);
      rod(sticks, a, mid, data.material.bond_radius, data.colors[i]);
      rod(sticks, mid, b, data.material.bond_radius, data.colors[j]);
    }
  }
  if (options.cell) {
    const box = Array.from({ length: 8 }, (_, i) =>
      project(cell.reduce((v, a, k) => (i & (1 << k) ? v.add(a) : v), new THREE.Vector3())),
    );
    box.forEach((p, i) => {
      bound(p, geometrySpec.cellRadius);
      for (const bit of [1, 2, 4])
        if (!(i & bit)) rod(lines, p, box[i | bit], geometrySpec.cellRadius, geometrySpec.cellColor as Vec);
    });
  }
  const factor = geometrySpec.frameFraction / Math.max(extent.x, extent.y);
  const scale = new THREE.Vector3(factor, factor, -0.95 / extent.z);
  const layers: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>[] = [];
  function add(items: number[], primitive: 'sphere' | 'bond' | 'line'): void {
    const sphere = primitive === 'sphere';
    if (!items.length) return;
    const geometry = mesh(sphere, items.length / 15 > 2000 ? 24 : geometrySpec.segments);
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(items), 15);
    ['origin', 'x', 'y', 'z', 'tint'].forEach((name, k) => {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 3, k * 3));
    });
    geometry.instanceCount = items.length / 15;
    const uniforms: Record<string, THREE.IUniform> = {
      scale: { value: scale },
      sphere: { value: sphere },
      ...vestaLighting(data, primitive),
    };
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: precision + vertexShader,
      fragmentShader: precision + fragmentShader,
      uniforms,
      side: THREE.DoubleSide,
      depthFunc: THREE.LessDepth,
    });
    const layer = new THREE.Mesh(geometry, material);
    layer.frustumCulled = false;
    layer.renderOrder = layers.length;
    layers.push(layer);
    scene.add(layer);
  }
  try {
    add(spheres, 'sphere');
    add(sticks, 'bond');
    add(lines, 'line');
    renderer.setSize(size, size, false);
    renderer.setClearColor(0xffffff);
    renderer.render(scene, camera);
  } finally {
    for (const layer of layers) {
      layer.geometry.dispose();
      layer.material.dispose();
    }
  }
}
