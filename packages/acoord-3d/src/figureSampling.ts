// Separable Lanczos-3. Match Pillow's half-pixel centers, cropped edge kernels
// and 8-bit intermediate precision. Read WebGL rows from bottom to top.
function sinc(t: number): number {
  return t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
}

/** Resolve a square supersampled drawing buffer to an opaque PNG canvas. */
export function resolvePixels(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  size: number,
): HTMLCanvasElement {
  const width = gl.drawingBufferWidth;
  const ss = width / size;
  if (!Number.isInteger(ss) || ss < 1 || width !== gl.drawingBufferHeight)
    throw new Error('Invalid figure dimensions.');
  const output = document.createElement('canvas');
  output.width = output.height = size;
  const ctx = output.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  const pixels = new Uint8Array(width * width * 4);
  gl.readPixels(0, 0, width, width, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('Could not read GPU image.');
  const horizontal = new Uint8ClampedArray(size * width * 4);
  const image = ctx.createImageData(size, size);
  const filters = Array.from({ length: size }, (_, i) => {
    const center = (i + 0.5) * ss - 0.5;
    const low = Math.max(0, Math.ceil(center - 3 * ss));
    const high = Math.min(width - 1, Math.floor(center + 3 * ss));
    const weights = Array.from({ length: high - low + 1 }, (_, j) => {
      const t = (low + j - center) / ss;
      return sinc(t) * sinc(t / 3);
    });
    const sum = weights.reduce((a, b) => a + b, 0);
    return { low, weights: weights.map((w) => Math.round((w / sum) * 4194304) / 4194304) };
  });
  function line(
    from: Uint8Array | Uint8ClampedArray,
    to: Uint8ClampedArray,
    offset: number,
    step: number,
    dest: number,
    stride: number,
  ): void {
    for (let i = 0; i < size; i++, dest += stride) {
      const { low, weights } = filters[i];
      let r = 0,
        g = 0,
        b = 0;
      for (let k = 0, p = offset + low * step; k < weights.length; k++, p += step) {
        r += weights[k] * from[p];
        g += weights[k] * from[p + 1];
        b += weights[k] * from[p + 2];
      }
      to[dest] = Math.round(r);
      to[dest + 1] = Math.round(g);
      to[dest + 2] = Math.round(b);
      to[dest + 3] = 255;
    }
  }
  for (let y = 0; y < width; y++) line(pixels, horizontal, (width - 1 - y) * width * 4, 4, y * size * 4, 4);
  for (let x = 0; x < size; x++) line(horizontal, image.data, x * 4, size * 4, x * 4, size * 4);
  ctx.putImageData(image, 0, 0);
  return output;
}
