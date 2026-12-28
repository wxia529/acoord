const fs = require('node:fs');
const path = require('node:path');

/** Load the built webview in a local Chromium fixture with a mocked VS Code transport. */
module.exports = async function loadWebview(page) {
  await page.route('http://127.0.0.1:4563/**', (route) => {
    const file = route.request().url().split('/').pop();
    if (file === 'webview.js')
      return route.fulfill({
        path: path.resolve('out/webview/webview.js'),
        contentType: 'text/javascript',
      });
    if (file === 'styles.css')
      return route.fulfill({ path: path.resolve('media/webview/styles.css'), contentType: 'text/css' });
    return route.fulfill({
      contentType: 'text/html',
      body: fs
        .readFileSync('media/webview/index.html', 'utf8')
        .replace('{{csp}}', '')
        .replace('{{webviewUri}}', '/webview.js')
        .replace('{{stylesUri}}', '/styles.css'),
    });
  });
  await page.addInitScript(() => {
    window.acquireVsCodeApi = () => ({
      getState: () => ({}),
      setState: () => {},
      postMessage: (msg) => window.receive(msg),
    });
  });
  await page.goto('http://127.0.0.1:4563/');
};
