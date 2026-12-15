const canvas = document.getElementById('boardCanvas');
const ctx = canvas.getContext('2d');
const textOverlay = document.getElementById('textEditorOverlay');

const PALETTE = [
  '#f3f3f3', '#9e9e9e', '#0d99ff', '#14ae5c',
  '#ffcd29', '#ffa629', '#f24822', '#a259ff',
  '#ff7262', '#1abcfe', '#0acf83', '#e4a951',
  '#7c8db5', '#383838'
];

const STORAGE_KEY = 'canvas_board_v2';

let state = {
  elements: [],
  intersections: [], // { id, aId, bId, mode: 'inner'|'left'|'right'|'xor', color }
  selectedIds: [],
  tool: 'select',
  camera: { x: 0, y: 0, zoom: 1 },
  style: {
    color: '#0d99ff',
    fillStyle: 'soft',
    strokeWidth: 2.5,
    strokeDash: 'solid',
    arrowHead: 'end',
    arrowCurve: 'smooth',
    fontSize: 16,
    textAlign: 'center'
  }
};

let history = [];
let historyIndex = -1;

// Interaction state
let isPanning = false;
let spacePressed = false;
let panStart = { x: 0, y: 0 };
let camStart = { x: 0, y: 0 };

let isDrawing = false;
let draftEl = null;

let isMarquee = false;
let marqueeStart = { x: 0, y: 0 };
let marqueeEnd = { x: 0, y: 0 };

let isDragging = false;
let dragMode = null; // 'move' | 'resize' | 'arrowStart' | 'arrowEnd' | 'arrowCurve'
let activeHandle = null;
let dragStartWorld = { x: 0, y: 0 };
let origElementsMap = new Map();

let activeSnapGuides = []; // { type: 'v'|'h', pos: number }
let editingTarget = null; // { id, kind: 'element' | 'arrowLabel' }
let hoveredSnap = null;
let hoveredElementId = null;

let clipboardElements = [];
let lastMouseWorld = { x: 100, y: 100 };

function uid() {
  return 'el_' + Math.random().toString(36).slice(2, 9);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2000);
}

function saveToLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      elements: state.elements,
      intersections: state.intersections,
      camera: state.camera
    }));
  } catch (e) {}
}

function pushHistory() {
  const snap = JSON.stringify({ elements: state.elements, intersections: state.intersections });
  if (history[historyIndex] === snap) return;
  history = history.slice(0, historyIndex + 1);
  history.push(snap);
  if (history.length > 60) history.shift();
  else historyIndex++;
  updateHistoryButtons();
  saveToLocal();
}

function undo() {
  if (historyIndex <= 0) return;
  historyIndex--;
  const parsed = JSON.parse(history[historyIndex]);
  state.elements = parsed.elements;
  state.intersections = parsed.intersections || [];
  state.selectedIds = [];
  updateHistoryButtons();
  syncInspectorUI();
  saveToLocal();
  render();
}

function redo() {
  if (historyIndex >= history.length - 1) return;
  historyIndex++;
  const parsed = JSON.parse(history[historyIndex]);
  state.elements = parsed.elements;
  state.intersections = parsed.intersections || [];
  state.selectedIds = [];
  updateHistoryButtons();
  syncInspectorUI();
  saveToLocal();
  render();
}

function updateHistoryButtons() {
  document.getElementById('btnUndo').disabled = historyIndex <= 0;
  document.getElementById('btnRedo').disabled = historyIndex >= history.length - 1;
}

function screenToWorld(sx, sy) {
  return {
    x: (sx - state.camera.x) / state.camera.zoom,
    y: (sy - state.camera.y) / state.camera.zoom
  };
}

function worldToScreen(wx, wy) {
  return {
    x: wx * state.camera.zoom + state.camera.x,
    y: wy * state.camera.zoom + state.camera.y
  };
}

function getSelectedElements() {
  return state.elements.filter(e => state.selectedIds.includes(e.id));
}

function getSingleSelected() {
  const list = getSelectedElements();
  return list.length === 1 ? list[0] : null;
}

function expandSelectionWithGroups(ids) {
  const set = new Set(ids);
  const groupIds = new Set();
  for (const el of state.elements) {
    if (set.has(el.id) && el.groupId) groupIds.add(el.groupId);
  }
  if (groupIds.size > 0) {
    for (const el of state.elements) {
      if (el.groupId && groupIds.has(el.groupId)) set.add(el.id);
    }
  }
  return Array.from(set);
}

function removeElementsByIds(ids) {
  const idSet = new Set(ids);
  state.elements = state.elements.filter(item => !idSet.has(item.id));
  state.intersections = state.intersections.filter(inter => !idSet.has(inter.aId) && !idSet.has(inter.bId));
  for (const el of state.elements) {
    if (el.type === 'arrow') {
      if (el.startBinding && idSet.has(el.startBinding.elementId)) el.startBinding = null;
      if (el.endBinding && idSet.has(el.endBinding.elementId)) el.endBinding = null;
    }
  }
  state.selectedIds = state.selectedIds.filter(id => !idSet.has(id));
}
