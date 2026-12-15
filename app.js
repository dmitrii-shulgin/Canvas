function init() {
  buildSwatches();
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.elements)) {
        state.elements = parsed.elements;
        state.intersections = Array.isArray(parsed.intersections) ? parsed.intersections : [];
        if (parsed.camera) state.camera = parsed.camera;
      }
    } catch (e) {}
  }

  updateZoomLabel();
  pushHistory();
  syncInspectorUI();
  render();
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  render();
}

// --- Pointer Events ---
canvas.addEventListener('pointerdown', (e) => {
  if (editingTarget) commitTextEdit();
  canvas.setPointerCapture(e.pointerId);

  const sx = e.clientX;
  const sy = e.clientY;
  const w = screenToWorld(sx, sy);
  lastMouseWorld = w;

  if (e.button === 1 || state.tool === 'hand' || spacePressed) {
    isPanning = true;
    panStart = { x: sx, y: sy };
    camStart = { x: state.camera.x, y: state.camera.y };
    canvas.style.cursor = 'grabbing';
    return;
  }

  if (state.tool === 'eraser') {
    const hit = hitTest(w.x, w.y);
    if (hit && !hit.locked) {
      removeElementsByIds([hit.id]);
      pushHistory();
      syncInspectorUI();
      render();
    }
    isDrawing = true;
    return;
  }

  if (state.tool === 'text') {
    const hit = hitTest(w.x, w.y);
    if (hit && !hit.locked && (hit.type === 'text' || isConnectableShape(hit))) {
      openTextEditor(hit, 'element');
      return;
    }
    const newText = {
      id: uid(),
      type: 'text',
      x: w.x,
      y: w.y,
      text: '',
      color: state.style.color,
      fontSize: state.style.fontSize
    };
    state.elements.push(newText);
    state.selectedIds = [newText.id];
    setTool('select');
    openTextEditor(newText, 'element');
    return;
  }

  if (state.tool === 'select') {
    const single = getSingleSelected();
    const handleTol = 11 / state.camera.zoom;

    if (single && !single.locked) {
      if (single.type === 'line') {
        if (Math.hypot(w.x - single.x, w.y - single.y) <= handleTol) { startDrag('arrowStart', w); return; }
        if (Math.hypot(w.x - single.x2, w.y - single.y2) <= handleTol) { startDrag('arrowEnd', w); return; }
      } else if (single.type === 'arrow') {
        const geom = computeBezierGeometry(single);
        if (Math.hypot(w.x - geom.x1, w.y - geom.y1) <= handleTol) { startDrag('arrowStart', w); return; }
        if (Math.hypot(w.x - geom.x2, w.y - geom.y2) <= handleTol) { startDrag('arrowEnd', w); return; }
        if (geom.mode !== 'straight' && Math.hypot(w.x - geom.midPoint.x, w.y - geom.midPoint.y) <= handleTol) {
          startDrag('arrowCurve', w);
          return;
        }
      } else if (isConnectableShape(single)) {
        const b = getElementBounds(single);
        const pad = 4 / state.camera.zoom;
        for (const h of getResizeHandles(b, pad)) {
          if (Math.hypot(w.x - h.x, w.y - h.y) <= handleTol) {
            activeHandle = h.name;
            startDrag('resize', w);
            return;
          }
        }
      }
    }

    const hit = hitTest(w.x, w.y);
    if (hit) {
      if (e.shiftKey) {
        if (state.selectedIds.includes(hit.id)) {
          const groupSiblings = hit.groupId
            ? state.elements.filter(x => x.groupId === hit.groupId).map(x => x.id)
            : [hit.id];
          state.selectedIds = state.selectedIds.filter(id => !groupSiblings.includes(id));
        } else {
          state.selectedIds = expandSelectionWithGroups([...state.selectedIds, hit.id]);
        }
      } else if (!state.selectedIds.includes(hit.id)) {
        state.selectedIds = expandSelectionWithGroups([hit.id]);
      }
      syncInspectorUI();
      const movable = getSelectedElements().filter(el => !el.locked);
      if (movable.length > 0) {
        startDrag('move', w);
      }
      render();
      return;
    }

    // Start marquee selection on empty space (2A)
    if (!e.shiftKey) state.selectedIds = [];
    isMarquee = true;
    marqueeStart = { x: w.x, y: w.y };
    marqueeEnd = { x: w.x, y: w.y };
    syncInspectorUI();
    render();
    return;
  }

  // Create new element
  isDrawing = true;
  const base = {
    id: uid(),
    type: state.tool,
    color: state.style.color,
    fillStyle: state.style.fillStyle,
    strokeWidth: state.style.strokeWidth,
    strokeDash: state.style.strokeDash,
    fontSize: state.style.fontSize,
    textAlign: state.style.textAlign
  };

  if (state.tool === 'pen') {
    draftEl = { ...base, points: [{ x: w.x, y: w.y }] };
  } else if (state.tool === 'line') {
    draftEl = { ...base, x: w.x, y: w.y, x2: w.x, y2: w.y };
  } else if (state.tool === 'arrow') {
    const snap = findNearestPort(w);
    draftEl = {
      ...base,
      x: snap ? snap.x : w.x,
      y: snap ? snap.y : w.y,
      x2: snap ? snap.x : w.x,
      y2: snap ? snap.y : w.y,
      startBinding: snap ? { elementId: snap.elementId, side: snap.side } : null,
      endBinding: null,
      curveOffset: { x: 0, y: 0 },
      arrowHead: state.style.arrowHead,
      arrowCurve: state.style.arrowCurve,
      label: ''
    };
  } else if (state.tool === 'sticky') {
    draftEl = {
      ...base,
      color: state.style.color === '#0d99ff' ? '#ffcd29' : state.style.color,
      x: w.x, y: w.y, w: 170, h: 150, text: ''
    };
  } else {
    draftEl = { ...base, x: w.x, y: w.y, w: 0, h: 0, text: '' };
  }
  render();
});

