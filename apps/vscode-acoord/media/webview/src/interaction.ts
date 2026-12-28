import { selectionStore, interactionStore, structureStore, type ToolType } from './state';
import { renderer } from './renderer';
import { bindMouse, type MouseEdit, type FigureOptions } from 'acoord-3d';
import { Vector3, Plane, Matrix4, Quaternion } from 'three';
import { parseElement } from './utils/element';
import * as interactionLighting from './interactionLighting';
import { init as initDisplay } from './interactionDisplay';
import { init as initConfig } from './interactionConfig';
import { setupContextMenu, showContextMenuAt, type ContextMenuHandlers } from './components/contextMenu';
import { updateToolButtons, updateStatusBar } from './ui/statusBar';
import { normalizeAtomBrushMaxDistance, resolveAtomBrushDistance } from './utils/atomBrush';

const SINGLE_LETTER_ELEMENTS = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'P', 'S', 'K', 'V', 'Y', 'I', 'W', 'U']);

const TWO_LETTER_ELEMENTS = new Set([
  'He', 'Li', 'Be', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'Cl', 'Ar', 'Ca', 'Sc', 'Ti', 'Cr', 'Mn', 'Fe',
  'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr', 'Rb', 'Sr', 'Zr', 'Nb', 'Mo', 'Tc',
  'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'Xe', 'Cs', 'Ba', 'La', 'Ce', 'Pr', 'Nd',
  'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu', 'Hf', 'Ta', 'Re', 'Os', 'Ir',
  'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po', 'At', 'Rn', 'Fr', 'Ra', 'Ac', 'Th', 'Pa', 'Np', 'Pu',
  'Am', 'Cm', 'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr', 'Rf', 'Db', 'Sg', 'Bh', 'Hs', 'Mt', 'Ds',
  'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og',
]);

const ALL_ELEMENTS = new Set([...SINGLE_LETTER_ELEMENTS, ...TWO_LETTER_ELEMENTS]);

const RIGHT_DRAG_THRESHOLD = 1;
const ROTATION_SENSITIVITY = 0.015;

function isValidElement(symbol: string): boolean {
  return ALL_ELEMENTS.has(symbol);
}

function isSingleLetterElement(letter: string): boolean {
  return SINGLE_LETTER_ELEMENTS.has(letter.toUpperCase());
}

export interface InteractionHandlers {
  onViewportStyle(options: FigureOptions | null): void;
  onMouseEdit(edit: MouseEdit, finish: boolean): void;
  onMouseCancel(): void;
  onMouseBond(first: string, second: string, remove: boolean): void;
  onSelectAtom: (atomId: string, add: boolean, preserve: boolean) => void;
  onSelectBond: (bondKey: string | null, add: boolean) => void;
  onClearSelection?: () => void;
  onBoxSelect?: (atomIds: string[], mode: string) => void;
  onBoxSelectBonds?: (bondKeys: string[], mode: string) => void;
  onSetStatus: (message: string) => void;
  onBeginDrag?: (atomId: string) => void;
  onDragAtom: (atomId: string, intersection: Vector3) => void;
  onDragGroup?: (delta: Vector3) => void;
  onEndDrag?: (cancelled?: boolean) => void;
  onDelete?: () => void;
  onSelectAll?: () => void;
  onInvertSelection?: () => void;
  onAddAtom?: (element: string, x: number, y: number, z: number) => void;
  onCopy?: (atomIds: string[]) => void;
  onPaste?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSave?: () => void;
  onSaveAs?: () => void;
  onExportImage?: () => void;
  onSetAtomColor?: (atomIds: string[], color: string) => void;
  onSetAtomRadius?: (atomIds: string[], radius: number) => void;
  onSetAtomFixed?: (atomIds: string[], fixed: boolean) => void;
  onChangeElement?: (atomIds: string[], element: string) => void;
  onSelectByElement?: (element: string) => void;
  onCreateBond?: (atomIds: string[]) => void;
  onSetBondLength?: (bondKeys: string[], length: number) => void;
  onSetBondRadius?: (bondKeys: string[], thickness: number) => void;
  onDeleteAtoms?: (atomIds: string[]) => void;
  onDeleteBonds?: (bondKeys: string[]) => void;
  onCalculateBonds?: () => void;
  onClearBonds?: () => void;
  onSetAtomsPositions?: (positions: Array<{ id: string; x: number; y: number; z: number }>) => void;
}

let controller: AbortController | null = null;
let elementInputTimeout: ReturnType<typeof setTimeout> | null = null;

function getSelectedCentroid(): Vector3 | null {
  const ids = selectionStore.selectedAtomIds;
  if (!ids || ids.length === 0) { return null; }
  
  let cx = 0, cy = 0, cz = 0, count = 0;
  for (const id of ids) {
    const mesh = renderer.getAtomTargets().get(id);
    if (mesh) {
      cx += mesh.position.x;
      cy += mesh.position.y;
      cz += mesh.position.z;
      count++;
    }
  }
  if (count === 0) { return null; }
  return new Vector3(cx / count, cy / count, cz / count);
}

