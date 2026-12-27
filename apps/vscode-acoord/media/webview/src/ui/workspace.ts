import { togglePanel } from './common.js';

/** Coordinate the inspector, its resize handle and the narrow-window drawer. */
export function setupWorkspace(): void {
  const sidebar = document.getElementById('sidebar');
  const splitter = document.getElementById('splitter');
  const toggle = document.getElementById('toggle-inspector');
  const content = document.getElementById('inspector-content');
  if (!sidebar || !splitter || !toggle || !content) { return; }

  const narrow = matchMedia('(max-width: 760px)');
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const tabs = Array.from(sidebar.querySelectorAll<HTMLButtonElement>('[data-group]'));
  const sections = Array.from(content.querySelectorAll<HTMLElement>('[data-section]'));
  const remember = (key: string, value: string): void => {
    try { localStorage.setItem('acoord-' + key, value); } catch { /* Storage disabled. */ }
  };
  const read = (key: string): string | null => {
    try { return localStorage.getItem('acoord-' + key); } catch { return null; }
  };
  const open = (visible: boolean): void => {
    sidebar.hidden = !visible;
    splitter.hidden = !visible || narrow.matches;
    toggle.setAttribute('aria-expanded', String(visible));
    if (!narrow.matches) { remember('inspector', visible ? 'open' : 'closed'); }
  };
  const resize = (width: number): void => {
    const max = Math.max(268, Math.min(480, Math.floor(innerWidth * 0.46)));
    const size = Math.min(max, Math.max(268, Math.round(width)));
    sidebar.style.setProperty('--inspector-width', size + 'px');
    splitter.setAttribute('aria-valuemin', '268');
    splitter.setAttribute('aria-valuemax', String(max));
    splitter.setAttribute('aria-valuenow', String(size));
  };
  let width = Number(read('inspector-width')) || 302;
  const layout = (): void => {
    open(!narrow.matches && read('inspector') !== 'closed');
    resize(width);
  };
  const activate = (group: string): void => {
    for (const button of tabs) {
      button.setAttribute('aria-pressed', String(button.dataset.group === group));
    }
    for (const section of sections) { section.hidden = section.dataset.section !== group; }
    content.scrollTop = 0;
    remember('inspector-section', group);
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => activate(tab.dataset.group ?? 'edit'), options);
  }
  for (const button of Array.from(document.querySelectorAll<HTMLElement>('[data-jump]'))) {
    button.addEventListener('click', () => {
      const id = button.dataset.jump;
      const panel = sections.find(section => section.dataset.panel === id);
      if (!panel || !id) { return; }
      open(true);
      activate(panel.dataset.section ?? 'edit');
      if (panel.querySelector('.collapsed')) { togglePanel(id); }
      panel.scrollIntoView({ block: 'start' });
      panel.querySelector('button')?.focus({ preventScroll: true });
    }, options);
  }
  toggle.addEventListener('click', () => open(sidebar.hidden), options);
  document.getElementById('hide-inspector')?.addEventListener('click', () => {
    open(false);
    toggle.focus();
  }, options);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && narrow.matches && !sidebar.hidden && !document.querySelector('dialog[open]')) {
      open(false);
      toggle.focus();
    }
  }, options);
  splitter.addEventListener('pointerdown', event => {
    if (event.button === 0) { splitter.setPointerCapture(event.pointerId); }
  }, options);
  splitter.addEventListener('pointermove', event => {
    if (splitter.hasPointerCapture(event.pointerId)) { resize(innerWidth - event.clientX); }
  }, options);
  const saveWidth = (): void => {
    width = sidebar.offsetWidth;
    remember('inspector-width', String(width));
  };
  splitter.addEventListener('lostpointercapture', saveWidth, options);
  splitter.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) { return; }
    event.preventDefault();
    resize(sidebar.offsetWidth + (event.key === 'ArrowLeft' ? 16 : -16));
    saveWidth();
  }, options);
  narrow.addEventListener('change', layout, options);
  window.addEventListener('resize', () => resize(width), options);
  window.addEventListener('beforeunload', () => controller.abort(), { once: true });
  activate(tabs.find(tab => tab.dataset.group === read('inspector-section'))?.dataset.group ?? 'edit');
  layout();
}
