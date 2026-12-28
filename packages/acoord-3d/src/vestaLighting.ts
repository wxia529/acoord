import type * as THREE from 'three';
import type { FigureData } from './figure.js';

/** Use the same crystal-relative light and fog in the interactive layer and export. */
export function vestaLighting(
  { material, cell }: FigureData,
  primitive: 'sphere' | 'bond' | 'line',
): Record<string, THREE.IUniform> {
  const inverseSpan = 1 / Math.max(1e-6, ...cell.map(v => Math.hypot(...v)));
  return {
    inverseSpan: { value: material.curvature ? inverseSpan : 1 },
    curvature: { value: (material.curvature ?? 0) * inverseSpan },
    ambient: { value: material.ambient },
    diffuse: { value: material.diffuse },
    fog_start: { value: material.fog_start },
    fog_rate: { value: material.fog_rate },
    gloss: { value: primitive === 'line' ? -1 : primitive === 'sphere' ? material.gloss : material.bond_gloss ?? 0 },
    shininess: { value: primitive === 'bond' ? material.bond_shininess ?? material.shininess : material.shininess },
  };
}
