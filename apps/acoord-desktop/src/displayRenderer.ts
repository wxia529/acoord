import { applyVestaViewport } from 'acoord-core/vesta.js';
import * as THREE from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import type { RendererApi } from 'acoord-3d';
import type { Structure } from 'acoord-core';
import type { WireRenderData } from 'acoord-core/shared/protocol.js';
import type { Triple } from 'acoord-core/builders';
import { coordinationShells, crystalGuides, defaultDisplay, periodicOffsets, styleGeometry } from 'acoord-core/display.js';
import type { DisplaySettings } from 'acoord-core/display.js';

const images = new WeakMap<RendererApi, WireRenderData>();
export const displayErrors = new EventTarget();
const failures = new WeakMap<DisplaySettings, string>();

/** Read the last renderer warning even when the tool panel has just opened. */
export function displayWarning(settings: DisplaySettings): string {
  return failures.get(settings) ?? '';
}

function report(settings: DisplaySettings, message: string): void {
  if (displayWarning(settings) === message) { return; }
  failures.set(settings, message);
  displayErrors.dispatchEvent(new Event('message'));
}

/** Read the active color when a selection highlight is cleared. */
export function displayColor(atom: { id: string; element: string; color: string }, display: DisplaySettings): string {
  return display.byId[atom.id]?.color ?? display.byElement[atom.element]?.color ?? atom.color;
}

/** Configure the instance lighting and frame payload without changing the document. */
export function styleDisplay(
  renderer: RendererApi,
  structure: Structure,
  data: WireRenderData,
  settings: DisplaySettings,
  bonds = true,
  periodic = true,
): boolean {
  const lights = renderer.getLightingStore();
  lights.ambientIntensity = settings.ambient;
  lights.keyLight = { ...lights.keyLight, intensity: settings.key };
  lights.fillLight = { ...lights.fillLight, intensity: settings.fill };
  lights.rimLight = { ...lights.rimLight, intensity: settings.rim };
  renderer.getDisplayStore().shininess = settings.shininess;
  renderer.updateLighting();
  images.delete(renderer);
  try {
    if (settings.vesta && structure.unitCell) {
      applyVestaViewport(structure, data, settings.vesta, bonds);
      report(settings, '');
      return true;
    }
    styleGeometry(structure, data, settings, bonds, periodic);
    if (settings.range.some(Boolean) && structure.unitCell) { images.set(renderer, data); }
    report(settings, '');
    return true;
  } catch (error) {
    data.viewportWarning = error instanceof Error ? error.message : String(error);
    report(settings, data.viewportWarning);
    styleGeometry(structure, data, defaultDisplay, bonds, periodic);
    return false;
  }
}

function configureSpheres(renderer: RendererApi, structure: Structure, settings: DisplaySettings): void {
  if (!renderer.getAtomInstances || (settings.quality === 'Normal' &&
    !Object.keys(settings.byElement).length && !Object.keys(settings.byId).length)) { return; }
  const groups = new Map<THREE.InstancedMesh, Float32Array>();
  for (const [id, { im, index }] of renderer.getAtomInstances()) {
    const atom = structure.getAtom(id);
    if (!atom) { continue; }
    const opacity = settings.byId[id]?.opacity ?? settings.byElement[atom.element]?.opacity ?? 1;
    if (opacity === 1) { continue; }
    const values = groups.get(im) ?? new Float32Array(im.count).fill(1);
    values[index] = opacity;
    groups.set(im, values);
  }
  const seen = new Set<THREE.InstancedMesh>();
  for (const { im } of renderer.getAtomInstances().values()) {
    if (seen.has(im)) { continue; }
    seen.add(im);
    if (settings.quality !== 'Normal' && im.geometry instanceof THREE.SphereGeometry) {
      const segments = settings.quality === 'High' ? 36 : 8;
      const old = im.geometry;
      im.geometry = new THREE.SphereGeometry(old.parameters.radius, segments, segments * 0.75);
      old.dispose();
    }
    const alpha = groups.get(im);
    if (!alpha || Array.isArray(im.material)) { continue; }
    const material = im.material;
    material.transparent = true;
    material.depthWrite = false;
    if (alpha.every(value => value === alpha[0])) {
      material.opacity = alpha[0];
    } else {
      // A single instanced sphere batch can contain both opaque and translucent
      // sites. Keep the native picking geometry and selection color buffer.
      im.geometry.setAttribute('siteOpacity', new THREE.InstancedBufferAttribute(alpha, 1));
      material.onBeforeCompile = shader => {
        shader.vertexShader = 'attribute float siteOpacity; varying float vSiteOpacity;\n' +
          shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSiteOpacity = siteOpacity;');
        shader.fragmentShader = 'varying float vSiteOpacity;\n' +
          shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vSiteOpacity;');
      };
    }
    material.needsUpdate = true;
  }
}

