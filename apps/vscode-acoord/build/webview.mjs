import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

const ctx = await esbuild.context({
  entryPoints: ['media/webview/src/app.ts'],
  bundle: true,
  outfile: 'out/webview/webview.js',
  platform: 'browser',
  target: 'es2020',
  sourcemap: true,
  logLevel: 'info',
});

// Bundle the shared TypeScript workspace for a standalone, dependency-free VSIX.
const host = await esbuild.context({
  entryPoints: ['src/extension.ts'],
  outfile: 'out/extension.js',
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
