import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

const ctx = await esbuild.context({
  entryPoints: {webview: 'media/webview/src/app.ts', volume: 'media/webview/src/volume.ts'},
  bundle: true,
  outdir: 'out/webview',
  platform: 'browser',
  loader: { '.glsl': 'text' },
  target: 'es2020',
  sourcemap: true,
  logLevel: 'info',
});

// Bundle the shared TypeScript workspace for a standalone, dependency-free VSIX.
const host = await esbuild.context({
  entryPoints: {extension:'src/extension.ts', volumeWorker:'src/services/volumeWorker.ts'},
  outdir: 'out',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['vscode'],
  sourcemap: true,
  logLevel: 'info',
});

if (watch) {
  await Promise.all([host.watch(), ctx.watch()]);
  console.log('watching...');
} else {
  await Promise.all([host.rebuild(), ctx.rebuild()]);
  await host.dispose();
  await ctx.dispose();
}