canvas.addEventListener('pointermove', (e) => {
  const sx = e.clientX;
  const sy = e.clientY;
  const w = screenToWorld(sx, sy);
  lastMouseWorld = w;

  if (isPanning) {
    state.camera.x = camStart.x + (sx - panStart.x);
    state.camera.y = camStart.y + (sy - panStart.y);
    render();
    return;
  }

  if (state.tool === 'eraser' && isDrawing) {
    const hit = hitTest(w.x, w.y);
    if (hit && !hit.locked) {
      removeElementsByIds([hit.id]);
      render();
    }
    return;
  }

  if (isMarquee) {
    marqueeEnd = { x: w.x, y: w.y };
    const mx = Math.min(marqueeStart.x, marqueeEnd.x);
    const my = Math.min(marqueeStart.y, marqueeEnd.y);
    const mw = Math.abs(marqueeEnd.x - marqueeStart.x);
    const mh = Math.abs(marqueeEnd.y - marqueeStart.y);
    const hits = [];
    for (const el of state.elements) {
      const b = getElementBounds(el);
      const overlaps = b.x <= mx + mw && b.x + b.w >= mx && b.y <= my + mh && b.y + b.h >= my;
      if (overlaps) hits.push(el.id);
    }
    state.selectedIds = expandSelectionWithGroups(hits);
    syncInspectorUI();
    render();
    return;
  }

  if (state.tool === 'arrow' && !isDrawing) {
    const hit = hitTest(w.x, w.y);
    hoveredElementId = isConnectableShape(hit) ? hit.id : null;
    hoveredSnap = findNearestPort(w);
    render();
    return;
  }

  if (isDrawing && draftEl) {
    if (draftEl.type === 'pen') {
      const last = draftEl.points[draftEl.points.length - 1];
      if (Math.hypot(w.x - last.x, w.y - last.y) > 1.5 / state.camera.zoom) {
        draftEl.points.push({ x: w.x, y: w.y });
      }
    } else if (draftEl.type === 'line') {
      draftEl.x2 = w.x;
      draftEl.y2 = w.y;
    } else if (draftEl.type === 'arrow') {
      const exclude = draftEl.startBinding ? draftEl.startBinding.elementId : null;
      const snap = findNearestPort(w, exclude);
      const hit = hitTest(w.x, w.y);
      hoveredElementId = isConnectableShape(hit) && hit.id !== exclude ? hit.id : null;
      hoveredSnap = snap;
      if (snap) {
        draftEl.x2 = snap.x;
        draftEl.y2 = snap.y;
        draftEl.endBinding = { elementId: snap.elementId, side: snap.side };
      } else {
        draftEl.x2 = w.x;
        draftEl.y2 = w.y;
        draftEl.endBinding = null;
      }
    } else {
      draftEl.w = w.x - draftEl.x;
      draftEl.h = w.y - draftEl.y;
    }
    render();
    return;
  }

  if (isDragging && origElementsMap.size > 0) {
    let dx = w.x - dragStartWorld.x;
    let dy = w.y - dragStartWorld.y;
    activeSnapGuides = [];

    if (dragMode === 'move') {
      const movingIds = new Set(origElementsMap.keys());
      // Smart alignment guides (3A) when moving shapes
      const movingShapes = Array.from(origElementsMap.values()).filter(isConnectableShape);
      if (movingShapes.length > 0 && !e.altKey) {
        const snapRes = computeSmartSnap(movingShapes, movingIds, dx, dy);
        dx = snapRes.dx;
        dy = snapRes.dy;
        activeSnapGuides = snapRes.guides;
      }

      for (const [id, orig] of origElementsMap.entries()) {
        const el = state.elements.find(x => x.id === id);
        if (!el || el.locked) continue;

        if (el.type === 'pen') {
          el.points = orig.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
        } else if (el.type === 'line') {
          el.x = orig.x + dx; el.y = orig.y + dy;
          el.x2 = orig.x2 + dx; el.y2 = orig.y2 + dy;
        } else if (el.type === 'arrow') {
          const startInSel = orig.startBinding && movingIds.has(orig.startBinding.elementId);
          const endInSel = orig.endBinding && movingIds.has(orig.endBinding.elementId);
          if (!startInSel) el.startBinding = null;
          if (!endInSel) el.endBinding = null;
          el.x = orig.x + dx; el.y = orig.y + dy;
          el.x2 = orig.x2 + dx; el.y2 = orig.y2 + dy;
        } else {
          el.x = orig.x + dx;
          el.y = orig.y + dy;
        }
      }
    } else if (dragMode === 'arrowStart') {
      const sel = getSingleSelected();
      if (!sel) return;
      if (sel.type === 'arrow') {
        const exclude = sel.endBinding ? sel.endBinding.elementId : null;
        const snap = findNearestPort(w, exclude);
        const hit = hitTest(w.x, w.y);
        hoveredElementId = isConnectableShape(hit) && hit.id !== exclude ? hit.id : null;
        hoveredSnap = snap;
        if (snap) {
          sel.x = snap.x; sel.y = snap.y;
          sel.startBinding = { elementId: snap.elementId, side: snap.side };
        } else {
          sel.x = w.x; sel.y = w.y;
          sel.startBinding = null;
        }
      } else {
        sel.x = w.x; sel.y = w.y;
      }
    } else if (dragMode === 'arrowEnd') {
      const sel = getSingleSelected();
      if (!sel) return;
      if (sel.type === 'arrow') {
        const exclude = sel.startBinding ? sel.startBinding.elementId : null;
        const snap = findNearestPort(w, exclude);
        const hit = hitTest(w.x, w.y);
        hoveredElementId = isConnectableShape(hit) && hit.id !== exclude ? hit.id : null;
        hoveredSnap = snap;
        if (snap) {
          sel.x2 = snap.x; sel.y2 = snap.y;
          sel.endBinding = { elementId: snap.elementId, side: snap.side };
        } else {
          sel.x2 = w.x; sel.y2 = w.y;
          sel.endBinding = null;
        }
      } else {
        sel.x2 = w.x; sel.y2 = w.y;
      }
    } else if (dragMode === 'arrowCurve') {
      const sel = getSingleSelected();
      const orig = sel ? origElementsMap.get(sel.id) : null;
      if (sel && orig) {
        const baseBend = orig.curveOffset || { x: 0, y: 0 };
        sel.curveOffset = { x: baseBend.x + dx, y: baseBend.y + dy };
      }
    } else if (dragMode === 'resize') {
      const sel = getSingleSelected();
      const orig = sel ? origElementsMap.get(sel.id) : null;
      if (sel && orig) {
        resizeElementFromHandle(sel, orig, activeHandle, dx, dy);
      }
    }
    render();
  }
});

