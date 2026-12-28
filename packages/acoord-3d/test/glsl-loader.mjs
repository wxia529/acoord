import { readFile } from 'node:fs/promises';

/** Mirror the esbuild text loader when testing the unbundled renderer. */
export async function load(url, context, nextLoad) {
  if (!url.endsWith('.glsl')) return nextLoad(url, context);
  const shader = await readFile(new URL(url), 'utf8');
  return { format: 'module', source: 'export default ' + JSON.stringify(shader), shortCircuit: true };
}
