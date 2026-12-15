function render() {
  const w = window.innerWidth;
  const h = window.innerHeight;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#1e1e1e';
  ctx.fillRect(0, 0, w, h);

  drawDotGrid(w, h);

  ctx.save();
  ctx.translate(state.camera.x, state.camera.y);
  ctx.scale(state.camera.zoom, state.camera.zoom);

  renderSceneContent(ctx, true);

  ctx.restore();
}

function renderSceneContent(targetCtx, interactive = true) {
  // 1. Base elements
  for (const el of state.elements) {
    const hideInner = interactive && editingTarget && editingTarget.id === el.id && editingTarget.kind === 'element';
    if (hideInner && el.type === 'text') continue;
    drawElement(targetCtx, el, hideInner);
  }

  // 2. Boolean / Venn intersection fills (1A)
  for (const inter of state.intersections) {
    drawIntersectionZone(targetCtx, inter);
  }

  // 3. Re-draw strokes & inner text of shapes participating in intersections so outlines stay crisp on top
  const intersectedIds = new Set();
  for (const inter of state.intersections) {
    if (inter.mode && inter.mode !== 'none') {
      intersectedIds.add(inter.aId);
      intersectedIds.add(inter.bId);
    }
  }
  if (intersectedIds.size > 0) {
    for (const el of state.elements) {
      if (!intersectedIds.has(el.id)) continue;
      const hideInner = interactive && editingTarget && editingTarget.id === el.id && editingTarget.kind === 'element';
      drawElementOutlineAndTextOnly(targetCtx, el, hideInner);
    }
  }

  if (!interactive) return;

  if (draftEl) {
    drawElement(targetCtx, draftEl, false);
  }

  // Smart alignment guides (3A)
  if (activeSnapGuides.length > 0) {
    drawSnapGuides(targetCtx);
  }

  // Magnetic ports for arrows
  const showPorts = state.tool === 'arrow' || (isDragging && (dragMode === 'arrowStart' || dragMode === 'arrowEnd'));
  if (showPorts) {
    for (const el of state.elements) {
      if (!isConnectableShape(el)) continue;
      if (el.id === hoveredElementId || (hoveredSnap && hoveredSnap.elementId === el.id)) {
        drawShapePorts(targetCtx, el, hoveredSnap);
      }
    }
  }

  // Marquee selection box (2A)
  if (isMarquee) {
    const mx = Math.min(marqueeStart.x, marqueeEnd.x);
    const my = Math.min(marqueeStart.y, marqueeEnd.y);
    const mw = Math.abs(marqueeEnd.x - marqueeStart.x);
    const mh = Math.abs(marqueeEnd.y - marqueeStart.y);
    const inv = 1 / state.camera.zoom;
    targetCtx.save();
    targetCtx.fillStyle = 'rgba(13, 153, 255, 0.12)';
    targetCtx.strokeStyle = '#0d99ff';
    targetCtx.lineWidth = 1.2 * inv;
    targetCtx.setLineDash([4 * inv, 3 * inv]);
    targetCtx.fillRect(mx, my, mw, mh);
    targetCtx.strokeRect(mx, my, mw, mh);
    targetCtx.restore();
  }

  // Selection overlays
  const selectedEls = getSelectedElements();
  if (selectedEls.length > 0 && !editingTarget) {
    drawSelectionOverlays(targetCtx, selectedEls);
  }
}

