import { structureStore, selectionStore, interactionStore, trajectoryStore } from '../state';
import { getMeasurementText } from '../utils/measurements';

const selectionHint = 'Left selects · Shift/Ctrl adds · Alt+left pans · Shift+right rotates · Shift+Alt+right moves atoms';
let statusSelectionLock = false;
let lastStatusSelectedId: string | null = null;

export function isStatusSelectionLocked(): boolean {
  return statusSelectionLock;
}

export function setError(message: string): void {
  const banner = document.getElementById('error-banner') as HTMLElement | null;
  if (!banner) { return; }
  banner.textContent = message || '';
  banner.style.display = message ? 'block' : 'none';
}

export function setStatus(message: string): void {
  const hintEl = document.getElementById('status-hint') as HTMLElement | null;
  if (hintEl) {
    hintEl.textContent = message || selectionHint;
  }
}

export function updateStatusBar(force?: boolean): void {
  const modeEl = document.getElementById('status-mode') as HTMLElement | null;
  const selectionEl = document.getElementById('status-selection') as HTMLElement | null;
  const hintEl = document.getElementById('status-hint') as HTMLElement | null;
  const frameEl = document.getElementById('status-frame') as HTMLElement | null;
  
  if (!modeEl || !selectionEl) return;

  const selected = structureStore.currentSelectedAtom;
  const selectedId = selected ? selected.id : null;
  if (!force && statusSelectionLock && selectedId === lastStatusSelectedId) {
    return;
  }
  
  updateModeDisplay(modeEl, hintEl);
  updateSelectionDisplay(selectionEl);
  const remove = document.getElementById('toolbar-delete');
  if (remove) { remove.hidden = !selectionStore.selectedAtomIds.length && !selectionStore.selectedBondKeys.length; }
  updateMeasurementDisplay();
  updateFrameDisplay(frameEl);
  
  lastStatusSelectedId = selectedId;
}

function updateModeDisplay(modeEl: HTMLElement, hintEl: HTMLElement | null): void {
  const tool = interactionStore.currentTool;
  const toolNames: Record<string, string> = {
    select: 'Select mode',
    move: 'Move mode',
    box: 'Box Select',
    add: 'Add Atom',
    delete: 'Delete mode',
  };
  modeEl.textContent = toolNames[tool] || 'Select mode';
  
  if (hintEl) {
    if (interactionStore.addingAtomElement) {
      hintEl.textContent = `Adding ${interactionStore.addingAtomElement} atoms - Click to place, Esc to cancel`;
    } else {
      const hints: Record<string, string> = {
        select: selectionHint,
        move: 'Click and drag atom to move',
        box: 'Drag to create selection box',
        add: 'Type element symbol, then click to place',
        delete: 'Click atom or bond to delete',
      };
      hintEl.textContent = hints[tool] || selectionHint;
    }
  }
}

function updateSelectionDisplay(selectionEl: HTMLElement): void {
  const atomCount = selectionStore.selectedAtomIds.length;
  const bondCount = selectionStore.selectedBondKeys.length;
  const cartesianEl = document.getElementById('status-cartesian') as HTMLElement | null;
  const fractionalEl = document.getElementById('status-fractional') as HTMLElement | null;

  updateCoordinateDisplay(cartesianEl, fractionalEl, atomCount);
  
  if (atomCount === 0 && bondCount === 0) {
    selectionEl.textContent = 'Selected: 0';
    return;
  }
  
  const parts: string[] = [];
  if (atomCount > 0) {
    const selected = structureStore.currentSelectedAtom;
    if (atomCount === 1 && selected) {
      parts.push(`Selected: ${selected.element}`);
    } else {
      parts.push(`Selected: ${atomCount} atoms`);
    }
  }
  if (bondCount > 0) {
    parts.push(`${bondCount} bonds`);
  }
  selectionEl.textContent = parts.join(' | ');
}

function updateCoordinateDisplay(
  cartesianEl: HTMLElement | null,
  fractionalEl: HTMLElement | null,
  atomCount: number
): void {
  const selected = structureStore.currentSelectedAtom;
  const showCoordinates = atomCount === 1 && selected !== null;

  if (cartesianEl) {
    cartesianEl.hidden = !showCoordinates;
    cartesianEl.textContent = showCoordinates
      ? `Cartesian: (${selected.position.map((value) => value.toFixed(6)).join(', ')})`
      : '';
  }

  if (fractionalEl) {
    fractionalEl.hidden = !showCoordinates;
    fractionalEl.textContent = showCoordinates
      ? `Fractional: ${selected.fractionalPosition
        ? `(${selected.fractionalPosition.map((value) => value.toFixed(8)).join(', ')})`
        : '--'}`
      : '';
  }
}

function updateFrameDisplay(frameEl: HTMLElement | null): void {
  if (!frameEl) return;
  const current = trajectoryStore.trajectoryFrameIndex + 1;
  const total = trajectoryStore.trajectoryFrameCount;
  frameEl.textContent = `Frame ${current}/${total}`;
}

export function updateMeasurementDisplay(): void {
  const el = document.getElementById('status-measurement');
  if (el) {
    el.textContent = getMeasurementText();
  }
}

export function syncStatusSelectionLock(): void {
  const selection = document.getSelection();
  const statusBar = document.getElementById('status-bar') as HTMLElement | null;
  if (!selection || !statusBar) {
    statusSelectionLock = false;
    return;
  }
  const anchor = selection.anchorNode;
  const focus = selection.focusNode;
  statusSelectionLock =
    (!!anchor && statusBar.contains(anchor)) ||
    (!!focus && statusBar.contains(focus));
}

export function updateToolButtons(): void {
  const buttons = document.querySelectorAll('.tool-btn');
  buttons.forEach(btn => {
    const tool = btn.getAttribute('data-tool');
    btn.setAttribute('aria-pressed', String(tool === interactionStore.currentTool));
    if (tool === interactionStore.currentTool) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
}