function captureRightDragRotationBase(): { id: string; pos: [number, number, number] }[] {
  const ids = selectionStore.selectedAtomIds;
  const base: { id: string; pos: [number, number, number] }[] = [];
  for (const id of ids) {
    const mesh = renderer.getAtomTargets().get(id);
    if (mesh) {
      base.push({
        id,
        pos: [mesh.position.x, mesh.position.y, mesh.position.z],
      });
    }
  }
  return base;
}

function rotatePointAroundAxis(
  point: [number, number, number],
  pivot: [number, number, number],
  axis: [number, number, number],
  angle: number
): [number, number, number] {
  const [px, py, pz] = [point[0] - pivot[0], point[1] - pivot[1], point[2] - pivot[2]];
  const [ax, ay, az] = axis;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dot = px * ax + py * ay + pz * az;
  return [
    px * cos + (ay * pz - az * py) * sin + ax * dot * (1 - cos) + pivot[0],
    py * cos + (az * px - ax * pz) * sin + ay * dot * (1 - cos) + pivot[1],
    pz * cos + (ax * py - ay * px) * sin + az * dot * (1 - cos) + pivot[2],
  ];
}

function setTool(tool: ToolType, canvas: HTMLCanvasElement, handlers: InteractionHandlers): void {
  interactionStore.currentTool = tool;
  canvas.dispatchEvent(new Event('acoord-refresh'));
  updateToolButtons();
  updateStatusBar(true);
  
  if (tool === 'add') {
    if (!interactionStore.addingAtomElement) {
      interactionStore.addingAtomElement = 'C';
      canvas.style.cursor = 'crosshair';
      handlers.onSetStatus('Adding C atoms - Click to place, Esc to cancel');
    }
  } else if (interactionStore.addingAtomElement) {
    interactionStore.addingAtomElement = null;
    canvas.style.cursor = 'default';
  }
  
  if (tool === 'delete') {
    canvas.style.cursor = 'not-allowed';
  } else if (tool === 'add') {
    canvas.style.cursor = 'crosshair';
  } else {
    canvas.style.cursor = 'default';
  }
  const add = document.getElementById('add-options');
  const box = document.getElementById('box-options');
  const label = document.getElementById('brush-element');
  if (add) { add.hidden = tool !== 'add'; }
  if (box) { box.hidden = tool === 'add'; }
  if (label) { label.textContent = interactionStore.addingAtomElement ?? 'C'; }
}

function setupLeftToolbar(canvas: HTMLCanvasElement, handlers: InteractionHandlers): void {
  const toolbar = document.getElementById('left-toolbar');
  if (!toolbar) { return; }
  
  toolbar.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tool]') : null;
    const tool = target?.dataset.tool;
    if (tool === 'select' || tool === 'add' || tool === 'delete') {
      setTool(tool === interactionStore.currentTool ? 'select' : tool, canvas, handlers);
      canvas.focus({ preventScroll: true });
    }
  });
}

