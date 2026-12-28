import spec from '../../acoord-python/src/acoord/vesta.json';
import type { WireFigureOptions } from './shared/protocol.js';

/** Reject unknown versions and unsafe values before resolving or saving a configuration. */
export function validateFigure(options: WireFigureOptions): void {
  if (
    options?.format !== 'acoord.style/1' ||
    options.preset !== 'vesta' ||
    !Array.isArray(options.rotate) ||
    options.rotate.length !== 3 ||
    !options.rotate.every((v) => Number.isFinite(v) && Math.abs(v) <= 360) ||
    !['cell', 'closed', 'complete'].includes(options.boundary) ||
    !['ball-stick', 'spacefill'].includes(options.style) ||
    !['top', 'side', 'end'].includes(options.view) ||
    typeof options.cell !== 'boolean' ||
    Object.keys(options).some(
      (k) => !['format', 'preset', 'boundary', 'style', 'view', 'cell', 'rotate', 'elements'].includes(k),
    )
  ) {
    throw new Error('Invalid VESTA settings.');
  }
  if (options.elements === undefined) return;
  if (!options.elements || typeof options.elements !== 'object' || Array.isArray(options.elements)) {
    throw new Error('Invalid element settings.');
  }
  for (const [e, value] of Object.entries(options.elements)) {
    if (
      !Object.hasOwn(spec.covalent, e) ||
      !value ||
      typeof value !== 'object' ||
      !Object.keys(value).length ||
      Object.keys(value).some((k) => k !== 'color' && k !== 'scale') ||
      (value.color !== undefined &&
        (typeof value.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.color))) ||
      (value.scale !== undefined && !(Number.isFinite(value.scale) && value.scale > 0 && value.scale <= 100))
    ) {
      throw new Error('Invalid VESTA override for ' + e);
    }
  }
}