function drawIntersectionZone(targetCtx, inter) {
  if (!inter || !inter.mode || inter.mode === 'none') return;
  const elA = state.elements.find(e => e.id === inter.aId);
  const elB = state.elements.find(e => e.id === inter.bId);
  if (!elA || !elB || !isBooleanShape(elA) || !isBooleanShape(elB)) return;

  const bA = getShapeBounds(elA);
  const bB = getShapeBounds(elB);
  const minX = Math.floor(Math.min(bA.x, bB.x) - 10);
  const minY = Math.floor(Math.min(bA.y, bB.y) - 10);
  const maxX = Math.ceil(Math.max(bA.x + bA.w, bB.x + bB.w) + 10);
  const maxY = Math.ceil(Math.max(bA.y + bA.h, bB.y + bB.h) + 10);
  const w = Math.max(4, maxX - minX);
  const h = Math.max(4, maxY - minY);

  const fillCol = hexToRgba(inter.color || '#0d99ff', 0.45);

  if (inter.mode === 'inner') {
    targetCtx.save();
    buildShapePath(targetCtx, elA);
    targetCtx.clip();
    targetCtx.fillStyle = fillCol;
    buildShapePath(targetCtx, elB);
    targetCtx.fill();
    targetCtx.restore();
    return;
  }

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ox = off.getContext('2d');
  ox.translate(-minX, -minY);

  if (inter.mode === 'left') {
    ox.fillStyle = fillCol;
    buildShapePath(ox, elA);
    ox.fill();
    ox.globalCompositeOperation = 'destination-out';
    ox.fillStyle = '#000';
    buildShapePath(ox, elB);
    ox.fill();
  } else if (inter.mode === 'right') {
    ox.fillStyle = fillCol;
    buildShapePath(ox, elB);
    ox.fill();
    ox.globalCompositeOperation = 'destination-out';
    ox.fillStyle = '#000';
    buildShapePath(ox, elA);
    ox.fill();
  } else if (inter.mode === 'xor') {
    ox.fillStyle = fillCol;
    buildShapePath(ox, elA);
    ox.fill();
    ox.globalCompositeOperation = 'xor';
    buildShapePath(ox, elB);
    ox.fill();
  }

  targetCtx.drawImage(off, minX, minY);
}

function drawElementOutlineAndTextOnly(targetCtx, el, hideInnerText) {
  targetCtx.save();
  applyStrokeStyle(targetCtx, el);
  buildShapePath(targetCtx, el);
  targetCtx.stroke();
  const b = getShapeBounds(el);
  if (el.text && !hideInnerText) {
    if (el.type === 'rect') drawCenteredText(targetCtx, el, b.x, b.y, b.w, b.h, 12);
    else if (el.type === 'ellipse') drawCenteredText(targetCtx, el, b.x + b.w * 0.14, b.y + b.h * 0.14, b.w * 0.72, b.h * 0.72, 6);
    else if (el.type === 'diamond') drawCenteredText(targetCtx, el, b.x + b.w * 0.2, b.y + b.h * 0.2, b.w * 0.6, b.h * 0.6, 6);
  }
  targetCtx.restore();
}

function drawSnapGuides(targetCtx) {
  const inv = 1 / state.camera.zoom;
  const span = 5000;
  targetCtx.save();
  targetCtx.strokeStyle = '#f24822';
  targetCtx.lineWidth = 1.1 * inv;
  targetCtx.setLineDash([4 * inv, 3 * inv]);
  for (const g of activeSnapGuides) {
    targetCtx.beginPath();
    if (g.type === 'v') {
      targetCtx.moveTo(g.pos, -span);
      targetCtx.lineTo(g.pos, span);
    } else {
      targetCtx.moveTo(-span, g.pos);
      targetCtx.lineTo(span, g.pos);
    }
    targetCtx.stroke();
  }
  targetCtx.restore();
}

function drawDotGrid(w, h) {
  const zoom = state.camera.zoom;
  let step = 24 * zoom;
  while (step < 14) step *= 2;
  while (step > 48) step /= 2;

  const offsetX = ((state.camera.x % step) + step) % step;
  const offsetY = ((state.camera.y % step) + step) % step;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  const dotSize = Math.max(1, Math.min(2, zoom * 1.2));

  for (let x = offsetX; x < w; x += step) {
    for (let y = offsetY; y < h; y += step) {
      ctx.fillRect(x, y, dotSize, dotSize);
    }
  }
}