canvas.addEventListener('pointerup', () => {
  if (isPanning) {
    isPanning = false;
    canvas.style.cursor = (state.tool === 'hand' || spacePressed) ? 'grab' : 'default';
    return;
  }

  if (isMarquee) {
    isMarquee = false;
    syncInspectorUI();
    render();
    return;
  }

  if (state.tool === 'eraser' && isDrawing) {
    isDrawing = false;
    pushHistory();
    return;
  }

  if (isDrawing && draftEl) {
    isDrawing = false;
    hoveredSnap = null;
    hoveredElementId = null;

    if (draftEl.type === 'rect' || draftEl.type === 'ellipse' || draftEl.type === 'diamond') {
      if (Math.abs(draftEl.w) < 8 && Math.abs(draftEl.h) < 8) {
        draftEl.w = 150;
        draftEl.h = 84;
      } else {
        const b = getElementBounds(draftEl);
        draftEl.x = b.x;
        draftEl.y = b.y;
        draftEl.w = Math.max(28, b.w);
        draftEl.h = Math.max(28, b.h);
      }
    }

    if (draftEl.type === 'line' || draftEl.type === 'arrow') {
      if (Math.hypot(draftEl.x2 - draftEl.x, draftEl.y2 - draftEl.y) < 6) {
        draftEl = null;
        render();
        return;
      }
    }

    state.elements.push(draftEl);
    state.selectedIds = [draftEl.id];
    const created = draftEl;
    draftEl = null;

    if (created.type !== 'pen') setTool('select');
    pushHistory();
    syncInspectorUI();
    render();

    if (created.type === 'sticky') {
      openTextEditor(created, 'element');
    }
    return;
  }

  if (isDragging) {
    isDragging = false;
    origElementsMap.clear();
    activeHandle = null;
    hoveredSnap = null;
    hoveredElementId = null;
    activeSnapGuides = [];
    pushHistory();
    render();
  }
});

canvas.addEventListener('dblclick', (e) => {
  const w = screenToWorld(e.clientX, e.clientY);
  const hit = hitTest(w.x, w.y);
  if (hit) {
    if (hit.locked) {
      showToast('Элемент заблокирован — снимите замок справа');
      return;
    }
    state.selectedIds = [hit.id];
    syncInspectorUI();
    if (hit.type === 'arrow') {
      openTextEditor(hit, 'arrowLabel');
    } else if (hit.type === 'text' || isConnectableShape(hit)) {
      openTextEditor(hit, 'element');
    }
  } else {
    const newText = {
      id: uid(),
      type: 'text',
      x: w.x,
      y: w.y,
      text: '',
      color: state.style.color,
      fontSize: state.style.fontSize
    };
    state.elements.push(newText);
    state.selectedIds = [newText.id];
    setTool('select');
    openTextEditor(newText, 'element');
  }
});