function addImages(
  group: THREE.Group, renderer: RendererApi, data: WireRenderData, settings: DisplaySettings, offsets: Triple[],
): void {
  const count = offsets.length * data.renderAtoms.length;
  if (!count) { return; }
  if (count > 120000 || offsets.length * data.renderBonds.length > 300000) {
    throw new Error('Reduce the periodic image range.');
  }
  const scale = renderer.getScale();
  const size = renderer.getSizeScale?.() ?? 1;
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const translation = new THREE.Vector3();
  const color = new THREE.Color();
  const batches = new Map<number, typeof data.renderAtoms>();
  for (const atom of data.renderAtoms) {
    const opacity = settings.byId[atom.id]?.opacity ?? settings.byElement[atom.element]?.opacity ?? 1;
    const list = batches.get(opacity) ?? [];
    list.push(atom);
    batches.set(opacity, list);
  }
  for (const [opacity, atoms] of batches) {
    const material = new THREE.MeshPhongMaterial({ transparent: true, opacity: opacity * 0.55, depthWrite: false });
    const mesh = new THREE.InstancedMesh(sphere, material, offsets.length * atoms.length);
    let index = 0;
    for (const offset of offsets) {
      translation.fromArray(offset);
      for (const atom of atoms) {
        const radius = Math.max(0.12, atom.radius * size);
        point.fromArray(atom.position).add(translation).multiplyScalar(scale);
        mesh.setMatrixAt(index, matrix.makeScale(radius, radius, radius).setPosition(point));
        mesh.setColorAt(index++, color.set(atom.color));
      }
    }
    group.add(mesh);
  }
  const vertices: number[] = [];
  const segments = [...data.renderBonds, ...data.unitCell?.edges ?? []];
  for (const [x, y, z] of offsets) {
    for (const { start, end } of segments) {
      vertices.push(x + start[0], y + start[1], z + start[2], x + end[0], y + end[1], z + end[2]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const lines = new THREE.LineSegments(geometry,
    new THREE.LineBasicMaterial({ color: '#91a6ba', transparent: true, opacity: 0.5, depthWrite: false }));
  lines.scale.setScalar(scale);
  group.add(lines);
}

function addGuides(group: THREE.Group, structure: Structure, settings: DisplaySettings, scale: number): void {
  const cell = structure.unitCell;
  if (!cell) { return; }
  const { plane, arrow } = crystalGuides(cell, settings);
  if (plane && settings.plane) {
    const points = plane.map(point => new THREE.Vector3(...point).multiplyScalar(scale));
    const face = new THREE.BufferGeometry().setFromPoints(points);
    face.setIndex(points.slice(2).flatMap((_, i) => [0, i + 1, i + 2]));
    group.add(new THREE.Mesh(face, new THREE.MeshBasicMaterial({
      color: settings.plane.color, side: THREE.DoubleSide, transparent: true, depthWrite: false, opacity: 0.35,
    })));
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: settings.plane.color })));
  }
  if (arrow && settings.direction) {
    const [start, end] = arrow.map(point => new THREE.Vector3(...point).multiplyScalar(scale));
    const vector = end.sub(start);
    const length = vector.length();
    const direction = vector.normalize();
    // Independent geometries keep disposal local to this guide.
    const shaft = new THREE.Line(new THREE.BufferGeometry().setFromPoints([start, direction.clone().multiplyScalar(length * 0.9)]),
      new THREE.LineBasicMaterial({ color: settings.direction.color }));
    const tip = new THREE.Mesh(new THREE.ConeGeometry(length * 0.04, length * 0.16, 16),
      new THREE.MeshBasicMaterial({ color: settings.direction.color }));
    tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    tip.position.copy(direction).multiplyScalar(length * 0.92);
    group.add(shaft, tip);
  }
}

/** Attach optional display geometry to the engine so exported images include it. */
export function applyDisplay(
  renderer: RendererApi, structure: Structure, settings: DisplaySettings, _selection: string[],
): () => void {
  configureSpheres(renderer, structure, settings);
  const group = new THREE.Group();
  const scale = renderer.getScale();
  try {
    const data = images.get(renderer);
    if (data && structure.unitCell) { addImages(group, renderer, data, settings, periodicOffsets(structure.unitCell, settings.range)); }
    if (settings.plane || settings.direction) { addGuides(group, structure, settings, scale); }
    const poly = settings.polyhedra;
    if (poly) {
      const shells = coordinationShells(structure, poly);
      for (const shell of shells) {
        const geometry = new ConvexGeometry(shell.map(position => new THREE.Vector3(...position).multiplyScalar(scale)));
        group.add(new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
          color: poly.color, opacity: poly.opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        })));
        group.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),
          new THREE.LineBasicMaterial({ color: poly.color })));
      }
    }
  } catch (error) {
    report(settings, error instanceof Error ? error.message : String(error));
  }
  renderer.markDirty();
  const detach = group.children.length ? renderer.attachReference?.(group) : undefined;
  return () => {
    detach?.();
    group.traverse(object => {
      if (object instanceof THREE.InstancedMesh) { object.dispose(); }
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        object.geometry.dispose();
        object.material.dispose();
      }
    });
  };
}