function drawShapePorts(targetCtx, el, activeSnap) {
  const ports = getShapePorts(el);
  const inv = 1 / state.camera.zoom;
  for (const p of ports) {
    const isSnapped = activeSnap && activeSnap.elementId === el.id && activeSnap.side === p.side;
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.arc(p.x, p.y, (isSnapped ? 6.5 : 4.5) * inv, 0, Math.PI * 2);
    targetCtx.fillStyle = isSnapped ? '#0d99ff' : '#2c2c2c';
    targetCtx.fill();
    targetCtx.lineWidth = 2 * inv;
    targetCtx.strokeStyle = isSnapped ? '#ffffff' : '#0d99ff';
    targetCtx.stroke();
    targetCtx.restore();
  }
}

function hexToRgba(hex, alpha) {
  let c = (hex || '#0d99ff').replace('#', '');
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  const num = parseInt(c, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyStrokeStyle(targetCtx, el) {
  targetCtx.strokeStyle = el.color;
  targetCtx.lineWidth = el.strokeWidth || 2.5;
  targetCtx.lineCap = 'round';
  targetCtx.lineJoin = 'round';
  const w = el.strokeWidth || 2.5;
  if (el.strokeDash === 'dashed') targetCtx.setLineDash([w * 3.2, w * 2.4]);
  else if (el.strokeDash === 'dotted') targetCtx.setLineDash([1, w * 2.2]);
  else targetCtx.setLineDash([]);
}

function drawElement(targetCtx, el, hideInnerText = false) {
  targetCtx.save();

  if (el.type === 'pen') {
    if (!el.points || el.points.length < 2) { targetCtx.restore(); return; }
    applyStrokeStyle(targetCtx, el);
    targetCtx.beginPath();
    targetCtx.moveTo(el.points[0].x, el.points[0].y);
    for (let i = 1; i < el.points.length - 1; i++) {
      const xc = (el.points[i].x + el.points[i + 1].x) / 2;
      const yc = (el.points[i].y + el.points[i + 1].y) / 2;
      targetCtx.quadraticCurveTo(el.points[i].x, el.points[i].y, xc, yc);
    }
    const last = el.points[el.points.length - 1];
    targetCtx.lineTo(last.x, last.y);
    targetCtx.stroke();
  }

  else if (el.type === 'rect') {
    const b = getShapeBounds(el);
    applyStrokeStyle(targetCtx, el);
    buildShapePath(targetCtx, el);
    fillShape(targetCtx, el);
    targetCtx.stroke();
    if (el.text && !hideInnerText) drawCenteredText(targetCtx, el, b.x, b.y, b.w, b.h, 12);
  }

  else if (el.type === 'ellipse') {
    const b = getShapeBounds(el);
    applyStrokeStyle(targetCtx, el);
    buildShapePath(targetCtx, el);
    fillShape(targetCtx, el);
    targetCtx.stroke();
    if (el.text && !hideInnerText) drawCenteredText(targetCtx, el, b.x + b.w * 0.14, b.y + b.h * 0.14, b.w * 0.72, b.h * 0.72, 6);
  }

  else if (el.type === 'diamond') {
    const b = getShapeBounds(el);
    applyStrokeStyle(targetCtx, el);
    buildShapePath(targetCtx, el);
    fillShape(targetCtx, el);
    targetCtx.stroke();
    if (el.text && !hideInnerText) drawCenteredText(targetCtx, el, b.x + b.w * 0.2, b.y + b.h * 0.2, b.w * 0.6, b.h * 0.6, 6);
  }

  else if (el.type === 'sticky') {
    const b = getShapeBounds(el);
    targetCtx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    targetCtx.shadowBlur = 14;
    targetCtx.shadowOffsetY = 6;
    targetCtx.fillStyle = el.color === '#f3f3f3' ? '#ffcd29' : el.color;
    buildShapePath(targetCtx, el);
    targetCtx.fill();
    targetCtx.shadowColor = 'transparent';
    if (el.text && !hideInnerText) {
      drawCenteredText(targetCtx, { ...el, color: '#18181b' }, b.x, b.y, b.w, b.h, 14);
    }
  }

  else if (el.type === 'line') {
    applyStrokeStyle(targetCtx, el);
    targetCtx.beginPath();
    targetCtx.moveTo(el.x, el.y);
    targetCtx.lineTo(el.x2, el.y2);
    targetCtx.stroke();
  }

  else if (el.type === 'arrow') {
    const geom = computeBezierGeometry(el);
    applyStrokeStyle(targetCtx, el);
    targetCtx.beginPath();
    if (geom.mode === 'straight') {
      targetCtx.moveTo(geom.x1, geom.y1);
      targetCtx.lineTo(geom.x2, geom.y2);
    } else if (geom.mode === 'elbow') {
      drawRoundedPolyline(targetCtx, geom.pts, 12);
    } else {
      targetCtx.moveTo(geom.x1, geom.y1);
      targetCtx.bezierCurveTo(geom.cp1.x, geom.cp1.y, geom.cp2.x, geom.cp2.y, geom.x2, geom.y2);
    }
    targetCtx.stroke();

    targetCtx.setLineDash([]);
    const headLen = Math.max(10, (el.strokeWidth || 2.5) * 4.2);
    const headMode = el.arrowHead || 'end';
    if (headMode === 'end' || headMode === 'both') {
      drawArrowHead(targetCtx, geom.x2, geom.y2, geom.endAngle, headLen, el.color);
    }
    if (headMode === 'both') {
      drawArrowHead(targetCtx, geom.x1, geom.y1, geom.startAngle, headLen, el.color);
    }

    // Arrow pill badge label (4A)
    const hideLabel = editingTarget && editingTarget.id === el.id && editingTarget.kind === 'arrowLabel';
    if (el.label && !hideLabel) {
      drawArrowLabelBadge(targetCtx, el, geom.midPoint);
    }
  }

  else if (el.type === 'text') {
    drawFreeText(targetCtx, el);
  }

  targetCtx.restore();
}

function drawArrowLabelBadge(targetCtx, el, mid) {
  const size = Math.max(12, (el.fontSize || 14) - 2);
  targetCtx.save();
  targetCtx.font = `600 ${size}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
  const lines = String(el.label).split('\n');
  let maxW = 12;
  for (const l of lines) maxW = Math.max(maxW, targetCtx.measureText(l).width);
  const lineH = size * 1.3;
  const padX = 10;
  const padY = 6;
  const bh = lines.length * lineH + padY * 2;
  const bw = Math.max(bh, maxW + padX * 2);

  targetCtx.fillStyle = '#1e1e1e';
  targetCtx.strokeStyle = el.color;
  targetCtx.lineWidth = 1.6;
  targetCtx.beginPath();
  targetCtx.roundRect(mid.x - bw / 2, mid.y - bh / 2, bw, bh, bh / 2);
  targetCtx.fill();
  targetCtx.stroke();

  targetCtx.fillStyle = '#f3f3f3';
  targetCtx.textAlign = 'center';
  targetCtx.textBaseline = 'middle';
  const startY = mid.y - ((lines.length - 1) * lineH) / 2;
  lines.forEach((l, i) => targetCtx.fillText(l, mid.x, startY + i * lineH));
  targetCtx.restore();
}

function drawRoundedPolyline(targetCtx, pts, radius) {
  if (!pts || pts.length < 2) return;
  targetCtx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (d1 < 0.1 || d2 < 0.1) continue;
    const r = Math.min(radius, d1 / 2, d2 / 2);
    const sx = p1.x - ((p1.x - p0.x) / d1) * r;
    const sy = p1.y - ((p1.y - p0.y) / d1) * r;
    const ex = p1.x + ((p2.x - p1.x) / d2) * r;
    const ey = p1.y + ((p2.y - p1.y) / d2) * r;
    targetCtx.lineTo(sx, sy);
    targetCtx.quadraticCurveTo(p1.x, p1.y, ex, ey);
  }
  const last = pts[pts.length - 1];
  targetCtx.lineTo(last.x, last.y);
}

function fillShape(targetCtx, el) {
  const mode = el.fillStyle || 'soft';
  if (mode === 'none') return;
  targetCtx.fillStyle = mode === 'solid' ? el.color : hexToRgba(el.color, 0.16);
  targetCtx.fill();
}

function drawArrowHead(targetCtx, tipX, tipY, angle, len, color) {
  targetCtx.save();
  targetCtx.fillStyle = color;
  targetCtx.strokeStyle = color;
  targetCtx.lineWidth = 1.5;
  targetCtx.beginPath();
  targetCtx.moveTo(tipX, tipY);
  targetCtx.lineTo(tipX - len * Math.cos(angle - Math.PI / 6.5), tipY - len * Math.sin(angle - Math.PI / 6.5));
  targetCtx.lineTo(tipX - len * 0.78 * Math.cos(angle), tipY - len * 0.78 * Math.sin(angle));
  targetCtx.lineTo(tipX - len * Math.cos(angle + Math.PI / 6.5), tipY - len * Math.sin(angle + Math.PI / 6.5));
  targetCtx.closePath();
  targetCtx.fill();
  targetCtx.stroke();
  targetCtx.restore();
}

function drawCenteredText(targetCtx, el, x, y, w, h, pad = 10) {
  const size = el.fontSize || 16;
  const align = el.textAlign || 'center';
  targetCtx.font = `500 ${size}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
  targetCtx.fillStyle = (el.fillStyle === 'solid' && el.type !== 'sticky')
    ? getContrastText(el.color)
    : (el.type === 'sticky' ? '#18181b' : '#f3f3f3');

  const innerW = Math.max(20, w - pad * 2);
  const lines = wrapLines(el.text, innerW);
  const lineHeight = size * 1.32;
  const totalH = lines.length * lineHeight;

  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.rect(x + 2, y + 2, Math.max(4, w - 4), Math.max(4, h - 4));
  targetCtx.clip();

  targetCtx.textBaseline = 'middle';
  let textX = x + w / 2;
  if (align === 'left') { targetCtx.textAlign = 'left'; textX = x + pad; }
  else if (align === 'right') { targetCtx.textAlign = 'right'; textX = x + w - pad; }
  else { targetCtx.textAlign = 'center'; }

  const startY = y + h / 2 - totalH / 2 + lineHeight / 2;
  lines.forEach((line, idx) => targetCtx.fillText(line, textX, startY + idx * lineHeight));
  targetCtx.restore();
}

function drawFreeText(targetCtx, el) {
  const size = el.fontSize || 18;
  targetCtx.font = `500 ${size}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
  targetCtx.fillStyle = el.color;
  targetCtx.textAlign = 'left';
  targetCtx.textBaseline = 'top';
  const lines = (el.text || '').split('\n');
  const lineHeight = size * 1.35;
  lines.forEach((line, idx) => targetCtx.fillText(line, el.x, el.y + idx * lineHeight));
}

function getContrastText(hex) {
  let c = (hex || '#0d99ff').replace('#', '');
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  const num = parseInt(c, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#18181b' : '#ffffff';
}

function drawSelectionOverlays(targetCtx, selectedEls) {
  const inv = 1 / state.camera.zoom;

  if (selectedEls.length === 1) {
    const el = selectedEls[0];
    const strokeCol = el.locked ? '#ffcd29' : '#0d99ff';

    if (el.type === 'line') {
      if (!el.locked) {
        drawHandle(targetCtx, el.x, el.y, inv, strokeCol);
        drawHandle(targetCtx, el.x2, el.y2, inv, strokeCol);
      }
      return;
    }

    if (el.type === 'arrow') {
      const geom = computeBezierGeometry(el);
      if (!el.locked && geom.mode === 'smooth') {
        targetCtx.save();
        targetCtx.strokeStyle = 'rgba(162, 89, 255, 0.35)';
        targetCtx.lineWidth = 1 * inv;
        targetCtx.setLineDash([3 * inv, 3 * inv]);
        targetCtx.beginPath();
        targetCtx.moveTo(geom.x1, geom.y1);
        targetCtx.lineTo(geom.cp1.x, geom.cp1.y);
        targetCtx.moveTo(geom.x2, geom.y2);
        targetCtx.lineTo(geom.cp2.x, geom.cp2.y);
        targetCtx.stroke();
        targetCtx.restore();
      }
      if (!el.locked) {
        drawHandle(targetCtx, geom.x1, geom.y1, inv, el.startBinding ? '#14ae5c' : '#0d99ff');
        drawHandle(targetCtx, geom.x2, geom.y2, inv, el.endBinding ? '#14ae5c' : '#0d99ff');
        if (geom.mode !== 'straight') {
          drawCurveHandle(targetCtx, geom.midPoint.x, geom.midPoint.y, inv);
        }
      }
      return;
    }

    const b = getElementBounds(el);
    const pad = 4 * inv;
    targetCtx.strokeStyle = strokeCol;
    targetCtx.lineWidth = 1.5 * inv;
    targetCtx.setLineDash(el.locked ? [4 * inv, 3 * inv] : []);
    targetCtx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    targetCtx.setLineDash([]);

    if (!el.locked && isConnectableShape(el)) {
      for (const h of getResizeHandles(b, pad)) {
        drawHandle(targetCtx, h.x, h.y, inv, strokeCol);
      }
    }
    if (el.locked) drawLockBadge(targetCtx, b.x + b.w + pad, b.y - pad, inv);
    return;
  }

  // Multiple elements selected
  for (const el of selectedEls) {
    const b = getElementBounds(el);
    const pad = 2 * inv;
    targetCtx.strokeStyle = el.locked ? 'rgba(255, 205, 41, 0.7)' : 'rgba(13, 153, 255, 0.65)';
    targetCtx.lineWidth = 1 * inv;
    targetCtx.setLineDash([]);
    targetCtx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
  }

  const gb = getGroupBounds(selectedEls);
  const gpad = 6 * inv;
  targetCtx.strokeStyle = '#0d99ff';
  targetCtx.lineWidth = 1.5 * inv;
  targetCtx.setLineDash([5 * inv, 3 * inv]);
  targetCtx.strokeRect(gb.x - gpad, gb.y - gpad, gb.w + gpad * 2, gb.h + gpad * 2);
  targetCtx.setLineDash([]);
}

function drawLockBadge(targetCtx, x, y, inv) {
  targetCtx.save();
  targetCtx.fillStyle = '#ffcd29';
  targetCtx.beginPath();
  targetCtx.arc(x, y, 8 * inv, 0, Math.PI * 2);
  targetCtx.fill();
  targetCtx.fillStyle = '#18181b';
  targetCtx.font = `700 ${9 * inv}px sans-serif`;
  targetCtx.textAlign = 'center';
  targetCtx.textBaseline = 'middle';
  targetCtx.fillText('L', x, y + 0.5 * inv);
  targetCtx.restore();
}

function drawHandle(targetCtx, x, y, inv, strokeColor = '#0d99ff') {
  const s = 8 * inv;
  targetCtx.fillStyle = '#ffffff';
  targetCtx.strokeStyle = strokeColor;
  targetCtx.lineWidth = 1.75 * inv;
  targetCtx.fillRect(x - s / 2, y - s / 2, s, s);
  targetCtx.strokeRect(x - s / 2, y - s / 2, s, s);
}

function drawCurveHandle(targetCtx, x, y, inv) {
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.arc(x, y, 5.5 * inv, 0, Math.PI * 2);
  targetCtx.fillStyle = '#a259ff';
  targetCtx.fill();
  targetCtx.lineWidth = 2 * inv;
  targetCtx.strokeStyle = '#ffffff';
  targetCtx.stroke();
  targetCtx.restore();
}

function renderSnapshotCanvas() {
  if (!state.elements.length) return null;
  const gb = getGroupBounds(state.elements);
  const pad = 40;
  const w = Math.ceil(gb.w + pad * 2);
  const h = Math.ceil(gb.h + pad * 2);
  const scale = 2;

  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = w * scale;
  tempCanvas.height = h * scale;
  const tctx = tempCanvas.getContext('2d');
  tctx.scale(scale, scale);
  tctx.fillStyle = '#1e1e1e';
  tctx.fillRect(0, 0, w, h);
  tctx.translate(-gb.x + pad, -gb.y + pad);

  renderSceneContent(tctx, false);
  return tempCanvas;
}