function startDrag(mode, worldPt) {
  isDragging = true;
  dragMode = mode;
  dragStartWorld = { x: worldPt.x, y: worldPt.y };
  origElementsMap.clear();
  for (const el of getSelectedElements()) {
    if (!el.locked) {
      origElementsMap.set(el.id, JSON.parse(JSON.stringify(el)));
    }
  }
}

function resizeElementFromHandle(el, orig, handle, dx, dy) {
  const minSize = 28;
  if (handle === 'se') {
    el.w = Math.max(minSize, orig.w + dx);
    el.h = Math.max(minSize, orig.h + dy);
  } else if (handle === 'nw') {
    const nw = Math.max(minSize, orig.w - dx);
    const nh = Math.max(minSize, orig.h - dy);
    el.x = orig.x + (orig.w - nw);
    el.y = orig.y + (orig.h - nh);
    el.w = nw; el.h = nh;
  } else if (handle === 'ne') {
    const nw = Math.max(minSize, orig.w + dx);
    const nh = Math.max(minSize, orig.h - dy);
    el.y = orig.y + (orig.h - nh);
    el.w = nw; el.h = nh;
  } else if (handle === 'sw') {
    const nw = Math.max(minSize, orig.w - dx);
    const nh = Math.max(minSize, orig.h + dy);
    el.x = orig.x + (orig.w - nw);
    el.w = nw; el.h = nh;
  }
}

// --- Inline Text Editing (Shapes, Text & Arrow Labels) ---
function openTextEditor(el, kind = 'element') {
  editingTarget = { id: el.id, kind };
  const zoom = state.camera.zoom;

  if (kind === 'arrowLabel') {
    const geom = computeBezierGeometry(el);
    const scr = worldToScreen(geom.midPoint.x, geom.midPoint.y);
    const boxW = Math.max(120, 140 * zoom);
    const boxH = Math.max(32, 36 * zoom);
    textOverlay.style.left = (scr.x - boxW / 2) + 'px';
    textOverlay.style.top = (scr.y - boxH / 2) + 'px';
    textOverlay.style.width = boxW + 'px';
    textOverlay.style.height = boxH + 'px';
    textOverlay.style.textAlign = 'center';
    textOverlay.style.fontSize = Math.max(12, ((el.fontSize || 14) - 2) * zoom) + 'px';
    textOverlay.style.color = '#f3f3f3';
    textOverlay.value = el.label || '';
  } else if (el.type === 'text') {
    const scr = worldToScreen(el.x, el.y);
    textOverlay.style.left = (scr.x - 6) + 'px';
    textOverlay.style.top = (scr.y - 6) + 'px';
    textOverlay.style.width = Math.max(180, 240 * zoom) + 'px';
    textOverlay.style.height = Math.max(38, 60 * zoom) + 'px';
    textOverlay.style.textAlign = 'left';
    textOverlay.style.fontSize = Math.max(12, (el.fontSize || 16) * zoom) + 'px';
    textOverlay.style.color = '#f3f3f3';
    textOverlay.value = el.text || '';
  } else {
    const b = getElementBounds(el);
    const scr = worldToScreen(b.x, b.y);
    textOverlay.style.left = scr.x + 'px';
    textOverlay.style.top = scr.y + 'px';
    textOverlay.style.width = Math.max(90, b.w * zoom) + 'px';
    textOverlay.style.height = Math.max(46, b.h * zoom) + 'px';
    textOverlay.style.textAlign = el.textAlign || 'center';
    textOverlay.style.fontSize = Math.max(12, (el.fontSize || 16) * zoom) + 'px';
    textOverlay.style.color = el.type === 'sticky' ? '#18181b' : '#f3f3f3';
    textOverlay.value = el.text || '';
  }

  textOverlay.style.display = 'block';
  render();
  setTimeout(() => {
    textOverlay.focus();
    textOverlay.select();
  }, 10);
}

function commitTextEdit() {
  if (!editingTarget) return;
  const { id, kind } = editingTarget;
  const el = state.elements.find(x => x.id === id);
  const val = textOverlay.value.trim();
  editingTarget = null;
  textOverlay.style.display = 'none';

  if (el) {
    if (kind === 'arrowLabel') {
      el.label = val;
    } else if (el.type === 'text' && !val) {
      removeElementsByIds([el.id]);
    } else {
      el.text = val;
      autoAdjustShapeHeight(el);
    }
    pushHistory();
  }
  syncInspectorUI();
  render();
}

textOverlay.addEventListener('blur', commitTextEdit);
textOverlay.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey || editingTarget?.kind === 'arrowLabel'))) {
    e.preventDefault();
    commitTextEdit();
  }
});

