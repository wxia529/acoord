import * as THREE from 'three';
import type { RendererApi } from './types.js';
import { orient } from './cameraMotion.js';

/** A camera-aligned SVG cube with selectable faces, edges and corners. */
export function createViewCube(renderer: RendererApi, zh: boolean, before: () => void, signal: AbortSignal) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-48 -48 96 96');
  svg.setAttribute('aria-label', zh ? '导航立方体' : 'Navigation cube');
  svg.setAttribute('role', 'group');
  svg.style.cssText = 'width:86px;height:86px;display:block;pointer-events:none;filter:drop-shadow(0 1px 2px #0008)';
  const faces = ['a', 'b', 'c'];
  const colors = ['#e78080', '#65dfb6', '#7bb5ff'];
  const draw = (): void => {
    const camera = renderer.getCamera();
    const inverse = camera.quaternion.clone().invert();
    const fragment = document.createDocumentFragment();
    const point = (p: THREE.Vector3): string => {
      const q = p.clone().applyQuaternion(inverse);
      return (q.x * 23).toFixed(3) + ',' + (-q.y * 23).toFixed(3);
    };
    const dots: THREE.Vector3[] = [];
    for (let i = 0; i < 3; i++) {
      const sign = Math.sign(camera.position.clone().set(0, 0, 1).applyQuaternion(camera.quaternion).getComponent(i));
      if (!sign) continue;
      const normal = new THREE.Vector3().setComponent(i, sign);
      if (normal.clone().applyQuaternion(inverse).z < 1e-5) continue;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) =>
        normal.clone().setComponent((i + 1) % 3, u).setComponent((i + 2) % 3, v));
      const face = document.createElementNS(ns, 'polygon');
      const axis = (sign < 0 ? '-' : '') + faces[i];
      face.setAttribute('points', corners.map(point).join(' '));
      face.setAttribute('data-axis', axis);
      face.setAttribute('fill', '#233447');
      face.setAttribute('stroke', colors[i]);
      face.setAttribute('stroke-width', '1.3');
      face.style.cssText = 'cursor:pointer;pointer-events:all';
      const title = document.createElementNS(ns, 'title');
      title.textContent = (zh ? '沿轴观察 ' : 'View along ') + axis;
      face.append(title);
      face.onclick = () => { before(); renderer.snapCameraToAxis(axis); };
      fragment.append(face);
      const [x,y] = point(normal).split(',');
      const text = document.createElementNS(ns, 'text');
      text.setAttribute('x', x);
      text.setAttribute('y', y);
      text.setAttribute('fill', colors[i]);
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      text.style.cssText = 'font:bold 12px system-ui;pointer-events:none';
      text.textContent = axis;
      fragment.append(text);
      corners.forEach((corner, k) => {
        dots.push(corner, corner.clone().lerp(corners[(k + 1) % 4], 0.5));
      });
    }
    for (const direction of dots) {
      if (direction.clone().applyQuaternion(inverse).z < -1e-6) continue;
      const [x,y] = point(direction).split(',');
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', x);
      dot.setAttribute('cy', y);
      dot.setAttribute('r', '3.4');
      dot.setAttribute('fill', '#a7bdda');
      dot.style.cssText = 'cursor:pointer;pointer-events:all';
      dot.onclick = () => { before(); orient(renderer, direction); };
      fragment.append(dot);
    }
    svg.replaceChildren(fragment);
  };
  let drag: { x: number; y: number; moved: boolean } | undefined;
  svg.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.stopPropagation();
    drag = { x: event.clientX, y: event.clientY, moved: false };
  }, { signal });
  window.addEventListener('pointermove', event => {
    if (!drag || !(event.buttons & 1)) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(x, y) < 3) return;
      before();
    }
    drag = { x: event.clientX, y: event.clientY, moved: true };
    renderer.rotateCameraBy('rotateLeft', x * 0.55);
    renderer.rotateCameraBy('tiltUp', y * 0.55);
  }, { signal });
  svg.addEventListener('click', event => {
    if (drag?.moved) event.stopImmediatePropagation();
  }, { signal, capture: true });
  window.addEventListener('pointerup', () => { drag = undefined; }, { signal });
  window.addEventListener('pointercancel', () => { drag = undefined; }, { signal });
  return { svg, draw };
}
