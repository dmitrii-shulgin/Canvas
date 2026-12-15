function isConnectableShape(el) {
  return el && (el.type === 'rect' || el.type === 'ellipse' || el.type === 'diamond' || el.type === 'sticky');
}

function isBooleanShape(el) {
  return el && (el.type === 'rect' || el.type === 'ellipse' || el.type === 'diamond');
}

function getShapeBounds(el) {
  return {
    x: Math.min(el.x, el.x + (el.w || 0)),
    y: Math.min(el.y, el.y + (el.h || 0)),
    w: Math.abs(el.w || 0),
    h: Math.abs(el.h || 0)
  };
}

function buildShapePath(targetCtx, el) {
  const b = getShapeBounds(el);
  targetCtx.beginPath();
  if (el.type === 'rect' || el.type === 'sticky') {
    const r = Math.min(10, b.w / 4, b.h / 4);
    targetCtx.roundRect(b.x, b.y, b.w, b.h, r);
  } else if (el.type === 'ellipse') {
    targetCtx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
  } else if (el.type === 'diamond') {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    targetCtx.moveTo(cx, b.y);
    targetCtx.lineTo(b.x + b.w, cy);
    targetCtx.lineTo(cx, b.y + b.h);
    targetCtx.lineTo(b.x, cy);
    targetCtx.closePath();
  }
}

function getShapePorts(el) {
  const b = getShapeBounds(el);
  return [
    { side: 'top', x: b.x + b.w / 2, y: b.y },
    { side: 'right', x: b.x + b.w, y: b.y + b.h / 2 },
    { side: 'bottom', x: b.x + b.w / 2, y: b.y + b.h },
    { side: 'left', x: b.x, y: b.y + b.h / 2 }
  ];
}

function findNearestPort(worldPt, excludeId = null, maxDist = 26) {
  let best = null;
  let bestDist = maxDist / state.camera.zoom;
  for (let i = state.elements.length - 1; i >= 0; i--) {
    const el = state.elements[i];
    if (!isConnectableShape(el) || el.id === excludeId) continue;
    for (const p of getShapePorts(el)) {
      const d = Math.hypot(worldPt.x - p.x, worldPt.y - p.y);
      if (d <= bestDist) {
        bestDist = d;
        best = { elementId: el.id, side: p.side, x: p.x, y: p.y };
      }
    }
  }
  return best;
}

function resolveArrowEndpoints(arrow) {
  let x1 = arrow.x, y1 = arrow.y, x2 = arrow.x2, y2 = arrow.y2;
  let startSide = null, endSide = null;

  if (arrow.startBinding) {
    const target = state.elements.find(e => e.id === arrow.startBinding.elementId);
    if (target && isConnectableShape(target)) {
      const port = getShapePorts(target).find(p => p.side === arrow.startBinding.side);
      if (port) { x1 = port.x; y1 = port.y; startSide = port.side; }
    }
  }
  if (arrow.endBinding) {
    const target = state.elements.find(e => e.id === arrow.endBinding.elementId);
    if (target && isConnectableShape(target)) {
      const port = getShapePorts(target).find(p => p.side === arrow.endBinding.side);
      if (port) { x2 = port.x; y2 = port.y; endSide = port.side; }
    }
  }
  return { x1, y1, x2, y2, startSide, endSide };
}

function sideVector(side) {
  if (side === 'top') return { x: 0, y: -1 };
  if (side === 'bottom') return { x: 0, y: 1 };
  if (side === 'left') return { x: -1, y: 0 };
  if (side === 'right') return { x: 1, y: 0 };
  return null;
}