// --- Zoom & Pan ---
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (editingTarget) commitTextEdit();

  const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
  const newZoom = Math.max(0.2, Math.min(4, state.camera.zoom * zoomFactor));
  const mouseX = e.clientX;
  const mouseY = e.clientY;

  state.camera.x = mouseX - (mouseX - state.camera.x) * (newZoom / state.camera.zoom);
  state.camera.y = mouseY - (mouseY - state.camera.y) * (newZoom / state.camera.zoom);
  state.camera.zoom = newZoom;

  updateZoomLabel();
  saveToLocal();
  render();
}, { passive: false });

function setZoom(targetZoom) {
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const clamped = Math.max(0.2, Math.min(4, targetZoom));
  state.camera.x = cx - (cx - state.camera.x) * (clamped / state.camera.zoom);
  state.camera.y = cy - (cy - state.camera.y) * (clamped / state.camera.zoom);
  state.camera.zoom = clamped;
  updateZoomLabel();
  saveToLocal();
  render();
}

function updateZoomLabel() {
  document.getElementById('btnZoomReset').textContent = Math.round(state.camera.zoom * 100) + '%';
}

function fitToScreen() {
  if (!state.elements.length) {
    state.camera = { x: 0, y: 0, zoom: 1 };
    updateZoomLabel();
    render();
    return;
  }
  const gb = getGroupBounds(state.elements);
  const contentW = Math.max(100, gb.w);
  const contentH = Math.max(100, gb.h);
  const pad = 90;
  const zoom = Math.max(0.25, Math.min(1.5, Math.min(
    (window.innerWidth - pad * 2) / contentW,
    (window.innerHeight - pad * 2) / contentH
  )));
  state.camera.zoom = zoom;
  state.camera.x = (window.innerWidth - contentW * zoom) / 2 - gb.x * zoom;
  state.camera.y = (window.innerHeight - contentH * zoom) / 2 - gb.y * zoom;
  updateZoomLabel();
  saveToLocal();
  render();
}

// --- Toolbar & Keyboard Shortcuts ---
function setTool(toolName) {
  state.tool = toolName;
  hoveredSnap = null;
  hoveredElementId = null;
  document.querySelectorAll('#toolDock .tool-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tool === toolName);
  });
  canvas.style.cursor = toolName === 'hand' ? 'grab' : (toolName === 'select' ? 'default' : 'crosshair');
  syncInspectorUI();
  render();
}

document.querySelectorAll('#toolDock .tool-btn').forEach(btn => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

window.addEventListener('keydown', (e) => {
  if (editingTarget) return;
  const tag = document.activeElement ? document.activeElement.tagName : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  if (e.code === 'Space' && !spacePressed) {
    spacePressed = true;
    canvas.style.cursor = 'grab';
    return;
  }

  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (ctrl && key === 'a') {
    e.preventDefault();
    state.selectedIds = state.elements.map(el => el.id);
    syncInspectorUI();
    render();
    return;
  }

  if (ctrl && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (ctrl && key === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (ctrl && key === 'g') {
    e.preventDefault();
    if (e.shiftKey) ungroupSelected();
    else groupSelected();
    return;
  }
  if (ctrl && key === 'c') {
    e.preventDefault();
    copySelectionToInternalClipboard();
    return;
  }
  if (ctrl && key === 'v') {
    e.preventDefault();
    pasteFromInternalClipboard();
    return;
  }
  if (ctrl && key === 'd') {
    e.preventDefault();
    duplicateSelected();
    return;
  }

  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.selectedIds.length > 0) {
      e.preventDefault();
      deleteSelected();
    }
    return;
  }

  const keyMap = {
    v: 'select', h: 'hand', p: 'pen', a: 'arrow',
    l: 'line', r: 'rect', d: 'diamond', o: 'ellipse',
    t: 'text', s: 'sticky', e: 'eraser'
  };
  if (keyMap[key] && !ctrl) {
    setTool(keyMap[key]);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    spacePressed = false;
    canvas.style.cursor = state.tool === 'hand' ? 'grab' : (state.tool === 'select' ? 'default' : 'crosshair');
  }
});

// --- Inspector UI & Property Updates ---
function buildSwatches() {
  const grid = document.getElementById('swatchGrid');
  grid.innerHTML = PALETTE.map(hex =>
    `<div class="swatch ${hex === state.style.color ? 'active' : ''}" data-color="${hex}" style="background:${hex};"></div>`
  ).join('');

  grid.querySelectorAll('.swatch').forEach(sw => {
    sw.addEventListener('click', () => applyColor(sw.dataset.color));
  });
}

function applyColor(hex) {
  state.style.color = hex;
  document.getElementById('customColorPicker').value = hex;
  document.querySelectorAll('.swatch').forEach(s => {
    s.classList.toggle('active', s.dataset.color.toLowerCase() === hex.toLowerCase());
  });
  const selected = getSelectedElements().filter(el => !el.locked);
  if (selected.length > 0) {
    selected.forEach(el => { el.color = hex; });
    pushHistory();
    render();
  }
}

document.getElementById('customColorPicker').addEventListener('input', (e) => applyColor(e.target.value));

// Venn / Intersection controls (1A)
function getActiveIntersectionPair() {
  const selectedShapes = getSelectedElements().filter(isBooleanShape);
  if (selectedShapes.length === 2) {
    const [a, b] = selectedShapes;
    let existing = state.intersections.find(it =>
      (it.aId === a.id && it.bId === b.id) || (it.aId === b.id && it.bId === a.id)
    );
    return { a, b, existing };
  }
  if (selectedShapes.length === 1) {
    const s = selectedShapes[0];
    const existing = state.intersections.find(it => it.aId === s.id || it.bId === s.id);
    if (existing) {
      const a = state.elements.find(e => e.id === existing.aId);
      const b = state.elements.find(e => e.id === existing.bId);
      if (a && b) return { a, b, existing };
    }
  }
  return null;
}

function bindSegmentGroup(groupId, dataAttr, callback) {
  const group = document.getElementById(groupId);
  group.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      group.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      callback(btn.dataset[dataAttr]);
    });
  });
}

