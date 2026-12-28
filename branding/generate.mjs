// Run node branding/generate.mjs with Inkscape installed to refresh client assets.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const mark = readFileSync('branding/ACoord.svg', 'utf8');
const icon = readFileSync('branding/ACoord-icon.svg', 'utf8');
// B5 layers the white crystal over a wider blue outline.
const white = mark.replace(/<g fill="#437FF2">[\s\S]*?<\/g>/, '');
const desktop = 'apps/acoord-desktop';
const icons = desktop + '/src-tauri/icons';
const media = 'apps/vscode-acoord/media';
const distribute = (data, ...paths) => paths.forEach(path => writeFileSync(path, data));
distribute(mark, desktop + '/public/acoord.svg', 'docs/public/logo-light.svg');
distribute(white, 'branding/ACoord-white.svg', desktop + '/public/acoord-white.svg', 'docs/public/logo-dark.svg');
distribute(icon, desktop + '/public/acoord-icon.svg', media + '/acoord-icon.svg', 'docs/public/logo.svg',
  'packages/acoord-python/src/acoord/logo.svg');
const toolbar = media + '/webview/index.html';
const inline = mark.slice(mark.indexOf('  <g'), mark.indexOf('</svg>')).replace(/\s+/g, ' ').trim();
const svg = '<svg viewBox="0 0 1024 1024" aria-hidden="true">' + inline + '</svg>';
writeFileSync(toolbar, readFileSync(toolbar, 'utf8').replace(/(<strong class="wordmark">)<svg.*?<\/svg>/, '$1' + svg));

const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const render = (size, source) => execFileSync('inkscape',
  [source, '--export-type=png', '--export-filename=-', '--export-width=' + size],
  { timeout: 15000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 4 * 1024 * 1024 });
const png = new Map(sizes.map(size => [size, render(size, 'branding/ACoord-icon.svg')]));
distribute(png.get(1024), 'branding/ACoord-icon.png');
const ice = new Map(sizes.map(size => [size, render(size, 'branding/ACoord-ice.svg')]));
distribute(ice.get(1024), 'branding/ACoord-ice.png');
distribute(png.get(256), icons + '/icon.png', media + '/acoord-icon.png', 'docs/public/logo.png');

distribute(ico(png), icons + '/icon.ico', 'docs/public/favicon.ico');
distribute(ico(ice), 'branding/ACoord-ice.ico');
distribute(icns(png), icons + '/icon.icns');
distribute(icns(ice), 'branding/ACoord-ice.icns');

// ICO embeds PNGs with little-endian directory offsets. Zero denotes 256 px.
function ico(png) {
  const windows = sizes.filter(size => size <= 256);
  const directory = Buffer.alloc(6 + 16 * windows.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(windows.length, 4);
  let offset = directory.length;
  const entries = windows.map((size, index) => {
    const image = png.get(size);
    const at = 6 + index * 16;
    directory[at] = directory[at + 1] = size % 256;
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(image.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += image.length;
    return image;
  });
  return Buffer.concat([directory, ...entries]);
}

// ICNS uses big-endian chunk lengths including each eight-byte header.
function chunk(name, payload) {
  const header = Buffer.alloc(8);
  header.write(name);
  header.writeUInt32BE(payload.length + 8, 4);
  return Buffer.concat([header, payload]);
}
function icns(png) {
  const mac = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
    ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
  const images = Object.entries(mac).map(([name, size]) => chunk(name, png.get(size)));
  return chunk('icns', Buffer.concat(images));
}