function computeBezierGeometry(arrow) {
  const { x1, y1, x2, y2, startSide, endSide } = resolveArrowEndpoints(arrow);
  const curveMode = arrow.arrowCurve || 'smooth';
  const bend = arrow.curveOffset || { x: 0, y: 0 };
  const dist = Math.hypot(x2 - x1, y2 - y1);

  if (curveMode === 'straight') {
    const mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    return {
      mode: 'straight', x1, y1, x2, y2, cp1: mid, cp2: mid, midPoint: mid,
      startAngle: Math.atan2(y1 - y2, x1 - x2),
      endAngle: Math.atan2(y2 - y1, x2 - x1)
    };
  }

  if (curveMode === 'elbow') {
    const midX = (x1 + x2) / 2 + bend.x;
    const midY = (y1 + y2) / 2 + bend.y;
    const horizontalFirst = (startSide === 'left' || startSide === 'right') || (!startSide && Math.abs(x2 - x1) >= Math.abs(y2 - y1));
    const pts = horizontalFirst
      ? [{ x: x1, y: y1 }, { x: midX, y: y1 }, { x: midX, y: y2 }, { x: x2, y: y2 }]
      : [{ x: x1, y: y1 }, { x: x1, y: midY }, { x: x2, y: midY }, { x: x2, y: y2 }];
    const pPrev = pts[pts.length - 2];
    const pNext = pts[1];
    return {
      mode: 'elbow', x1, y1, x2, y2, pts,
      midPoint: horizontalFirst ? { x: midX, y: (y1 + y2) / 2 } : { x: (x1 + x2) / 2, y: midY },
      startAngle: Math.atan2(y1 - pNext.y, x1 - pNext.x),
      endAngle: Math.atan2(y2 - pPrev.y, x2 - pPrev.x)
    };
  }

  const tension = Math.max(48, Math.min(220, dist * 0.45));
  const v1 = sideVector(startSide);
  const v2 = sideVector(endSide);

  let cp1, cp2;
  if (v1 && v2) {
    cp1 = { x: x1 + v1.x * tension + bend.x, y: y1 + v1.y * tension + bend.y };
    cp2 = { x: x2 + v2.x * tension + bend.x, y: y2 + v2.y * tension + bend.y };
  } else if (v1) {
    cp1 = { x: x1 + v1.x * tension + bend.x, y: y1 + v1.y * tension + bend.y };
    cp2 = { x: (x1 + x2) / 2 + bend.x, y: (y1 + y2) / 2 + bend.y };
  } else if (v2) {
    cp1 = { x: (x1 + x2) / 2 + bend.x, y: (y1 + y2) / 2 + bend.y };
    cp2 = { x: x2 + v2.x * tension + bend.x, y: y2 + v2.y * tension + bend.y };
  } else {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : 0;
    const autoArc = (bend.x === 0 && bend.y === 0) ? Math.min(28, dist * 0.12) : 0;
    cp1 = { x: x1 + dx * 0.32 + nx * autoArc + bend.x, y: y1 + dy * 0.32 + ny * autoArc + bend.y };
    cp2 = { x: x1 + dx * 0.68 + nx * autoArc + bend.x, y: y1 + dy * 0.68 + ny * autoArc + bend.y };
  }

  const midPoint = {
    x: 0.125 * x1 + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * x2,
    y: 0.125 * y1 + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * y2
  };

  const endAngle = Math.hypot(x2 - cp2.x, y2 - cp2.y) > 0.5
    ? Math.atan2(y2 - cp2.y, x2 - cp2.x)
    : Math.atan2(y2 - y1, x2 - x1);

  const startAngle = Math.hypot(x1 - cp1.x, y1 - cp1.y) > 0.5
    ? Math.atan2(y1 - cp1.y, x1 - cp1.x)
    : Math.atan2(y1 - y2, x1 - x2);

  return { mode: 'smooth', x1, y1, x2, y2, cp1, cp2, midPoint, startAngle, endAngle };
}

function sampleBezierPoints(geom, steps = 28) {
  if (geom.mode === 'straight') return [{ x: geom.x1, y: geom.y1 }, { x: geom.x2, y: geom.y2 }];
  if (geom.mode === 'elbow') return geom.pts;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x: mt * mt * mt * geom.x1 + 3 * mt * mt * t * geom.cp1.x + 3 * mt * t * t * geom.cp2.x + t * t * t * geom.x2,
      y: mt * mt * mt * geom.y1 + 3 * mt * mt * t * geom.cp1.y + 3 * mt * t * t * geom.cp2.y + t * t * t * geom.x2
    });
  }
  return pts;
}

function wrapLines(text, maxWidth) {
  const rawLines = String(text || '').split('\n');
  const result = [];
  for (const raw of rawLines) {
    if (!raw) { result.push(''); continue; }
    const words = raw.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? current + ' ' + word : word;
      if (ctx.measureText(test).width <= maxWidth || !current) current = test;
      else { result.push(current); current = word; }
    }
    if (current) result.push(current);
  }
  return result;
}