bindSegmentGroup('vennModeGroup', 'vmode', (mode) => {
  const pair = getActiveIntersectionPair();
  if (!pair) return;
  if (mode === 'none') {
    if (pair.existing) {
      state.intersections = state.intersections.filter(it => it.id !== pair.existing.id);
    }
  } else {
    const color = document.getElementById('vennColorPicker').value || state.style.color;
    if (pair.existing) {
      pair.existing.mode = mode;
      pair.existing.color = color;
    } else {
      state.intersections.push({
        id: 'venn_' + uid(),
        aId: pair.a.id,
        bId: pair.b.id,
        mode,
        color
      });
    }
  }
  pushHistory();
  syncInspectorUI();
  render();
});

document.getElementById('vennColorPicker').addEventListener('input', (e) => {
  const pair = getActiveIntersectionPair();
  if (!pair) return;
  if (pair.existing) {
    pair.existing.color = e.target.value;
    saveToLocal();
    render();
  }
});

document.getElementById('vennColorPicker').addEventListener('change', () => pushHistory());

// Pinned text inside shape controls (with 8A auto-grow)
const shapeTextInput = document.getElementById('shapeTextInput');
shapeTextInput.addEventListener('input', (e) => {
  const sel = getSingleSelected();
  if (sel && !sel.locked && isConnectableShape(sel)) {
    sel.text = e.target.value;
    autoAdjustShapeHeight(sel);
    saveToLocal();
    render();
  }
});

shapeTextInput.addEventListener('blur', () => {
  if (getSingleSelected()) pushHistory();
});

document.getElementById('btnEditShapeText').addEventListener('click', () => {
  const sel = getSingleSelected();
  if (sel && !sel.locked && isConnectableShape(sel)) openTextEditor(sel, 'element');
});

bindSegmentGroup('textAlignGroup', 'align', (val) => {
  state.style.textAlign = val;
  const selected = getSelectedElements().filter(el => !el.locked && isConnectableShape(el));
  if (selected.length > 0) {
    selected.forEach(el => { el.textAlign = val; });
    pushHistory();
    render();
  }
});

bindSegmentGroup('fillStyleGroup', 'fill', (val) => {
  state.style.fillStyle = val;
  const selected = getSelectedElements().filter(el => !el.locked);
  if (selected.length > 0) {
    selected.forEach(el => { el.fillStyle = val; });
    pushHistory();
    render();
  }
});

bindSegmentGroup('strokeWidthGroup', 'width', (val) => {
  const num = parseFloat(val);
  state.style.strokeWidth = num;
  document.getElementById('strokeValLabel').textContent = num + ' px';
  const selected = getSelectedElements().filter(el => !el.locked);
  if (selected.length > 0) {
    selected.forEach(el => { el.strokeWidth = num; });
    pushHistory();
    render();
  }
});

bindSegmentGroup('strokeDashGroup', 'dash', (val) => {
  state.style.strokeDash = val;
  const selected = getSelectedElements().filter(el => !el.locked);
  if (selected.length > 0) {
    selected.forEach(el => { el.strokeDash = val; });
    pushHistory();
    render();
  }
});

bindSegmentGroup('arrowHeadGroup', 'head', (val) => {
  state.style.arrowHead = val;
  const selected = getSelectedElements().filter(el => !el.locked && el.type === 'arrow');
  if (selected.length > 0) {
    selected.forEach(el => { el.arrowHead = val; });
    pushHistory();
    render();
  }
});

bindSegmentGroup('arrowCurveGroup', 'curve', (val) => {
  state.style.arrowCurve = val;
  const selected = getSelectedElements().filter(el => !el.locked && el.type === 'arrow');
  if (selected.length > 0) {
    selected.forEach(el => { el.arrowCurve = val; });
    pushHistory();
    render();
  }
});

document.getElementById('btnResetBend').addEventListener('click', () => {
  const selected = getSelectedElements().filter(el => !el.locked && el.type === 'arrow');
  if (selected.length > 0) {
    selected.forEach(el => { el.curveOffset = { x: 0, y: 0 }; });
    pushHistory();
    render();
  }
});