export function init(canvas: HTMLCanvasElement, handlers: InteractionHandlers): void {
  const dragLerp = 0.18;
  const dragThreshold = 4;
  const selectionBox = document.getElementById('selection-box') as HTMLElement | null;
  let pendingDrag: { atomId: string; hitPoint: Vector3; startX: number; startY: number } | null = null;
  let boxSelect: { startX: number; startY: number } | null = null;
  let isPointerDownOnEmpty = false;
  let brushStroke: {
    element: string;
    sourceWorld: Vector3;
    endpointWorld: Vector3;
    plane: Plane;
    activated: boolean;
  } | null = null;
  const ELEMENT_INPUT_TIMEOUT_MS = 500;

  const _intersection = new Vector3();
  const _normal       = new Vector3();
  const _delta        = new Vector3();
  const _normalDelta  = new Vector3();
  const _newPos       = new Vector3();
  const _projected    = new Vector3();

  const brushPreviewLine = document.createElement('div');
  brushPreviewLine.className = 'atom-brush-preview-line';
  const brushPreviewDot = document.createElement('div');
  brushPreviewDot.className = 'atom-brush-preview-dot';
  canvas.parentElement?.append(brushPreviewLine, brushPreviewDot);

  const projectToCanvas = (position: Vector3): { x: number; y: number } | null => {
    const camera = renderer.getCamera();
    if (!camera) return null;
    const rect = canvas.getBoundingClientRect();
    const projected = position.clone().project(camera);
    return { x: (projected.x * 0.5 + 0.5) * rect.width, y: (-projected.y * 0.5 + 0.5) * rect.height };
  };

  const hideBrushPreview = (): void => {
    brushPreviewLine.style.display = 'none';
    brushPreviewDot.style.display = 'none';
  };

  const updateBrushPreview = (): void => {
    if (!brushStroke || !brushStroke.activated) {
      hideBrushPreview();
      return;
    }
    const start = projectToCanvas(brushStroke.sourceWorld);
    const end = projectToCanvas(brushStroke.endpointWorld);
    if (!start || !end) return;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    brushPreviewLine.style.display = 'block';
    brushPreviewLine.style.left = `${start.x}px`;
    brushPreviewLine.style.top = `${start.y}px`;
    brushPreviewLine.style.width = `${Math.hypot(dx, dy)}px`;
    brushPreviewLine.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    brushPreviewDot.style.display = 'block';
    brushPreviewDot.style.left = `${end.x}px`;
    brushPreviewDot.style.top = `${end.y}px`;
  };

  const updateBrushEndpoint = (event: PointerEvent): void => {
    if (!brushStroke) return;
    const raycaster = renderer.getRaycaster();
    const mouse = renderer.getMouse();
    const camera = renderer.getCamera();
    if (!raycaster || !mouse || !camera) return;
    const rect = canvas.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hit = raycaster.ray.intersectPlane(brushStroke.plane, new Vector3());
    if (!hit) return;
    const delta = hit.sub(brushStroke.sourceWorld);
    const scale = renderer.getScale();
    const worldMaxDistance = normalizeAtomBrushMaxDistance(
      (document.getElementById('toolbar-brush-spacing') as HTMLInputElement | null)?.value
    ) * (scale || 1);
    const resolvedDistance = resolveAtomBrushDistance(delta.length(), worldMaxDistance, 0.15 * (scale || 1));
    brushStroke.activated = resolvedDistance !== null;
    if (resolvedDistance !== null) {
      brushStroke.endpointWorld.copy(brushStroke.sourceWorld).add(delta.normalize().multiplyScalar(resolvedDistance));
    }
    updateBrushPreview();
  };
  
  controller = new AbortController();
  
  canvas.tabIndex = 0;
  (canvas.style as CSSStyleDeclaration).outline = 'none';

  const pickerState = interactionLighting.pickerState;
  const sharedSelection = (): boolean => interactionStore.currentTool === 'select' && !pickerState.activeLightPicker;
  
  setupLeftToolbar(canvas, handlers);
  
  // NOTE: We no longer use addOnCameraMove to set rightDragMoved = true here
  // because it fires too easily on right-click, breaking the context menu.
  // Instead, we use the movement threshold in pointermove.

  let lastRotationQuaternion: Quaternion | null = null;
  
  const handleRightDragRotation = (totalDx: number, totalDy: number): void => {
    const base = interactionStore.rightDragRotationBase;
    if (!base || base.length === 0) { return; }
    
    const pivot = interactionStore.rightDragRotationPivot;
    if (!pivot) { return; }
    
    const camera = renderer.getCamera();
    if (!camera) { return; }
    
    // Ignore small movements to avoid zero-vector issues
    const totalDragDist = Math.sqrt(totalDx * totalDx + totalDy * totalDy);
    if (totalDragDist < 1) { return; }
    
    const totalAngle = totalDragDist * ROTATION_SENSITIVITY;
    
    // Calculate rotation axis using total mouse movement direction
    const axisDir = new Vector3(totalDy, totalDx, 0).normalize();
    const cameraMatrix = new Matrix4().extractRotation(camera.matrixWorld);
    axisDir.applyMatrix4(cameraMatrix);
    axisDir.normalize();
    
    const axis: [number, number, number] = [axisDir.x, axisDir.y, axisDir.z];
    const pivotArr: [number, number, number] = [pivot[0], pivot[1], pivot[2]];
    
    for (const entry of base) {
      const newPos = rotatePointAroundAxis(entry.pos, pivotArr, axis, totalAngle);
      renderer.updateAtomPosition(entry.id, new Vector3(newPos[0], newPos[1], newPos[2]));
    }
  };

  const handleRightDragMove = (event: PointerEvent, canvas: HTMLCanvasElement): void => {
    const raycaster = renderer.getRaycaster();
    const mouse = renderer.getMouse();
    const camera = renderer.getCamera();
    if (!raycaster || !mouse || !camera) { return; }
    
    const rect = canvas.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    
    const hit = raycaster.ray.intersectPlane(renderer.getDragPlane(), _intersection);
    if (!hit) { return; }
    
    const ids = selectionStore.selectedAtomIds;
    if (ids.length === 0) { return; }
    
    const firstMesh = renderer.getAtomTargets().get(ids[0]);
    if (!firstMesh) { return; }
    
    const last = interactionStore.lastDragWorld instanceof Vector3 
      ? interactionStore.lastDragWorld 
      : firstMesh.position;
    
    _delta.subVectors(_intersection, last);
    
    const storedNormal = interactionStore.dragPlaneNormal instanceof Vector3
      ? interactionStore.dragPlaneNormal
      : camera.getWorldDirection(_normal);
    _normalDelta.copy(storedNormal).multiplyScalar(_delta.dot(storedNormal));
    _delta.sub(_normalDelta);
    
    if (_delta.length() > 0) {
      for (const id of ids) {
        const mesh = renderer.getAtomTargets().get(id);
        if (mesh) {
          _newPos.copy(mesh.position).add(_delta);
          renderer.updateAtomPosition(id, _newPos);
        }
      }
      
      if (handlers.onDragGroup) {
        handlers.onDragGroup(_delta);
      }
    }
    
    interactionStore.lastDragWorld = _intersection.clone();
  };

  canvas.addEventListener('pointerdown', (event: PointerEvent) => {
    if (sharedSelection()) { return; }
    canvas.focus();
    if (pickerState.activeLightPicker) {
      pickerState.lightPickerDragging = true;
      renderer.setControlsEnabled(false);
      interactionLighting.applyFromEvent(event, canvas);
      event.preventDefault();
      return;
    }

    if (event.button === 2) {
      event.preventDefault();
      interactionStore.rightDragStart = { x: event.clientX, y: event.clientY };
      interactionStore.rightDragMoved = false;
      
      const hasSelection = selectionStore.selectedAtomIds.length > 0;
      
      if (event.shiftKey && hasSelection) {
        event.preventDefault();
        renderer.setControlsEnabled(false);
        
        if (event.altKey) {
          interactionStore.rightDragType = 'move';
          canvas.style.cursor = 'grabbing';
          
          const raycaster = renderer.getRaycaster();
          const mouse = renderer.getMouse();
          const camera = renderer.getCamera();
          if (raycaster && mouse && camera) {
            const rect = canvas.getBoundingClientRect();
            mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(mouse, camera);
            camera.getWorldDirection(_normal);
            const pivot = getSelectedCentroid();
            if (pivot) {
              renderer.getDragPlane().setFromNormalAndCoplanarPoint(_normal, pivot);
              interactionStore.dragPlaneNormal = _normal.clone();
              const hit = raycaster.ray.intersectPlane(renderer.getDragPlane(), _intersection);
              if (hit) {
                interactionStore.lastDragWorld = _intersection.clone();
              } else {
                interactionStore.lastDragWorld = pivot.clone();
              }
            }
          }
        } else {
          interactionStore.rightDragType = 'rotate';
          interactionStore.rightDragRotationBase = captureRightDragRotationBase();
          const initialPivot = getSelectedCentroid();
          interactionStore.rightDragRotationPivot = initialPivot ? [initialPivot.x, initialPivot.y, initialPivot.z] : null;
          canvas.style.cursor = 'crosshair';
        }
        return;
      }
      
      interactionStore.rightDragType = 'camera';
      return;
    }

    const currentTool = interactionStore.currentTool;

    if (interactionStore.addingAtomElement && handlers.onAddAtom) {
      if (interactionStore.currentTool === 'add' && event.button === 0) {
        const raycaster = renderer.getRaycaster();
        const mouse = renderer.getMouse();
        const camera = renderer.getCamera();
        if (!raycaster || !mouse || !camera) return;
        const rect = canvas.getBoundingClientRect();
        mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);
        const sourceMesh = renderer.pickAtom(raycaster);
        const atomId = sourceMesh?.id;
        if (!sourceMesh || !atomId) {
          handlers.onSetStatus('Atom brush: start the drag on an existing atom');
          return;
        }
        camera.getWorldDirection(_normal);
        brushStroke = {
          element: interactionStore.addingAtomElement,
          sourceWorld: sourceMesh.position.clone(),
          endpointWorld: sourceMesh.position.clone(),
          plane: new Plane().setFromNormalAndCoplanarPoint(_normal, sourceMesh.position),
          activated: false,
        };
        renderer.setControlsEnabled(false);
        canvas.setPointerCapture(event.pointerId);
        handlers.onSetStatus(`Pull ${interactionStore.addingAtomElement} from the atom; release to place`);
        event.preventDefault();
        return;
      }
      return;
    }

    const raycaster = renderer.getRaycaster();
    const mouse = renderer.getMouse();
    const camera = renderer.getCamera();
    const bondMeshes = renderer.getBondMeshes ? renderer.getBondMeshes() : [];
    if (!raycaster || !mouse || !camera) { return; }

    const rect = canvas.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hit = renderer.pickAtom(raycaster);
    if (hit) {
      const atomId = hit.id;
      if (atomId) {
        if (currentTool === 'delete') {
          if (handlers.onDeleteAtoms) {
            handlers.onDeleteAtoms([atomId]);
          }
          event.preventDefault();
          return;
        }
        
        handlers.onSelectAtom(atomId, event.ctrlKey || event.metaKey, false);
        return;
      }
    }

    if (bondMeshes.length > 0) {
      const bondHits = raycaster.intersectObjects(bondMeshes);
      if (bondHits.length > 0) {
        const hit = bondHits[0];
        const bondKey = hit.object.userData && (hit.object.userData as Record<string, unknown>).bondKey as string | undefined;
        if (bondKey && handlers.onSelectBond) {
          if (currentTool === 'delete') {
            if (handlers.onDeleteBonds) {
              handlers.onDeleteBonds([bondKey]);
            }
            event.preventDefault();
            return;
          }
          handlers.onSelectBond(bondKey, event.ctrlKey || event.metaKey);
          return;
        }
      }
    }

    if (currentTool === 'select') {
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      boxSelect = {
        startX: localX,
        startY: localY,
      };
      isPointerDownOnEmpty = true;
      renderer.setControlsEnabled(false);
      if (selectionBox) {
        selectionBox.style.display = 'block';
        selectionBox.style.left = localX + 'px';
        selectionBox.style.top = localY + 'px';
        selectionBox.style.width = '0px';
        selectionBox.style.height = '0px';
      }
    }
  }, { signal: controller.signal });

  canvas.addEventListener('pointermove', (event: PointerEvent) => {
    if (sharedSelection() && !brushStroke && !pickerState.lightPickerDragging) { return; }
    if (pickerState.activeLightPicker && pickerState.lightPickerDragging) {
      interactionLighting.applyFromEvent(event, canvas);
      return;
    }
    if (brushStroke && (event.buttons & 1) && interactionStore.currentTool === 'add') {
      updateBrushEndpoint(event);
      event.preventDefault();
      return;
    }
    
    if (interactionStore.rightDragType !== 'none' && (event.buttons & 2)) {
      const start = interactionStore.rightDragStart;
      if (!start) { return; }
      
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      
      if (!interactionStore.rightDragMoved && Math.hypot(dx, dy) > RIGHT_DRAG_THRESHOLD) {
        interactionStore.rightDragMoved = true;
        interactionStore.rightDragLastDelta = { x: 0, y: 0 };
        
        if (interactionStore.rightDragType === 'rotate' || interactionStore.rightDragType === 'move') {
          if (handlers.onBeginDrag) {
            handlers.onBeginDrag(selectionStore.selectedAtomIds[0]);
          }
        }
      }

      if (interactionStore.rightDragType === 'camera') {
        return;
      }
      
      if (interactionStore.rightDragMoved) {
        if (interactionStore.rightDragType === 'rotate') {
          handleRightDragRotation(dx, dy);
          interactionStore.rightDragLastDelta = { x: dx, y: dy };
        } else if (interactionStore.rightDragType === 'move') {
          handleRightDragMove(event, canvas);
        }
      }
      return;
    }
    
    const raycaster = renderer.getRaycaster();
    const mouse = renderer.getMouse();
    const camera = renderer.getCamera();
    if (!raycaster || !mouse || !camera) { return; }

    if (pendingDrag && !interactionStore.isDragging) {
      const dx = event.clientX - pendingDrag.startX;
      const dy = event.clientY - pendingDrag.startY;
      if (Math.hypot(dx, dy) > dragThreshold) {
        interactionStore.isDragging = true;
        interactionStore.dragAtomId = pendingDrag.atomId;
        interactionStore.lastDragWorld = pendingDrag.hitPoint.clone();
        renderer.setControlsEnabled(false);
        camera.getWorldDirection(_normal);
        interactionStore.dragPlaneNormal = _normal.clone();
        renderer.getDragPlane().setFromNormalAndCoplanarPoint(_normal, pendingDrag.hitPoint);
        if (handlers.onBeginDrag) {
          handlers.onBeginDrag(pendingDrag.atomId);
        }
      }
    }

    if (interactionStore.isDragging && interactionStore.dragAtomId) {
      const rect = canvas.getBoundingClientRect();
      mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      const hit = raycaster.ray.intersectPlane(renderer.getDragPlane(), _intersection);
      if (hit) {
        const mesh = renderer.getAtomTargets().get(interactionStore.dragAtomId);
        let nextPosition: Vector3;
        if (mesh) {
          _newPos.copy(mesh.position).lerp(_intersection, dragLerp);
          nextPosition = _newPos;
        } else {
          nextPosition = _intersection;
        }

        const storedNormal = interactionStore.dragPlaneNormal instanceof Vector3
          ? interactionStore.dragPlaneNormal
          : camera.getWorldDirection(_normal);

        if (selectionStore.selectedAtomIds.length > 1 && mesh) {
          const last = interactionStore.lastDragWorld instanceof Vector3 ? interactionStore.lastDragWorld : mesh.position;
          _delta.subVectors(nextPosition, mesh.position);
          _normalDelta.copy(storedNormal).multiplyScalar(_delta.dot(storedNormal));
          _delta.sub(_normalDelta);
          if (_delta.length() > 0) {
            for (const id of selectionStore.selectedAtomIds) {
              const selectedMesh = renderer.getAtomTargets().get(id);
              if (selectedMesh) {
                _newPos.copy(selectedMesh.position).add(_delta);
                renderer.updateAtomPosition(id, _newPos);
              }
            }
            if (handlers.onDragGroup) {
              handlers.onDragGroup(_delta);
            }
          }
        } else if (mesh) {
          _delta.subVectors(nextPosition, mesh.position);
          _normalDelta.copy(storedNormal).multiplyScalar(_delta.dot(storedNormal));
          nextPosition.sub(_normalDelta);
          renderer.updateAtomPosition(interactionStore.dragAtomId, nextPosition);
          handlers.onDragAtom(interactionStore.dragAtomId, nextPosition);
        }

        interactionStore.lastDragWorld = nextPosition.clone();
      }
      return;
    }

    if (boxSelect && selectionBox) {
      const rect = canvas.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      const left = Math.min(boxSelect.startX, localX);
      const top = Math.min(boxSelect.startY, localY);
      const width = Math.abs(localX - boxSelect.startX);
      const height = Math.abs(localY - boxSelect.startY);
      selectionBox.style.left = left + 'px';
      selectionBox.style.top = top + 'px';
      selectionBox.style.width = width + 'px';
      selectionBox.style.height = height + 'px';
    }
  }, { signal: controller.signal });

  const endDrag = (event: PointerEvent) => {
    if (sharedSelection() && !brushStroke && !pickerState.lightPickerDragging) { return; }
    if (brushStroke) {
      const completedStroke = brushStroke;
      brushStroke = null;
      hideBrushPreview();
      renderer.setControlsEnabled(true);
      if (completedStroke.activated && handlers.onAddAtom) {
        const scale = renderer.getScale();
        const invScale = scale ? 1 / scale : 1;
        handlers.onAddAtom(
          completedStroke.element,
          completedStroke.endpointWorld.x * invScale,
          completedStroke.endpointWorld.y * invScale,
          completedStroke.endpointWorld.z * invScale
        );
        handlers.onSetStatus(`Added ${completedStroke.element}; drag from another atom or press Esc`);
      } else {
        handlers.onSetStatus('Atom brush: drag farther to create an atom');
      }
      return;
    }
    if (pickerState.lightPickerDragging) {
      pickerState.lightPickerDragging = false;
      renderer.setControlsEnabled(!pickerState.activeLightPicker);
      return;
    }
    
    if (event.button === 2 && interactionStore.rightDragType !== 'none') {
      event.preventDefault();
      const wasMoved = interactionStore.rightDragMoved;
      
      if (wasMoved) {
        if (interactionStore.rightDragType === 'rotate') {
          const scale = renderer.getScale() || 1;
          const updated = selectionStore.selectedAtomIds.map(id => {
            const mesh = renderer.getAtomTargets().get(id);
            return mesh ? { id, x: mesh.position.x / scale, y: mesh.position.y / scale, z: mesh.position.z / scale } : null;
          }).filter((e): e is { id: string; x: number; y: number; z: number } => e !== null);
          
          if (handlers.onSetAtomsPositions && updated.length > 0) {
            handlers.onSetAtomsPositions(updated);
          }
          if (handlers.onEndDrag) {
            handlers.onEndDrag();
          }
          renderer.setControlsEnabled(true);
          canvas.style.cursor = 'default';
        } else if (interactionStore.rightDragType === 'move') {
          if (handlers.onEndDrag) {
            handlers.onEndDrag();
          }
          renderer.setControlsEnabled(true);
          canvas.style.cursor = 'default';
        }
      } else {
        const contextMenuHandlers: ContextMenuHandlers = {
          onDeleteAtom: handlers.onDeleteAtoms,
          onDeleteBond: handlers.onDeleteBonds,
          onChangeElement: handlers.onChangeElement,
          onCopy: handlers.onCopy,
          onPaste: handlers.onPaste,
          onSetAtomColor: handlers.onSetAtomColor,
          onSetAtomRadius: handlers.onSetAtomRadius,
          onSetAtomFixed: handlers.onSetAtomFixed,
          onCreateBond: handlers.onCreateBond,
          onSetBondLength: handlers.onSetBondLength,
          onSetBondRadius: handlers.onSetBondRadius,
          onCalculateBonds: handlers.onCalculateBonds,
          onClearBonds: handlers.onClearBonds,
          onAddAtom: handlers.onAddAtom,
          onUndo: handlers.onUndo,
          onRedo: handlers.onRedo,
          onSelectAll: handlers.onSelectAll,
          onClearSelection: handlers.onClearSelection,
          onSelectByElement: (element: string) => {
            if (handlers.onSelectByElement) {
              handlers.onSelectByElement(element);
            } else {
              const atoms = structureStore.currentStructure?.atoms || [];
              const idsToSelect = atoms
                .filter(a => {
                  const sym = parseElement(a.element) || a.element;
                  return sym === element;
                })
                .map(a => a.id);
              
              if (idsToSelect.length > 0) {
                if (handlers.onSetStatus) {
                  handlers.onSetStatus(`Selected ${idsToSelect.length} ${element} atoms`);
                }
              }
            }
          },
          onSave: handlers.onSave,
          onSaveAs: handlers.onSaveAs,
          onExportImage: handlers.onExportImage,
          onSetStatus: handlers.onSetStatus,
        };
        showContextMenuAt(canvas, event.clientX, event.clientY, contextMenuHandlers);
      }
      
      interactionStore.rightDragType = 'none';
      interactionStore.rightDragStart = null;
      interactionStore.rightDragMoved = false;
      interactionStore.rightDragRotationBase = null;
      interactionStore.rightDragRotationPivot = null;
      interactionStore.rightDragLastDelta = null;
      return;
    }
    
    if (pendingDrag && !interactionStore.isDragging) {
      renderer.setControlsEnabled(true);
    }
    if (interactionStore.isDragging) {
      interactionStore.isDragging = false;
      if (handlers.onEndDrag && interactionStore.dragAtomId) {
        handlers.onEndDrag();
      }
      interactionStore.dragAtomId = null;
      interactionStore.lastDragWorld = null;
      interactionStore.dragPlaneNormal = null;
      renderer.setControlsEnabled(true);
    }
    if (boxSelect) {
      const rect = canvas.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      const left = Math.min(boxSelect.startX, localX);
      const top = Math.min(boxSelect.startY, localY);
      const right = Math.max(boxSelect.startX, localX);
      const bottom = Math.max(boxSelect.startY, localY);
      const minW = Math.max(0, left);
      const maxW = Math.max(0, right);
      const minH = Math.max(0, top);
      const maxH = Math.max(0, bottom);
      const modeForAtoms = event.altKey ? 'subtract' : event.ctrlKey || event.metaKey ? 'add' : 'replace';
      const modeForBonds = event.altKey ? 'subtract' : event.ctrlKey || event.metaKey ? 'add' : 'replace';
      const boxMode = interactionStore.boxSelectionMode;
      const camera = renderer.getCamera();
      if (handlers.onBoxSelect && camera && (boxMode === 'atoms' || boxMode === 'both')) {
        const ids: string[] = [];
        for (const [id, mesh] of renderer.getAtomTargets()) {
          _projected.copy(mesh.position).project(camera);
          if (_projected.z < -1 || _projected.z > 1) { continue; }
          const screenX = (_projected.x * 0.5 + 0.5) * rect.width;
          const screenY = (-_projected.y * 0.5 + 0.5) * rect.height;
          if (screenX >= minW && screenX <= maxW && screenY >= minH && screenY <= maxH) {
            ids.push(id);
          }
        }
        handlers.onBoxSelect(ids, modeForAtoms);
      }
      if (handlers.onBoxSelectBonds && camera && (boxMode === 'bonds' || boxMode === 'both')) {
        const selectedBondKeys = new Set<string>();
        const bondMeshesArr = renderer.getBondMeshes ? renderer.getBondMeshes() : [];
        for (const mesh of bondMeshesArr) {
          const bondKey = mesh.userData && (mesh.userData as Record<string, unknown>).bondKey as string | undefined;
          if (!bondKey) { continue; }
          _projected.copy(mesh.position).project(camera);
          if (_projected.z < -1 || _projected.z > 1) { continue; }
          const screenX = (_projected.x * 0.5 + 0.5) * rect.width;
          const screenY = (-_projected.y * 0.5 + 0.5) * rect.height;
          if (screenX >= minW && screenX <= maxW && screenY >= minH && screenY <= maxH) {
            selectedBondKeys.add(bondKey);
          }
        }
        handlers.onBoxSelectBonds(Array.from(selectedBondKeys), modeForBonds);
      }
      if (selectionBox) {
        selectionBox.style.display = 'none';
      }
      renderer.setControlsEnabled(true);
    }
    pendingDrag = null;
    boxSelect = null;
    isPointerDownOnEmpty = false;
  };

  canvas.addEventListener('pointerup', endDrag, { signal: controller.signal });
  canvas.addEventListener('pointerleave', endDrag, { signal: controller.signal });
  const cancelDrag = (): void => {
    if (interactionStore.isDragging || (interactionStore.rightDragMoved &&
        ['move', 'rotate'].includes(interactionStore.rightDragType))) {
      handlers.onEndDrag?.(true);
    }
    brushStroke = null;
    hideBrushPreview();
    pendingDrag = null;
    boxSelect = null;
    if (selectionBox) { selectionBox.style.display = 'none'; }
    interactionStore.isDragging = false;
    interactionStore.dragAtomId = null;
    interactionStore.lastDragWorld = null;
    interactionStore.dragPlaneNormal = null;
    interactionStore.rightDragMoved = false;
    interactionStore.rightDragType = 'none';
    interactionStore.rightDragRotationBase = null;
    interactionStore.rightDragRotationPivot = null;
    interactionStore.rightDragLastDelta = null;
    renderer.setControlsEnabled(true);
    canvas.style.cursor = 'default';
  };
  canvas.addEventListener('pointercancel', () => {
    if (!sharedSelection() || brushStroke || pickerState.lightPickerDragging) { cancelDrag(); }
  }, { signal: controller.signal });

  canvas.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (interactionStore.isDragging || interactionStore.rightDragMoved) {
        cancelDrag();
        event.preventDefault();
        return;
      }
      if (brushStroke) {
        brushStroke = null;
        hideBrushPreview();
        renderer.setControlsEnabled(true);
      }
      if (interactionStore.addingAtomElement) {
        interactionStore.addingAtomElement = null;
        canvas.style.cursor = 'default';
        handlers.onSetStatus('');
        setTool('select', canvas, handlers);
        event.preventDefault();
        return;
      }
      if (pickerState.activeLightPicker) {
        interactionLighting.deactivatePicker(canvas, handlers.onSetStatus);
        event.preventDefault();
        return;
      }
      if (boxSelect && selectionBox) {
        selectionBox.style.display = 'none';
        boxSelect = null;
        renderer.setControlsEnabled(true);
        event.preventDefault();
        return;
      }
      if (pendingDrag) {
        pendingDrag = null;
        renderer.setControlsEnabled(true);
        event.preventDefault();
        return;
      }
      setTool('select', canvas, handlers);
      event.preventDefault();
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (handlers.onDelete) {
        handlers.onDelete();
        event.preventDefault();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      if (handlers.onSelectAll) {
        handlers.onSelectAll();
        event.preventDefault();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'i') {
      if (handlers.onInvertSelection) {
        handlers.onInvertSelection();
        event.preventDefault();
      }
      return;
    }

    if (event.key.length === 1 && /[a-zA-Z]/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const letter = event.key.toUpperCase();
      
      if (letter === 'V') {
        setTool('select', canvas, handlers);
        event.preventDefault();
        return;
      }
      if (letter === 'A' && !interactionStore.addingAtomElement) {
        setTool('add', canvas, handlers);
        event.preventDefault();
        return;
      }
      if (letter === 'D' && !isSingleLetterElement(letter)) {
        setTool('delete', canvas, handlers);
        event.preventDefault();
        return;
      }

      if (interactionStore.addingAtomElement) {
        if (elementInputTimeout) {
          clearTimeout(elementInputTimeout);
          elementInputTimeout = null;
        }
        const potentialTwoLetter = interactionStore.addingAtomElement + letter;
        if (isValidElement(potentialTwoLetter)) {
          interactionStore.addingAtomElement = potentialTwoLetter;
          canvas.style.cursor = 'crosshair';
          handlers.onSetStatus(`Adding ${potentialTwoLetter} atoms - Click to place, Esc to cancel`);
          event.preventDefault();
          return;
        }
        if (isSingleLetterElement(interactionStore.addingAtomElement)) {
          canvas.style.cursor = 'crosshair';
          handlers.onSetStatus(`Adding ${interactionStore.addingAtomElement} atoms - Click to place, Esc to cancel`);
          event.preventDefault();
          return;
        }
        interactionStore.addingAtomElement = null;
        canvas.style.cursor = 'default';
        handlers.onSetStatus('');
        return;
      }

      const isSingleLetter = isSingleLetterElement(letter);
      const startsTwoLetter = [...TWO_LETTER_ELEMENTS].some(e => e.startsWith(letter));

      if (isSingleLetter && startsTwoLetter) {
        interactionStore.addingAtomElement = letter;
        canvas.style.cursor = 'crosshair';
        handlers.onSetStatus(`Adding ${letter}? atoms - Type second letter or wait, Esc to cancel`);
        elementInputTimeout = setTimeout(() => {
          if (interactionStore.addingAtomElement && interactionStore.addingAtomElement.length === 1) {
            handlers.onSetStatus(`Adding ${interactionStore.addingAtomElement} atoms - Click to place, Esc to cancel`);
          }
          elementInputTimeout = null;
        }, ELEMENT_INPUT_TIMEOUT_MS);
        event.preventDefault();
        return;
      }

      if (isSingleLetter) {
        interactionStore.addingAtomElement = letter;
        canvas.style.cursor = 'crosshair';
        handlers.onSetStatus(`Adding ${letter} atoms - Click to place, Esc to cancel`);
        event.preventDefault();
        return;
      }

      if (startsTwoLetter) {
        interactionStore.addingAtomElement = letter;
        canvas.style.cursor = 'crosshair';
        handlers.onSetStatus(`Adding ${letter}? atoms - Type second letter, Esc to cancel`);
        elementInputTimeout = setTimeout(() => {
          if (interactionStore.addingAtomElement && interactionStore.addingAtomElement.length === 1) {
            interactionStore.addingAtomElement = null;
            canvas.style.cursor = 'default';
            handlers.onSetStatus('');
          }
          elementInputTimeout = null;
        }, ELEMENT_INPUT_TIMEOUT_MS);
        event.preventDefault();
        return;
      }
    }
  }, { signal: controller.signal });

  interactionLighting.init(canvas, handlers.onSetStatus);
  initDisplay();
  initConfig();

  const contextMenuHandlers: ContextMenuHandlers = {
    onDeleteAtom: handlers.onDeleteAtoms,
    onDeleteBond: handlers.onDeleteBonds,
    onChangeElement: handlers.onChangeElement,
    onCopy: handlers.onCopy,
    onPaste: handlers.onPaste,
    onSetAtomColor: handlers.onSetAtomColor,
    onSetAtomRadius: handlers.onSetAtomRadius,
    onSetAtomFixed: handlers.onSetAtomFixed,
    onCreateBond: handlers.onCreateBond,
    onSetBondLength: handlers.onSetBondLength,
    onSetBondRadius: handlers.onSetBondRadius,
    onCalculateBonds: handlers.onCalculateBonds,
    onClearBonds: handlers.onClearBonds,
    onAddAtom: handlers.onAddAtom,
    onUndo: handlers.onUndo,
    onRedo: handlers.onRedo,
    onSelectAll: handlers.onSelectAll,
    onClearSelection: handlers.onClearSelection,
    onSave: handlers.onSave,
    onSaveAs: handlers.onSaveAs,
    onExportImage: handlers.onExportImage,
    onSetStatus: handlers.onSetStatus,
  };
  const refreshMouse = (): void => { canvas.dispatchEvent(new Event('acoord-refresh')); };
  const unbindMouse = bindMouse(canvas, renderer, {
    enabled: sharedSelection,
    setStyle: handlers.onViewportStyle,
    regionMode: () => interactionStore.boxSelectionMode,
    regionBonds: (keys, mode) => handlers.onBoxSelectBonds?.(keys, mode),
    pickBond: handlers.onSelectBond,
    selection: () => [...selectionStore.selectedAtomIds],
    select: ids => {
      handlers.onBoxSelect?.(ids, 'ordered');
      refreshMouse();
    },
    pick: (id, toggle) => {
      if (id) handlers.onSelectAtom(id, toggle, false);
      else if (!toggle) handlers.onClearSelection?.();
      refreshMouse();
    },
    edit: handlers.onMouseEdit,
    cancel: handlers.onMouseCancel,
    fit: () => renderer.fitCamera(),
    bond: handlers.onMouseBond,
    context: (x, y) => showContextMenuAt(canvas, x, y, contextMenuHandlers),
  });
  controller.signal.addEventListener('abort', unbindMouse, { once: true });
  setupContextMenu(canvas, contextMenuHandlers);
}

export function dispose(): void {
  if (elementInputTimeout) {
    clearTimeout(elementInputTimeout);
    elementInputTimeout = null;
  }
  if (controller) {
    controller.abort();
    controller = null;
  }
}