function autoAdjustShapeHeight(el) {
  if (!el || (el.type !== 'rect' && el.type !== 'sticky')) return;
  if (!el.text) return;
  const b = getShapeBounds(el);
  const pad = el.type === 'sticky' ? 14 : 12;
  const size = el.fontSize || 16;
  ctx.save();
  ctx.font = `500 ${size}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
  const innerW = Math.max(24, b.w - pad * 2);
  const lines = wrapLines(el.text, innerW);
  ctx.restore();
  const neededH = Math.ceil(lines.length * size * 1.34 + pad * 2);
  if (neededH > b.h) {
    el.h = neededH;
  }
}

function getElementBounds(el) {
  if (el.type === 'rect' || el.type === 'ellipse' || el.type === 'diamond' || el.type === 'sticky') {
    return getShapeBounds(el);
  }
  if (el.type === 'line') {
    return {
      x: Math.min(el.x, el.x2), y: Math.min(el.y, el.y2),
      w: Math.abs(el.x2 - el.x), h: Math.abs(el.y2 - el.y)
    };
  }
  if (el.type === 'arrow') {
    const geom = computeBezierGeometry(el);
    const pts = sampleBezierPoints(geom, 24);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    if (el.label) {
      minX = Math.min(minX, geom.midPoint.x - 40);
      maxX = Math.max(maxX, geom.midPoint.x + 40);
      minY = Math.min(minY, geom.midPoint.y - 16);
      maxY = Math.max(maxY, geom.midPoint.y + 16);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  if (el.type === 'pen') {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of el.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  if (el.type === 'text') {
    const size = el.fontSize || 18;
    ctx.font = `500 ${size}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
    const lines = (el.text || 'Текст').split('\n');
    let maxW = 24;
    for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
    return { x: el.x, y: el.y, w: maxW, h: lines.length * size * 1.35 };
  }
  return { x: 0, y: 0, w: 0, h: 0 };
}

function getGroupBounds(els) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const el of els) {
    const b = getElementBounds(el);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function getResizeHandles(b, pad = 0) {
  return [
    { name: 'nw', x: b.x - pad, y: b.y - pad },
    { name: 'ne', x: b.x + b.w + pad, y: b.y - pad },
    { name: 'se', x: b.x + b.w + pad, y: b.y + b.h + pad },
    { name: 'sw', x: b.x - pad, y: b.y + b.h + pad }
  ];
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
}

function hitTest(wx, wy) {
  const tol = 8 / state.camera.zoom;
  for (let i = state.elements.length - 1; i >= 0; i--) {
    const el = state.elements[i];
    if (el.type === 'line') {
      if (distToSegment(wx, wy, el.x, el.y, el.x2, el.y2) <= tol) return el;
    } else if (el.type === 'arrow') {
      const geom = computeBezierGeometry(el);
      if (el.label && Math.hypot(wx - geom.midPoint.x, wy - geom.midPoint.y) <= 28 / state.camera.zoom) {
        return el;
      }
      const pts = sampleBezierPoints(geom, 32);
      for (let j = 0; j < pts.length - 1; j++) {
        if (distToSegment(wx, wy, pts[j].x, pts[j].y, pts[j + 1].x, pts[j + 1].y) <= tol + 2 / state.camera.zoom) {
          return el;
        }
      }
    } else if (el.type === 'pen') {
      for (let j = 0; j < el.points.length - 1; j++) {
        if (distToSegment(wx, wy, el.points[j].x, el.points[j].y, el.points[j + 1].x, el.points[j + 1].y) <= tol) {
          return el;
        }
      }
    } else {
      const b = getElementBounds(el);
      if (wx >= b.x - tol && wx <= b.x + b.w + tol && wy >= b.y - tol && wy <= b.y + b.h + tol) {
        return el;
      }
    }
  }
  return null;
}

function computeSmartSnap(movingOrigShapes, movingIds, dx, dy) {
  const thresh = 6 / state.camera.zoom;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of movingOrigShapes) {
    const b = getShapeBounds(s);
    minX = Math.min(minX, b.x + dx);
    minY = Math.min(minY, b.y + dy);
    maxX = Math.max(maxX, b.x + b.w + dx);
    maxY = Math.max(maxY, b.y + b.h + dy);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const myX = [minX, cx, maxX];
  const myY = [minY, cy, maxY];

  let bestDx = dx, bestDy = dy;
  let bestDistX = thresh, bestDistY = thresh;
  let snapLineX = null, snapLineY = null;

  for (const other of state.elements) {
    if (movingIds.has(other.id) || !isConnectableShape(other)) continue;
    const ob = getShapeBounds(other);
    const ox = [ob.x, ob.x + ob.w / 2, ob.x + ob.w];
    const oy = [ob.y, ob.y + ob.h / 2, ob.y + ob.h];

    for (const mxVal of myX) {
      for (const oxVal of ox) {
        const diff = oxVal - mxVal;
        if (Math.abs(diff) < bestDistX) {
          bestDistX = Math.abs(diff);
          bestDx = dx + diff;
          snapLineX = oxVal;
        }
      }
    }

    for (const myVal of myY) {
      for (const oyVal of oy) {
        const diff = oyVal - myVal;
        if (Math.abs(diff) < bestDistY) {
          bestDistY = Math.abs(diff);
          bestDy = dy + diff;
          snapLineY = oyVal;
        }
      }
    }
  }

  const guides = [];
  if (snapLineX !== null) guides.push({ type: 'v', pos: snapLineX });
  if (snapLineY !== null) guides.push({ type: 'h', pos: snapLineY });
  return { dx: bestDx, dy: bestDy, guides };
}