bindSegmentGroup('fontSizeGroup', 'size', (val) => {
  const num = parseInt(val, 10);
  state.style.fontSize = num;
  const selected = getSelectedElements().filter(el => !el.locked);
  if (selected.length > 0) {
    selected.forEach(el => {
      el.fontSize = num;
      autoAdjustShapeHeight(el);
    });
    pushHistory();
    render();
  }
});

function syncInspectorUI() {
  const selected = getSelectedElements();
  const single = selected.length === 1 ? selected[0] : null;
  const activeColor = single ? single.color : state.style.color;
  document.querySelectorAll('.swatch').forEach(s => {
    s.classList.toggle('active', s.dataset.color.toLowerCase() === activeColor.toLowerCase());
  });

  // Venn section
  const vennPair = getActiveIntersectionPair();
  document.getElementById('vennSection').style.display = vennPair ? 'flex' : 'none';
  if (vennPair) {
    const curMode = vennPair.existing ? vennPair.existing.mode : 'none';
    const curColor = vennPair.existing ? vennPair.existing.color : state.style.color;
    document.getElementById('vennColorPicker').value = curColor;
    document.querySelectorAll('#vennModeGroup .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.vmode === curMode);
    });
  }

  // Pinned shape text
  const isShape = single && isConnectableShape(single);
  document.getElementById('shapeTextSection').style.display = isShape ? 'flex' : 'none';
  if (isShape) {
    if (document.activeElement !== shapeTextInput) {
      shapeTextInput.value = single.text || '';
    }
    shapeTextInput.disabled = !!single.locked;
    const curAlign = single.textAlign || 'center';
    document.querySelectorAll('#textAlignGroup .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.align === curAlign);
    });
  }

  // Arrow controls
  const hasArrow = selected.some(el => el.type === 'arrow') || (selected.length === 0 && state.tool === 'arrow');
  document.getElementById('arrowSection').style.display = hasArrow ? 'flex' : 'none';
  if (single && single.type === 'arrow') {
    const curCurve = single.arrowCurve || 'smooth';
    const curHead = single.arrowHead || 'end';
    document.querySelectorAll('#arrowCurveGroup .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.curve === curCurve);
    });
    document.querySelectorAll('#arrowHeadGroup .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.head === curHead);
    });
  }

  // Selection actions, Lock & Group
  document.getElementById('selectionActions').style.display = selected.length > 0 ? 'flex' : 'none';
  if (selected.length > 0) {
    document.getElementById('selectionCountLabel').textContent =
      selected.length === 1 ? 'Объект (1)' : `Выделено (${selected.length})`;

    const allLocked = selected.every(el => el.locked);
    const lockBtn = document.getElementById('btnToggleLock');
    lockBtn.textContent = allLocked ? 'Разблок.' : 'Замок';
    lockBtn.classList.toggle('active-pill', allLocked);

    const hasGroup = selected.some(el => el.groupId);
    const canGroup = selected.length >= 2;
    document.getElementById('groupRow').style.display = (canGroup || hasGroup) ? 'flex' : 'none';
    document.getElementById('btnGroup').style.display = canGroup ? 'inline-flex' : 'none';
    document.getElementById('btnUngroup').style.display = hasGroup ? 'inline-flex' : 'none';
  }
}

// --- Group, Lock, Clipboard & Selection Operations ---
function groupSelected() {
  if (state.selectedIds.length < 2) return;
  const gid = 'grp_' + uid();
  for (const el of getSelectedElements()) {
    el.groupId = gid;
  }
  pushHistory();
  syncInspectorUI();
  showToast('Объекты объединены в группу');
  render();
}

function ungroupSelected() {
  let changed = false;
  for (const el of getSelectedElements()) {
    if (el.groupId) {
      delete el.groupId;
      changed = true;
    }
  }
  if (changed) {
    pushHistory();
    syncInspectorUI();
    showToast('Группа расформирована');
    render();
  }
}

document.getElementById('btnGroup').addEventListener('click', groupSelected);
document.getElementById('btnUngroup').addEventListener('click', ungroupSelected);

document.getElementById('btnToggleLock').addEventListener('click', () => {
  const selected = getSelectedElements();
  if (!selected.length) return;
  const targetLock = !selected.every(el => el.locked);
  selected.forEach(el => { el.locked = targetLock; });
  pushHistory();
  syncInspectorUI();
  showToast(targetLock ? 'Объект заблокирован' : 'Блокировка снята');
  render();
});

function copySelectionToInternalClipboard() {
  const selected = getSelectedElements();
  if (!selected.length) return;
  clipboardElements = JSON.parse(JSON.stringify(selected));
  showToast(`Скопировано объектов: ${clipboardElements.length}`);
}

