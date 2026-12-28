import type { Structure } from 'acoord-core';
import { vestaFigure } from 'acoord-core/vesta.js';
import type { FigureRequest, FigureReply } from '../shared/protocol.js';

/** Keep periodic expansion and style resolution in the extension host. */
export function resolveFigure(structure: Structure, message: FigureRequest): FigureReply {
  const request = message.request;
  try {
    return { command: 'figureReady', request, data: vestaFigure(structure, message.options) };
  } catch (e) {
    return { command: 'figureReady', request, error: e instanceof Error ? e.message : String(e) };
  }
}