function pasteFromInternalClipboard() {
  if (!clipboardElements.length) return;
  const gb = getGroupBounds(clipboardElements);
  const offsetX = lastMouseWorld.x - (gb.x + gb.w / 2);
  const offsetY = lastMouseWorld.y - (gb.y + gb.h / 2);

  const idMap = new Map();
  const groupMap = new Map();
  const clones = JSON.parse(JSON.stringify(clipboardElements));

  for (const c of clones) {
    const oldId = c.id;
    c.id = uid();
    idMap.set(oldId, c.id);
    c.locked = false;
    if (c.groupId) {
      if (!groupMap.has(c.groupId)) groupMap.set(c.groupId, 'grp_' + uid());
      c.groupId = groupMap.get(c.groupId);
    }
  }

  for (const c of clones) {
    if (c.type === 'pen') {
      c.points = c.points.map(p => ({ x: p.x + offsetX, y: p.y + offsetY }));
    } else if (c.type === 'line' || c.type === 'arrow') {
      c.x += offsetX; c.y += offsetY; c.x2 += offsetX; c.y2 += offsetY;
      if (c.type === 'arrow') {
        c.startBinding = (c.startBinding && idMap.has(c.startBinding.elementId))
          ? { elementId: idMap.get(c.startBinding.elementId), side: c.startBinding.side }
          : null;
        c.endBinding = (c.endBinding && idMap.has(c.endBinding.elementId))
          ? { elementId: idMap.get(c.endBinding.elementId), side: c.endBinding.side }
          : null;
      }
    } else {
      c.x += offsetX; c.y += offsetY;
    }
    state.elements.push(c);
  }

  state.selectedIds = clones.map(c => c.id);
  pushHistory();
  syncInspectorUI();
  render();
}

function deleteSelected() {
  const deletableIds = getSelectedElements().filter(el => !el.locked).map(el => el.id);
  if (!deletableIds.length) {
    showToast('Заблокированные объекты нельзя удалить');
    return;
  }
  removeElementsByIds(deletableIds);
  pushHistory();
  syncInspectorUI();
  render();
}

function duplicateSelected() {
  const selected = getSelectedElements();
  if (!selected.length) return;
  clipboardElements = JSON.parse(JSON.stringify(selected));
  const gb = getGroupBounds(clipboardElements);
  const prevMouse = { ...lastMouseWorld };
  lastMouseWorld = { x: gb.x + gb.w / 2 + 28, y: gb.y + gb.h / 2 + 28 };
  pasteFromInternalClipboard();
  lastMouseWorld = prevMouse;
}

document.getElementById('btnDeleteSel').addEventListener('click', deleteSelected);
document.getElementById('btnDuplicate').addEventListener('click', duplicateSelected);

document.getElementById('btnBringFront').addEventListener('click', () => {
  const selSet = new Set(state.selectedIds);
  const rest = state.elements.filter(e => !selSet.has(e.id));
  const moved = state.elements.filter(e => selSet.has(e.id));
  state.elements = [...rest, ...moved];
  pushHistory();
  render();
});

document.getElementById('btnSendBack').addEventListener('click', () => {
  const selSet = new Set(state.selectedIds);
  const rest = state.elements.filter(e => !selSet.has(e.id));
  const moved = state.elements.filter(e => selSet.has(e.id));
  state.elements = [...moved, ...rest];
  pushHistory();
  render();
});

// --- Top & Bottom Bar Buttons ---
document.getElementById('btnUndo').addEventListener('click', undo);
document.getElementById('btnRedo').addEventListener('click', redo);
document.getElementById('btnZoomIn').addEventListener('click', () => setZoom(state.camera.zoom * 1.15));
document.getElementById('btnZoomOut').addEventListener('click', () => setZoom(state.camera.zoom / 1.15));
document.getElementById('btnZoomReset').addEventListener('click', () => setZoom(1));
document.getElementById('btnFitScreen').addEventListener('click', fitToScreen);

document.getElementById('btnClear').addEventListener('click', () => {
  if (!state.elements.length) return;
  if (!confirm('Очистить весь холст?')) return;
  state.elements = [];
  state.intersections = [];
  state.selectedIds = [];
  pushHistory();
  syncInspectorUI();
  render();
});

document.getElementById('btnExportPng').addEventListener('click', () => {
  const snap = renderSnapshotCanvas();
  if (!snap) return showToast('Холст пустой — нечего сохранять');
  const a = document.createElement('a');
  a.href = snap.toDataURL('image/png');
  a.download = 'canvas-scheme.png';
  a.click();
});

document.getElementById('btnCopyPng').addEventListener('click', () => {
  const snap = renderSnapshotCanvas();
  if (!snap) return showToast('Холст пустой — нечего копировать');
  snap.toBlob(async (blob) => {
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showToast('PNG скопирован в буфер (вставляй по Ctrl+V)');
    } catch (err) {
      showToast('Браузер ограничил буфер — используй кнопку PNG');
    }
  }, 'image/png');
});

document.getElementById('btnExportJson').addEventListener('click', () => {
  const payload = { app: 'Canvas', elements: state.elements, intersections: state.intersections };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'canvas-board.json';
  a.click();
});

document.getElementById('fileImportJson').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (data && Array.isArray(data.elements)) {
        state.elements = data.elements;
        state.intersections = Array.isArray(data.intersections) ? data.intersections : [];
        state.selectedIds = [];
        pushHistory();
        syncInspectorUI();
        fitToScreen();
      }
    } catch (err) {
      alert('Не удалось прочитать JSON-файл.');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

init();
