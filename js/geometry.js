/**
 * 3D Text STL Studio — CAD Geometry Engine & Vector Math Module
 * Handles 2D vector transformations, helical screw thread generation,
 * polygon containment, and baseplate corner profile calculations.
 */

import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';

export const MM_PER_INCH = 25.4;

export function formatUnitValue(mmValue, unit = 'mm', showSign = false) {
  const raw = Number(mmValue);
  const num = (Number.isFinite(raw) && raw !== 0) ? raw : 0;
  const sign = (showSign && num > 0) ? '+' : '';
  if (unit === 'in') {
    const inVal = num / MM_PER_INCH;
    const decimals = (Math.abs(inVal) > 0 && Math.abs(inVal) < 1.0) ? 3 : 2;
    return `${sign}${inVal.toFixed(decimals)} in`;
  }
  const hasHundredths = Math.abs(num * 10 - Math.round(num * 10)) > 1e-4;
  return `${sign}${num.toFixed(hasHundredths ? 2 : 1)} mm`;
}

/**
 * Parse a user-entered numeric string (in mm or inches) into a clamped millimeter value.
 * Returns null if the input cannot be parsed as a finite number.
 */
export function parseUnitInputValue(rawText, unitMode = 'mm', minMm = -Infinity, maxMm = Infinity) {
  if (rawText === null || rawText === undefined) return null;
  const trimmed = String(rawText).trim();
  if (!trimmed) return null;

  const parsed = parseFloat(trimmed);
  if (!Number.isFinite(parsed)) return null;

  const mmVal = (unitMode === 'in') ? parsed * MM_PER_INCH : parsed;
  const lo = Number.isFinite(minMm) ? minMm : -Infinity;
  const hi = Number.isFinite(maxMm) ? maxMm : Infinity;
  const clamped = lo <= hi ? THREE.MathUtils.clamp(mmVal, lo, hi) : lo;
  return Number(clamped.toFixed(4));
}

// Calculate effective 2D bounds enclosing text and text frame enclosure
export function getEffectiveTextBounds(textWidth, textHeight, frameType = 'none', frameThickness = 2.0, framePadding = 3.0) {
  const w = Math.max(0, Number(textWidth) || 0);
  const h = Math.max(0, Number(textHeight) || 0);
  const thick = Math.max(0, Number(frameThickness) || 0);
  const pad = Number.isFinite(Number(framePadding)) ? Number(framePadding) : 3.0;
  let effectiveWidth = w;
  let effectiveHeight = h;

  if (frameType && frameType !== 'none') {
    if (frameType === 'circle') {
      const rxOuter = (w / 2) + pad + thick;
      const ryOuter = (h / 2) + pad + thick;
      const rOuter = Math.max(0, rxOuter, ryOuter);
      effectiveWidth = rOuter * 2;
      effectiveHeight = rOuter * 2;
    } else {
      effectiveWidth = Math.max(0, w + (pad * 2) + (thick * 2));
      effectiveHeight = Math.max(0, h + (pad * 2) + (thick * 2));
    }
  }

  return { effectiveWidth, effectiveHeight };
}

// Create 2D Text Frame Enclosure Shape (Circle or Rectangle Frame around text)
export function createTextFrameShape(textWidth, textHeight, frameType = 'none', frameThickness = 2.0, framePadding = 3.0) {
  if (!frameType || frameType === 'none') return null;
  const w = Math.max(0, Number(textWidth) || 0);
  const h = Math.max(0, Number(textHeight) || 0);
  const thick = Number(frameThickness);
  const pad = Number.isFinite(Number(framePadding)) ? Number(framePadding) : 3.0;
  if (!Number.isFinite(thick) || thick <= 1e-3) return null;

  const shape = new THREE.Shape();

  if (frameType === 'circle') {
    const rOuter = Math.max((w / 2) + pad + thick, (h / 2) + pad + thick);
    const rInner = Math.max((w / 2) + pad, (h / 2) + pad);
    if (rOuter <= 1e-3) return null;

    shape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);

    if (rInner > 1e-3) {
      const holePath = new THREE.Path();
      holePath.absarc(0, 0, rInner, 0, Math.PI * 2, true);
      shape.holes.push(holePath);
    }
  } else {
    // Rectangle frame
    const hwOuter = (w / 2) + pad + thick;
    const hhOuter = (h / 2) + pad + thick;
    if (hwOuter <= 1e-3 || hhOuter <= 1e-3) return null;
    const radOuter = Math.min(4.0, hwOuter, hhOuter);

    const outerShape = createBaseplateShape(hwOuter, hhOuter, radOuter, 'fillet');
    shape.curves = outerShape.curves;
    shape.currentPoint.copy(outerShape.currentPoint);

    const hwInner = (w / 2) + pad;
    const hhInner = (h / 2) + pad;
    if (hwInner > 1e-3 && hhInner > 1e-3) {
      const radInner = Math.min(3.0, hwInner, hhInner);
      const innerShape = createBaseplateShape(hwInner, hhInner, radInner, 'fillet');
      const holePath = new THREE.Path();
      const area = getCurvesArea(innerShape.curves);
      holePath.curves = area > 0 ? reverseCurves(innerShape.curves) : innerShape.curves;
      if (holePath.curves.length > 0) {
        holePath.currentPoint.copy(holePath.curves[holePath.curves.length - 1].getPoint(1));
      }
      shape.holes.push(holePath);
    }
  }

  return shape;
}

// Merge overlapping 2D THREE.Shape objects into unified non-intersecting composite shapes
export function mergeOverlappingShapes(shapes) {
  if (!shapes || shapes.length <= 1) return shapes;

  try {
    const multi = shapesToPolyCoords(shapes, 1e5);
    if (multi.length === 0) return shapes;

    const merged = polygonClipping.union(...multi);
    const resultShapes = polyCoordsToShapes(merged).map(s => cleanCollinearShape(s));

    return resultShapes.length > 0 ? resultShapes : shapes;
  } catch (err) {
    console.warn('Polygon merging warning:', err);
    return shapes;
  }
}

// Reverse a single THREE curve direction (swaps start and end control points)
export function reverseCurve(c) {
  if (!c) return c;
  if (c.isLineCurve) {
    return new THREE.LineCurve(c.v2.clone(), c.v1.clone());
  } else if (c.isQuadraticBezierCurve) {
    const p0 = c.v0 || c.v1;
    const p1 = c.v1 || c.v2;
    const p2 = c.v2;
    return new THREE.QuadraticBezierCurve(p2.clone(), p1.clone(), p0.clone());
  } else if (c.isCubicBezierCurve) {
    const p0 = c.v0 || c.v1;
    const p1 = c.v1 || c.v2;
    const p2 = c.v2 || c.v3;
    const p3 = c.v3;
    return new THREE.CubicBezierCurve(p3.clone(), p2.clone(), p1.clone(), p0.clone());
  } else if (c.isEllipseCurve) {
    return new THREE.EllipseCurve(
      c.aX, c.aY, c.xRadius, c.yRadius,
      c.aEndAngle, c.aStartAngle, !c.aClockwise, c.aRotation
    );
  }
  return c;
}

// Reverse array of curves to flip winding direction (CCW -> CW or CW -> CCW)
export function reverseCurves(curves) {
  if (!Array.isArray(curves)) return [];
  return curves.toReversed().map(reverseCurve);
}

// Calculate signed 2D area of an array of curves (Positive = CCW, Negative = CW)
export function getCurvesArea(curves) {
  if (!curves || curves.length === 0) return 0;
  const tempPath = new THREE.Path();
  tempPath.curves = curves;
  const pts = tempPath.getPoints(THREE.MathUtils.clamp(curves.length * 4, 12, 32));
  if (!pts || pts.length < 3) return 0;
  return THREE.ShapeUtils.area(pts);
}

// Create Baseplate 2D Shape with Corner Profile (Fillet, Chamfer, Square)
export function createBaseplateShape(hw, hh, rad, profile = 'fillet') {
  const safeHw = Math.max(0.01, Number.isFinite(Number(hw)) ? Number(hw) : 10);
  const safeHh = Math.max(0.01, Number.isFinite(Number(hh)) ? Number(hh) : 10);
  const safeRad = Number.isFinite(Number(rad)) ? Math.max(0, Number(rad)) : 0;
  const r = Math.min(safeRad, safeHw, safeHh);
  const effR = (profile === 'square' || r <= 0.001) ? 0 : r;

  const pBottomStart = new THREE.Vector2(-safeHw + effR, -safeHh);
  const pBottomEnd = new THREE.Vector2(safeHw - effR, -safeHh);
  const pRightStart = new THREE.Vector2(safeHw, -safeHh + effR);
  const pRightEnd = new THREE.Vector2(safeHw, safeHh - effR);
  const pTopStart = new THREE.Vector2(safeHw - effR, safeHh);
  const pTopEnd = new THREE.Vector2(-safeHw + effR, safeHh);
  const pLeftStart = new THREE.Vector2(-safeHw, safeHh - effR);
  const pLeftEnd = new THREE.Vector2(-safeHw, -safeHh + effR);

  const sides = [
    { start: pBottomStart, end: pBottomEnd, ctrl: new THREE.Vector2(safeHw, -safeHh),  next: pRightStart },
    { start: pRightStart,  end: pRightEnd,  ctrl: new THREE.Vector2(safeHw, safeHh),   next: pTopStart },
    { start: pTopStart,    end: pTopEnd,    ctrl: new THREE.Vector2(-safeHw, safeHh),  next: pLeftStart },
    { start: pLeftStart,   end: pLeftEnd,   ctrl: new THREE.Vector2(-safeHw, -safeHh), next: pBottomStart }
  ];

  const shape = new THREE.Shape();
  shape.moveTo(pBottomStart.x, pBottomStart.y);
  sides.forEach(({ start, end, ctrl, next }) => {
    shape.curves.push(new THREE.LineCurve(start.clone(), end.clone()));
    if (effR > 0) {
      shape.curves.push(
        profile === 'chamfer'
          ? new THREE.LineCurve(end.clone(), next.clone())
          : new THREE.QuadraticBezierCurve(end.clone(), ctrl, next.clone())
      );
    }
  });
  shape.currentPoint.copy(pBottomStart);
  return shape;
}

function buildRingData(rawPts, isHole = false) {
  if (!Array.isArray(rawPts) || rawPts.length < 3) return null;
  const distSq2D = (a, b) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
  const pts = rawPts.slice();
  if (distSq2D(pts[0], pts[pts.length - 1]) < 1e-8) pts.pop();
  if (pts.length < 3) return null;

  const cleanPts = [];
  const sourceEntries = [];
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    if (cleanPts.length > 0 && distSq2D(pt, cleanPts[cleanPts.length - 1]) < 1e-6) {
      sourceEntries.push({ x: pt.x, y: pt.y, ptIdx: cleanPts.length - 1 });
      continue;
    }
    const ptIdx = cleanPts.length;
    cleanPts.push({ x: pt.x, y: pt.y });
    sourceEntries.push({ x: pt.x, y: pt.y, ptIdx });
  }
  if (cleanPts.length > 3 && distSq2D(cleanPts[0], cleanPts[cleanPts.length - 1]) < 1e-6) {
    const removedIdx = cleanPts.length - 1;
    cleanPts.pop();
    for (let i = 0; i < sourceEntries.length; i++) {
      if (sourceEntries[i].ptIdx === removedIdx) sourceEntries[i].ptIdx = 0;
    }
  }

  const n = cleanPts.length;
  if (n < 3) return null;

  const isCW = THREE.ShapeUtils.isClockWise(cleanPts);
  const outSign = isHole ? (isCW ? -1 : 1) : (isCW ? 1 : -1);
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  const nx = new Float64Array(n);
  const ny = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const curr = cleanPts[i];
    const next = cleanPts[(i + 1) % n];
    const dx = next.x - curr.x;
    const dy = next.y - curr.y;
    const len = Math.hypot(dx, dy) || 1;
    tx[i] = dx / len;
    ty[i] = dy / len;
    nx[i] = -ty[i] * outSign;
    ny[i] = tx[i] * outSign;
  }

  return { pts: cleanPts, isCW, outSign, tx, ty, nx, ny, sourceEntries };
}

function computeOffsetRing(ring, shift) {
  const { pts, tx, ty, nx, ny } = ring;
  const n = pts.length;
  if (Math.abs(shift) <= 1e-6 || n < 3) {
    return pts.map(p => ({ x: p.x, y: p.y }));
  }

  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = pts[i].x - nx[i] * shift;
    py[i] = pts[i].y - ny[i] * shift;
  }

  const maxDist = 2.6 * Math.abs(shift);
  const intersectEdges = (e1, e2) => {
    const cornerIdx = (e1 + 1) % n;
    const refX = 0.5 * (pts[cornerIdx].x + pts[e2].x);
    const refY = 0.5 * (pts[cornerIdx].y + pts[e2].y);
    const det = tx[e1] * ty[e2] - ty[e1] * tx[e2];
    if (Math.abs(det) < 1e-3) {
      let bnx = nx[e1] + nx[e2];
      let bny = ny[e1] + ny[e2];
      const norm = Math.hypot(bnx, bny);
      if (norm < 1e-3) {
        return { x: refX - nx[e1] * shift, y: refY - ny[e1] * shift };
      }
      bnx /= norm;
      bny /= norm;
      return { x: refX - bnx * shift, y: refY - bny * shift };
    }
    const dx = px[e2] - px[e1];
    const dy = py[e2] - py[e1];
    const s = (dx * ty[e2] - dy * tx[e2]) / det;
    let ix = px[e1] + s * tx[e1];
    let iy = py[e1] + s * ty[e1];
    const dist = Math.hypot(ix - refX, iy - refY);
    if (dist > maxDist && dist > 1e-6) {
      const scale = maxDist / dist;
      ix = refX + (ix - refX) * scale;
      iy = refY + (iy - refY) * scale;
    }
    return { x: ix, y: iy };
  };

  const prevE = new Int32Array(n);
  const nextE = new Int32Array(n);
  const alive = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    prevE[i] = (i - 1 + n) % n;
    nextE[i] = (i + 1) % n;
    alive[i] = 1;
  }

  let aliveCount = n;
  const sSign = Math.sign(shift) || 1;

  while (aliveCount > 3) {
    let worstEdge = -1;
    let worstLen = -1e-5;
    for (let e = 0; e < n; e++) {
      if (!alive[e]) continue;
      const pe = prevE[e];
      const ne = nextE[e];
      if (nx[pe] * nx[ne] + ny[pe] * ny[ne] < -0.85) continue;

      const turnStart = (tx[e] * nx[pe] + ty[e] * ny[pe]) * (-sSign);
      const turnEnd = (tx[ne] * nx[e] + ty[ne] * ny[e]) * (-sSign);
      if (turnStart <= 1e-4 && turnEnd <= 1e-4) continue;

      const vStart = intersectEdges(pe, e);
      const vEnd = intersectEdges(e, ne);
      const sLen = (vEnd.x - vStart.x) * tx[e] + (vEnd.y - vStart.y) * ty[e];
      if (sLen < worstLen) {
        worstLen = sLen;
        worstEdge = e;
      }
    }
    if (worstEdge === -1) break;
    alive[worstEdge] = 0;
    const pe = prevE[worstEdge];
    const ne = nextE[worstEdge];
    nextE[pe] = ne;
    prevE[ne] = pe;
    aliveCount--;
  }

  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let e1 = (i - 1 + n) % n;
    let steps = 0;
    while (!alive[e1] && steps++ < n) e1 = prevE[e1];
    let e2 = i;
    steps = 0;
    while (!alive[e2] && steps++ < n) e2 = nextE[e2];
    out[i] = intersectEdges(e1, e2);
  }

  return out;
}

function computeSmoothExtrudeNormals(geometry, depth, effFilletR = 0) {
  if (geometry.index) {
    geometry.computeVertexNormals();
    return;
  }
  const posAttr = geometry.attributes.position;
  if (!posAttr || posAttr.count < 3) return;

  const count = posAttr.count;
  const triCount = Math.floor(count / 3);
  if (!geometry.attributes.normal || geometry.attributes.normal.count !== count) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  }
  const normAttr = geometry.attributes.normal;
  const bottomEps = Math.min(1e-4, depth * 0.1);
  const zEps = effFilletR > 1e-5
    ? Math.min(1e-4, effFilletR * 0.004, depth * 0.1)
    : Math.min(1e-4, depth * 0.1);

  // Classify triangles: 1 = top cap (+Z), 2 = bottom cap (-Z), 0 = side/fillet wall
  const triType = new Uint8Array(triCount);
  const faceNormals = new Float32Array(triCount * 3);
  const posKeyFor = (x, y, z) => `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;
  const buckets = new Map();

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    const ax = posAttr.getX(i0), ay = posAttr.getY(i0), az = posAttr.getZ(i0);
    const bx = posAttr.getX(i1), by = posAttr.getY(i1), bz = posAttr.getZ(i1);
    const cx = posAttr.getX(i2), cy = posAttr.getY(i2), cz = posAttr.getZ(i2);

    if (az >= depth - zEps && bz >= depth - zEps && cz >= depth - zEps) {
      triType[t] = 1;
      normAttr.setXYZ(i0, 0, 0, 1);
      normAttr.setXYZ(i1, 0, 0, 1);
      normAttr.setXYZ(i2, 0, 0, 1);
      continue;
    }
    if (az <= bottomEps && bz <= bottomEps && cz <= bottomEps) {
      triType[t] = 2;
      normAttr.setXYZ(i0, 0, 0, -1);
      normAttr.setXYZ(i1, 0, 0, -1);
      normAttr.setXYZ(i2, 0, 0, -1);
      continue;
    }

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const bcx = cx - bx, bcy = cy - by, bcz = cz - bz;

    let fnx = aby * acz - abz * acy;
    let fny = abz * acx - abx * acz;
    let fnz = abx * acy - aby * acx;
    const nLen = Math.hypot(fnx, fny, fnz);
    if (nLen <= 1e-10) continue;

    fnx /= nLen;
    fny /= nLen;
    fnz /= nLen;

    faceNormals[i0] = fnx;
    faceNormals[i0 + 1] = fny;
    faceNormals[i0 + 2] = fnz;

    const lenAB = Math.hypot(abx, aby, abz) || 1;
    const lenAC = Math.hypot(acx, acy, acz) || 1;
    const lenBC = Math.hypot(bcx, bcy, bcz) || 1;

    const angA = Math.acos(THREE.MathUtils.clamp((abx * acx + aby * acy + abz * acz) / (lenAB * lenAC), -1, 1));
    const angB = Math.acos(THREE.MathUtils.clamp((-abx * bcx - aby * bcy - abz * bcz) / (lenAB * lenBC), -1, 1));
    const angC = Math.max(1e-4, Math.PI - angA - angB);

    const verts = [
      [ax, ay, az, angA],
      [bx, by, bz, angB],
      [cx, cy, cz, angC]
    ];
    for (let k = 0; k < 3; k++) {
      const key = posKeyFor(verts[k][0], verts[k][1], verts[k][2]);
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(fnx, fny, fnz, verts[k][3]);
    }
  }

  for (let t = 0; t < triCount; t++) {
    if (triType[t] !== 0) continue;
    const i0 = t * 3;
    const fnx = faceNormals[i0];
    const fny = faceNormals[i0 + 1];
    const fnz = faceNormals[i0 + 2];

    for (let k = 0; k < 3; k++) {
      const vi = i0 + k;
      const key = posKeyFor(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
      const list = buckets.get(key);
      let sx = 0, sy = 0, sz = 0;

      if (list && list.length > 0) {
        for (let b = 0; b < list.length; b += 4) {
          const inx = list[b];
          const iny = list[b + 1];
          const inz = list[b + 2];
          const iw = list[b + 3];
          const dot = fnx * inx + fny * iny + fnz * inz;
          if ((fnx === 0 && fny === 0 && fnz === 0) || dot > 0.35) {
            sx += inx * iw;
            sy += iny * iw;
            sz += inz * iw;
          }
        }
      }

      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-8) {
        normAttr.setXYZ(vi, sx / len, sy / len, sz / len);
      } else if (fnx !== 0 || fny !== 0 || fnz !== 0) {
        normAttr.setXYZ(vi, fnx, fny, fnz);
      } else {
        normAttr.setXYZ(vi, 0, 0, 1);
      }
    }
  }

  normAttr.needsUpdate = true;
}

// Apply Z-axis draft/taper angle and optional top fillet arc to extruded 3D text or carved walls
export function applyTextZTaper(geometry, shapes, depth, angleDeg = 0, curveSegments = 12, topFilletRadius = 0, options = {}) {
  const hasAngle = Number.isFinite(angleDeg) && Math.abs(angleDeg) >= 1e-4;
  const hasFillet = Number.isFinite(topFilletRadius) && topFilletRadius >= 1e-4;
  if (!geometry || !shapes || (!hasAngle && !hasFillet) || !Number.isFinite(depth) || depth <= 0) {
    return geometry;
  }
  const posAttr = geometry.attributes.position;
  if (!posAttr || posAttr.count === 0) return geometry;

  const shapeList = Array.isArray(shapes) ? shapes : [shapes];
  if (shapeList.length === 0) return geometry;

  const clampedAngle = hasAngle ? THREE.MathUtils.clamp(angleDeg, -35, 45) : 0;
  const rawShift = hasAngle ? depth * Math.tan(THREE.MathUtils.degToRad(clampedAngle)) : 0;

  const rings = [];
  const globalEntryMap = new Map();
  const globalPtsList = [];
  const shapeDataList = [];
  const keyFor = (x, y) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const sizeVec = new THREE.Vector2();
  const tempBox = new THREE.Box2();

  let minSpan = Infinity;

  const registerRing = (rawPts, isHole, shapeData) => {
    const ring = buildRingData(rawPts, isHole);
    if (!ring) return -1;

    if (!isHole) {
      tempBox.setFromPoints(ring.pts);
      tempBox.getSize(sizeVec);
      const span = Math.min(sizeVec.x, sizeVec.y);
      if (span > 0 && span < minSpan) minSpan = span;
    }

    const ringIdx = rings.length;
    rings.push({
      pts: ring.pts,
      outSign: ring.outSign,
      tx: ring.tx,
      ty: ring.ty,
      nx: ring.nx,
      ny: ring.ny
    });

    for (let i = 0; i < ring.sourceEntries.length; i++) {
      const src = ring.sourceEntries[i];
      const entry = { x: src.x, y: src.y, ringIdx, ptIdx: src.ptIdx };
      const key = keyFor(src.x, src.y);
      globalEntryMap.set(key, entry);
      globalPtsList.push(entry);
      if (shapeData) {
        shapeData.entryMap.set(key, entry);
        shapeData.ptsList.push(entry);
      }
    }

    return ringIdx;
  };

  shapeList.forEach(s => {
    const shapeData = { entryMap: new Map(), ptsList: [], valid: false };
    shapeDataList.push(shapeData);
    if (!s || typeof s.extractPoints !== 'function') return;
    const { shape: outerPts, holes: holeRings } = s.extractPoints(curveSegments);
    const outerRingIdx = registerRing(outerPts, false, shapeData);
    if (outerRingIdx === -1) return;
    shapeData.valid = true;
    if (Array.isArray(holeRings)) {
      holeRings.forEach(h => {
        registerRing(h, true, shapeData);
      });
    }
  });

  if (globalEntryMap.size === 0) return geometry;

  const maxAllowed = Number.isFinite(minSpan) ? Math.min(depth * 0.65, minSpan * 0.22) : depth * 0.65;
  const effFilletR = hasFillet
    ? THREE.MathUtils.clamp(topFilletRadius, 0, Math.min(depth * 0.85, maxAllowed * 0.9))
    : 0;
  const totalTaperShift = hasAngle
    ? THREE.MathUtils.clamp(rawShift, -maxAllowed, Math.max(-maxAllowed, maxAllowed - effFilletR))
    : 0;

  if (Math.abs(totalTaperShift) <= 1e-5 && effFilletR <= 1e-5) return geometry;

  let minStepU = 1.0;
  if (effFilletR > 1e-5) {
    for (let i = 0; i < posAttr.count; i++) {
      const u = posAttr.getZ(i) / depth;
      if (u > 1e-4 && u < 1 - 1e-4 && u < minStepU) {
        minStepU = u;
      }
    }
  }

  const findEntryInPool = (x, y, map, list, maxDistSq = 1e-4) => {
    const direct = map.get(keyFor(x, y));
    if (direct) return direct;
    let best = null;
    let bestDistSq = maxDistSq;
    for (let j = 0; j < list.length; j++) {
      const pt = list[j];
      const dSq = (pt.x - x) * (pt.x - x) + (pt.y - y) * (pt.y - y);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = pt;
      }
    }
    return best;
  };

  const findRingEntry = (x, y, sIdx = -1) => {
    if (sIdx >= 0 && sIdx < shapeDataList.length && shapeDataList[sIdx].valid) {
      const sd = shapeDataList[sIdx];
      const localMatch = findEntryInPool(x, y, sd.entryMap, sd.ptsList);
      if (localMatch) return localMatch;
    }
    return findEntryInPool(x, y, globalEntryMap, globalPtsList);
  };

  // Verify whether geometry.groups matches shapeList 1:1 (false when carved shapes are passed as holes in a baseplate)
  let groupsMatchShapeList = false;
  const vertexShapeIdx = new Int32Array(posAttr.count).fill(-1);
  if (geometry.groups && geometry.groups.length === 2 * shapeList.length) {
    groupsMatchShapeList = true;
    for (let sIdx = 0; sIdx < shapeList.length; sIdx++) {
      const lidGroup = geometry.groups[2 * sIdx];
      const sideGroup = geometry.groups[2 * sIdx + 1];
      const sd = shapeDataList[sIdx];
      if (!lidGroup || !sideGroup || !sd.valid || lidGroup.count < 6 || lidGroup.count % 6 !== 0) {
        groupsMatchShapeList = false;
        break;
      }
      const lidStart = lidGroup.start;
      const flenBottom = Math.floor(lidGroup.count / 6);
      const topStart = lidStart + flenBottom * 3;
      if (topStart > posAttr.count || sideGroup.start + sideGroup.count > posAttr.count) {
        groupsMatchShapeList = false;
        break;
      }
      for (let i = lidStart; i < topStart; i++) {
        if (Math.abs(posAttr.getZ(i)) > 1e-3 || !findEntryInPool(posAttr.getX(i), posAttr.getY(i), sd.entryMap, sd.ptsList, 1e-3)) {
          groupsMatchShapeList = false;
          break;
        }
      }
      if (!groupsMatchShapeList) break;
      for (let i = lidGroup.start; i < lidGroup.start + lidGroup.count; i++) vertexShapeIdx[i] = sIdx;
      for (let i = sideGroup.start; i < sideGroup.start + sideGroup.count; i++) vertexShapeIdx[i] = sIdx;
    }
  }

  const offsetRingCache = new Map();
  const getOffsetRing = (ringIdx, shift) => {
    const key = `${ringIdx}:${Math.round(shift * 1e5)}`;
    let cached = offsetRingCache.get(key);
    if (!cached) {
      cached = computeOffsetRing(rings[ringIdx], shift);
      offsetRingCache.set(key, cached);
    }
    return cached;
  };

  for (let i = 0; i < posAttr.count; i++) {
    const z0 = posAttr.getZ(i);
    const u = THREE.MathUtils.clamp(z0 / depth, 0, 1);
    if (u <= 1e-5) continue;

    const x0 = posAttr.getX(i);
    const y0 = posAttr.getY(i);
    const sIdx = groupsMatchShapeList ? vertexShapeIdx[i] : -1;
    const entry = findRingEntry(x0, y0, sIdx);
    if (!entry) continue;

    let zNew = z0;
    let filletShift = 0;
    if (effFilletR > 1e-5) {
      const theta = (u >= 1 - 1e-4 || minStepU >= 1 - 1e-4)
        ? (Math.PI / 2)
        : THREE.MathUtils.clamp((u - minStepU) / (1 - minStepU), 0, 1) * (Math.PI / 2);
      zNew = (depth - effFilletR) + effFilletR * Math.sin(theta);
      filletShift = effFilletR * (1 - Math.cos(theta));
    }

    const taperShift = totalTaperShift * (zNew / depth);
    const shift = THREE.MathUtils.clamp(taperShift + filletShift, -maxAllowed, maxAllowed);
    const offsetPts = getOffsetRing(entry.ringIdx, shift);
    const offsetPt = offsetPts[entry.ptIdx];
    posAttr.setXYZ(i, offsetPt.x, offsetPt.y, zNew);
  }

  posAttr.needsUpdate = true;

  // Retriangulate top cap faces at z = depth using THREE.ShapeUtils.triangulateShape
  // to prevent distorted z=0 bridge chord triangles from inverting under non-uniform inward miter movement
  const allowRetriangulate = options?.retriangulateTopCap !== false;
  if (allowRetriangulate && groupsMatchShapeList) {
    const topShift = THREE.MathUtils.clamp(totalTaperShift + (effFilletR > 1e-5 ? effFilletR : 0), -maxAllowed, maxAllowed);
    const newPositions = [];
    const updatedGroups = [];
    let curVertex = 0;
    let anyRetriangulated = false;

    const dedupRingVec2 = (pts) => {
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (out.length === 0 || p.distanceToSquared(out[out.length - 1]) > 1e-8) {
          out.push(p);
        }
      }
      if (out.length > 3 && out[0].distanceToSquared(out[out.length - 1]) <= 1e-8) {
        out.pop();
      }
      return out;
    };

    for (let sIdx = 0; sIdx < shapeList.length; sIdx++) {
      const shape = shapeList[sIdx];
      const lidGroup = geometry.groups[2 * sIdx];
      const sideGroup = geometry.groups[2 * sIdx + 1];

      const lidStart = lidGroup.start;
      const lidCount = lidGroup.count;
      const flenBottom = Math.floor(lidCount / 6);
      const topStart = lidStart + flenBottom * 3;
      const flenTop = flenBottom;

      // Bottom cap vertices (z = 0)
      for (let i = lidStart; i < topStart; i++) {
        newPositions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      }

      // Extract shape contour and holes
      const shapePoints = shape.extractPoints(curveSegments);
      let vertices = shapePoints.shape ? shapePoints.shape.slice() : [];
      let holes = Array.isArray(shapePoints.holes) ? shapePoints.holes.slice() : [];
      if (THREE.ShapeUtils.isClockWise(vertices)) {
        vertices.reverse();
      }
      holes = holes.map(h => (THREE.ShapeUtils.isClockWise(h) ? h.slice() : h.slice().reverse()));

      const cleanRing = (pts) => {
        const arr = pts.slice();
        if (arr.length > 3 && arr[0].distanceTo(arr[arr.length - 1]) < 1e-4) arr.pop();
        return arr;
      };
      const cVerts = cleanRing(vertices);
      const cHoles = holes.map(h => cleanRing(h));

      const mapToOffset = (p) => {
        const ent = findRingEntry(p.x, p.y, sIdx);
        if (ent) {
          const off = getOffsetRing(ent.ringIdx, topShift);
          const opt = off[ent.ptIdx];
          if (opt) return new THREE.Vector2(opt.x, opt.y);
        }
        return new THREE.Vector2(p.x, p.y);
      };

      const offsetContour = dedupRingVec2(cVerts.map(mapToOffset));
      const offsetHoles = cHoles
        .map(h => dedupRingVec2(h.map(mapToOffset)))
        .filter(h => h.length >= 3 && Math.abs(THREE.ShapeUtils.area(h)) > 1e-6);

      let newFaces = null;
      if (offsetContour.length >= 3 && Math.abs(THREE.ShapeUtils.area(offsetContour)) > 1e-6) {
        try {
          newFaces = THREE.ShapeUtils.triangulateShape(offsetContour, offsetHoles);
        } catch {
          newFaces = null;
        }
      }

      let topVertCount = 0;
      if (Array.isArray(newFaces) && newFaces.length > 0) {
        anyRetriangulated = true;
        const allOffset = offsetContour.concat(...offsetHoles);
        for (let f = 0; f < newFaces.length; f++) {
          const face = newFaces[f];
          const p0 = allOffset[face[0]];
          const p1 = allOffset[face[1]];
          const p2 = allOffset[face[2]];
          newPositions.push(p0.x, p0.y, depth, p1.x, p1.y, depth, p2.x, p2.y, depth);
        }
        topVertCount = newFaces.length * 3;
      } else {
        // Fallback: preserve existing top cap vertices
        for (let i = topStart; i < topStart + flenTop * 3; i++) {
          newPositions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
        }
        topVertCount = flenTop * 3;
      }

      // Side wall vertices
      const sideStart = sideGroup.start;
      const sideCount = sideGroup.count;
      for (let i = sideStart; i < sideStart + sideCount; i++) {
        newPositions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      }

      const totalLidVerts = flenBottom * 3 + topVertCount;
      updatedGroups.push({ start: curVertex, count: totalLidVerts, materialIndex: lidGroup.materialIndex ?? 0 });
      curVertex += totalLidVerts;

      updatedGroups.push({ start: curVertex, count: sideCount, materialIndex: sideGroup.materialIndex ?? 1 });
      curVertex += sideCount;
    }

    if (anyRetriangulated && newPositions.length > 0) {
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
      if (geometry.attributes.uv) geometry.deleteAttribute('uv');
      geometry.groups = updatedGroups;
      geometry.attributes.position.needsUpdate = true;
    }
  }

  pruneDegenerateTriangles(geometry);
  computeSmoothExtrudeNormals(geometry, depth, effFilletR);
  return geometry;
}

// Prune zero-area / collapsed / non-finite degenerate triangles to guarantee watertight 2-manifold STL export without slicer repair errors
export function pruneDegenerateTriangles(geometry) {
  if (!geometry || geometry.index) return geometry;
  const pos = geometry.attributes.position;
  if (!pos || pos.count < 3) return geometry;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const tri = new THREE.Triangle(vA, vB, vC);

  const isDegenerateTri = () => {
    if (
      !Number.isFinite(vA.x) || !Number.isFinite(vA.y) || !Number.isFinite(vA.z) ||
      !Number.isFinite(vB.x) || !Number.isFinite(vB.y) || !Number.isFinite(vB.z) ||
      !Number.isFinite(vC.x) || !Number.isFinite(vC.y) || !Number.isFinite(vC.z)
    ) {
      return true;
    }
    if (vA.distanceTo(vB) < 1e-4 || vB.distanceTo(vC) < 1e-4 || vC.distanceTo(vA) < 1e-4) {
      return true;
    }
    const area = tri.getArea();
    return !Number.isFinite(area) || area < 1e-7;
  };

  let hasDegen = false;
  const count = Math.floor(pos.count / 3) * 3;
  if (count !== pos.count) hasDegen = true;
  for (let i = 0; i < count; i += 3) {
    vA.fromBufferAttribute(pos, i);
    vB.fromBufferAttribute(pos, i + 1);
    vC.fromBufferAttribute(pos, i + 2);
    if (isDegenerateTri()) {
      hasDegen = true;
      break;
    }
  }
  if (!hasDegen) return geometry;

  const newPos = [];
  for (let i = 0; i < count; i += 3) {
    vA.fromBufferAttribute(pos, i);
    vB.fromBufferAttribute(pos, i + 1);
    vC.fromBufferAttribute(pos, i + 2);
    if (isDegenerateTri()) {
      continue;
    }
    newPos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  if (geometry.attributes.uv) geometry.deleteAttribute('uv');
  if (geometry.groups && geometry.groups.length > 0) geometry.clearGroups();
  geometry.computeVertexNormals();
  return geometry;
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Filter out micro-notches, hairpin slits, and sub-resolution contour folds (< 0.12mm) from font outlines
export function filterMicroNotches(pts, maxGap = 0.12, maxPerim = 1.0) {
  if (!Array.isArray(pts) || pts.length < 5) return pts;
  let cur = pts.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const n = cur.length;
    for (let i = 0; i < n; i++) {
      for (let k = 2; k <= 20 && k < n - 2; k++) {
        const j = (i + k) % n;
        const p1 = cur[i];
        const p2 = cur[j];
        const dist = dist2D(p1, p2);
        if (dist < maxGap) {
          let perim = 0;
          for (let m = 0; m < k; m++) {
            perim += dist2D(cur[(i + m) % n], cur[(i + m + 1) % n]);
          }
          if (perim > dist * 1.8 && perim < maxPerim) {
            const newPts = [];
            for (let idx = 0; idx < n; idx++) {
              if (i < j) {
                if (idx > i && idx < j) continue;
              } else {
                if (idx > i || idx < j) continue;
              }
              newPts.push(cur[idx]);
            }
            cur = newPts;
            changed = true;
            break;
          }
        }
      }
      if (changed) break;
    }
  }
  return cur;
}

// Perpendicular distance from 2D point p to line segment ab
function perpendicularDistance(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  if (l2 < 1e-12) return dist2D(p, a);
  const t = THREE.MathUtils.clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1);
  return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
}

// Recursive Ramer-Douglas-Peucker simplification on an open polyline
function ramerDouglasPeucker(pts, epsilon) {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let index = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];

  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpendicularDistance(pts[i], a, b);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const rec1 = ramerDouglasPeucker(pts.slice(0, index + 1), epsilon);
    const rec2 = ramerDouglasPeucker(pts.slice(index), epsilon);
    return rec1.slice(0, rec1.length - 1).concat(rec2);
  }
  return [a, b];
}

/**
 * Standard Ramer-Douglas-Peucker (RDP) polygon simplification algorithm.
 * Simplifies a closed 2D polygon ring within an envelope of epsilon mm.
 * Eliminates redundant collinear vertices, jitter, and sub-resolution pen-slip notches.
 */
export function simplifyPolygonRDP(pts, epsilon = 0.05) {
  if (!Array.isArray(pts) || pts.length < 4) return pts;

  // Deduplicate consecutive coincident points
  const clean = [];
  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    if (!curr || !Number.isFinite(curr.x) || !Number.isFinite(curr.y)) continue;
    if (clean.length > 0 && dist2D(curr, clean[clean.length - 1]) < 1e-5) {
      continue;
    }
    clean.push(curr);
  }
  if (clean.length > 3 && dist2D(clean[0], clean[clean.length - 1]) < 1e-5) {
    clean.pop();
  }
  const n = clean.length;
  if (n < 4) return clean;

  // For a closed ring, find the point furthest from clean[0] to split the ring into two stable open paths
  let maxD = -1;
  let splitIdx = Math.floor(n / 2);
  const p0 = clean[0];
  for (let i = 1; i < n; i++) {
    const d = dist2D(p0, clean[i]);
    if (d > maxD) {
      maxD = d;
      splitIdx = i;
    }
  }

  const path1 = clean.slice(0, splitIdx + 1);
  const path2 = clean.slice(splitIdx).concat([clean[0]]);

  const simp1 = ramerDouglasPeucker(path1, epsilon);
  const simp2 = ramerDouglasPeucker(path2, epsilon);

  const combined = simp1.slice(0, simp1.length - 1).concat(simp2.slice(0, simp2.length - 1));
  if (combined.length > 3 && perpendicularDistance(combined[0], combined[combined.length - 1], combined[1]) <= epsilon) {
    combined.shift();
  }
  return combined.length >= 3 ? combined : clean;
}

// Clean collinear points from a THREE.Shape contour and its inner holes using RDP, normalizing CCW outer / CW hole winding
export function cleanCollinearShape(shape, epsilon = 0.05) {
  if (!shape || typeof shape.extractPoints !== 'function') return shape;
  const { shape: outerPts, holes: holesPts } = shape.extractPoints(12);
  const cleanOuter = simplifyPolygonRDP(outerPts, epsilon);
  if (!cleanOuter || cleanOuter.length < 3 || Math.abs(THREE.ShapeUtils.area(cleanOuter)) <= 1e-6) {
    return shape;
  }

  const outerRing = cleanOuter.map(p => (p.isVector2 ? p.clone() : new THREE.Vector2(p.x, p.y)));
  if (THREE.ShapeUtils.isClockWise(outerRing)) {
    outerRing.reverse();
  }
  // Explicitly close the outer polygon ring so .curves contains the final closing segment
  outerRing.push(outerRing[0].clone());
  const newShape = new THREE.Shape(outerRing);

  if (Array.isArray(holesPts)) {
    holesPts.forEach(hPts => {
      const cleanH = simplifyPolygonRDP(hPts, epsilon);
      if (cleanH && cleanH.length >= 3 && Math.abs(THREE.ShapeUtils.area(cleanH)) > 1e-6) {
        const holeRing = cleanH.map(p => (p.isVector2 ? p.clone() : new THREE.Vector2(p.x, p.y)));
        if (!THREE.ShapeUtils.isClockWise(holeRing)) {
          holeRing.reverse();
        }
        holeRing.push(holeRing[0].clone());
        newShape.holes.push(new THREE.Path(holeRing));
      }
    });
  }
  return newShape;
}

// Mirror 2D curve on X axis (x -> -x) with curve direction reversal
export function mirrorCurve2DX(curve) {
  if (!curve) return curve;
  if (curve.isEllipseCurve) {
    return new THREE.EllipseCurve(
      -curve.aX || 0,
      curve.aY,
      curve.xRadius,
      curve.yRadius,
      Math.PI - curve.aEndAngle,
      Math.PI - curve.aStartAngle,
      curve.aClockwise,
      -curve.aRotation || 0
    );
  }
  if (!curve.isLineCurve && !curve.isQuadraticBezierCurve && !curve.isCubicBezierCurve) {
    return curve;
  }
  const reversed = reverseCurve(curve);
  for (const k of ['v0', 'v1', 'v2', 'v3']) {
    if (reversed[k]) reversed[k].x = -reversed[k].x || 0;
  }
  return reversed;
}

// Mirror 2D THREE.Shape on X axis
export function mirrorShape2DX(shape) {
  if (!shape) return shape;
  const newShape = new THREE.Shape();
  newShape.curves = (shape.curves || []).toReversed().map(mirrorCurve2DX);
  if (newShape.curves.length > 0) {
    newShape.currentPoint.copy(newShape.curves[newShape.curves.length - 1].getPoint(1));
  }
  newShape.holes = (shape.holes || []).map(h => {
    const newHole = new THREE.Path();
    newHole.curves = (h.curves || []).toReversed().map(mirrorCurve2DX);
    if (newHole.curves.length > 0) {
      newHole.currentPoint.copy(newHole.curves[newHole.curves.length - 1].getPoint(1));
    }
    return newHole;
  });
  return newShape;
}

// Translate 2D vector curve by (dx, dy)
export function translateCurve2D(curve, dx, dy) {
  if (!curve) return curve;
  if (curve.isEllipseCurve) {
    const translated = curve.clone();
    translated.aX += dx;
    translated.aY += dy;
    return translated;
  }
  if (!curve.isLineCurve && !curve.isQuadraticBezierCurve && !curve.isCubicBezierCurve) {
    return curve;
  }
  const translated = curve.clone();
  const offset = new THREE.Vector2(dx, dy);
  for (const k of ['v0', 'v1', 'v2', 'v3']) {
    if (translated[k]) {
      translated[k].add(offset);
    }
  }
  return translated;
}

/** Translate a 2D THREE.Shape and its holes by (dx, dy). */
export function translateShape2D(shape, dx, dy) {
  if (!shape) return shape;
  const cShape = new THREE.Shape();
  cShape.curves = (shape.curves || []).map(c => translateCurve2D(c, dx, dy));
  if (cShape.curves.length > 0) {
    cShape.currentPoint.copy(cShape.curves[cShape.curves.length - 1].getPoint(1));
  }
  (shape.holes || []).forEach(h => {
    const cHole = new THREE.Path();
    cHole.curves = (h.curves || []).map(c => translateCurve2D(c, dx, dy));
    if (cHole.curves.length > 0) {
      cHole.currentPoint.copy(cHole.curves[cHole.curves.length - 1].getPoint(1));
    }
    cShape.holes.push(cHole);
  });
  return cShape;
}

function ringToPolyCoords(pts, precision = 1e4) {
  if (!Array.isArray(pts) || pts.length < 3) return null;
  const coords = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const x = Math.round(p.x * precision) / precision || 0;
    const y = Math.round(p.y * precision) / precision || 0;
    const prev = coords[coords.length - 1];
    if (!prev || prev[0] !== x || prev[1] !== y) {
      coords.push([x, y]);
    }
  }
  if (coords.length < 3) return null;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coords.push([first[0], first[1]]);
  }
  return coords.length >= 4 ? coords : null;
}

// Helper: Convert THREE.Shape array to Polygon-Clipping MultiPolygon format
export function shapesToPolyCoords(shapes, precision = 1e4) {
  const polys = [];
  if (!Array.isArray(shapes)) return polys;

  shapes.forEach(shape => {
    if (!shape || typeof shape.extractPoints !== 'function') return;
    const { shape: outerPts, holes: holesPts } = shape.extractPoints(12);
    const outerCoords = ringToPolyCoords(outerPts, precision);
    if (!outerCoords) return;

    const poly = [outerCoords];
    if (Array.isArray(holesPts)) {
      holesPts.forEach(holePts => {
        const holeCoords = ringToPolyCoords(holePts, precision);
        if (holeCoords) poly.push(holeCoords);
      });
    }
    polys.push(poly);
  });
  return polys;
}

// Helper: Convert Polygon-Clipping MultiPolygon format back to THREE.Shape array
export function polyCoordsToShapes(multiPoly) {
  const result = [];
  if (!Array.isArray(multiPoly)) return result;

  const toVec2Ring = (ring) => {
    if (!Array.isArray(ring) || ring.length < 3) return null;
    const vecs = [];
    for (let i = 0; i < ring.length; i++) {
      const pt = ring[i];
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      const prev = vecs[vecs.length - 1];
      if (!prev || prev.x !== pt[0] || prev.y !== pt[1]) {
        vecs.push(new THREE.Vector2(pt[0], pt[1]));
      }
    }
    if (vecs.length > 3 && vecs[0].equals(vecs[vecs.length - 1])) {
      vecs.pop();
    }
    if (vecs.length < 3 || Math.abs(THREE.ShapeUtils.area(vecs)) <= 1e-8) return null;
    return vecs;
  };

  multiPoly.forEach(polyCoords => {
    if (!Array.isArray(polyCoords) || polyCoords.length === 0) return;
    const outerVecs = toVec2Ring(polyCoords[0]);
    if (!outerVecs) return;
    if (THREE.ShapeUtils.isClockWise(outerVecs)) outerVecs.reverse();
    outerVecs.push(outerVecs[0].clone());

    const shape = new THREE.Shape(outerVecs);
    for (let h = 1; h < polyCoords.length; h++) {
      const holeVecs = toVec2Ring(polyCoords[h]);
      if (holeVecs) {
        if (!THREE.ShapeUtils.isClockWise(holeVecs)) holeVecs.reverse();
        holeVecs.push(holeVecs[0].clone());
        shape.holes.push(new THREE.Path(holeVecs));
      }
    }
    result.push(shape);
  });
  return result;
}

// Pure 2D Point-in-Polygon Containment Test (Ray-casting Algorithm)
export function pointInPolygon(point, vs) {
  if (!point || !Array.isArray(vs) || vs.length < 3) return false;
  const x = point.x !== undefined ? point.x : point[0];
  const y = point.y !== undefined ? point.y : point[1];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  let inside = false;

  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i].x !== undefined ? vs[i].x : vs[i][0];
    const yi = vs[i].y !== undefined ? vs[i].y : vs[i][1];
    const xj = vs[j].x !== undefined ? vs[j].x : vs[j][0];
    const yj = vs[j].y !== undefined ? vs[j].y : vs[j][1];

    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }

  return inside;
}

function sampleCurvesForOffset(curves) {
  const pts = [];
  for (let i = 0; i < curves.length; i++) {
    const c = curves[i];
    if (!c) continue;
    if (c.isLineCurve) {
      if (pts.length === 0) pts.push(c.v1.clone());
      pts.push(c.v2.clone());
    } else {
      const segPts = c.getPoints(12);
      const startIdx = pts.length === 0 ? 0 : 1;
      for (let j = startIdx; j < segPts.length; j++) {
        pts.push(segPts[j]);
      }
    }
  }
  return pts;
}

// Bolden 2D vector curve contour with wavefront edge-collapse offsetting & topological loop cleanup
export function offsetPathCurves(curves, offset) {
  if (!Number.isFinite(offset) || Math.abs(offset) < 1e-6 || !Array.isArray(curves) || curves.length === 0) {
    return curves;
  }

  const rawPts = sampleCurvesForOffset(curves);
  const ring = buildRingData(rawPts, false);
  if (!ring || Math.abs(THREE.ShapeUtils.area(ring.pts)) <= 1e-8) return curves;

  const shift = -offset;
  const isShrink = shift > 0;
  const absOffset = Math.abs(shift);
  const offsetPts = computeOffsetRing(ring, shift);

  if (isShrink) {
    let posEdges = 0;
    let negEdges = 0;
    const n = ring.pts.length;
    for (let i = 0; i < n; i++) {
      const p0 = offsetPts[i];
      const p1 = offsetPts[(i + 1) % n];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      if (dx * dx + dy * dy <= 1e-10) continue;
      const sLen = dx * ring.tx[i] + dy * ring.ty[i];
      if (sLen > 1e-4) posEdges++;
      else if (sLen < -1e-4) negEdges++;
    }
    if (posEdges === 0 || (n <= 4 && negEdges > 0)) {
      return [];
    }
  }

  const pushDedup = (arr, pt) => {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
    if (arr.length === 0 || Math.hypot(pt.x - arr[arr.length - 1].x, pt.y - arr[arr.length - 1].y) >= 1e-4) {
      arr.push({ x: pt.x, y: pt.y });
    }
  };

  const dedupPts = [];
  const nRing = ring.pts.length;
  const miterLimit = 1.8 * absOffset;
  for (let i = 0; i < offsetPts.length; i++) {
    const p = offsetPts[i];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;

    if (!isShrink && i < nRing) {
      const e1 = (i - 1 + nRing) % nRing;
      const e2 = i;
      const crossTurn = (ring.tx[e1] * ring.ty[e2] - ring.ty[e1] * ring.tx[e2]) * (-ring.outSign);
      const prevOff = offsetPts[e1];
      const sameAsPrev = prevOff && Math.hypot(p.x - prevOff.x, p.y - prevOff.y) < 1e-4;
      const v = ring.pts[i];
      const distFromCorner = Math.hypot(p.x - v.x, p.y - v.y);

      if (!sameAsPrev && crossTurn > 1e-4 && distFromCorner > miterLimit + 1e-3) {
        const n1x = ring.nx[e1];
        const n1y = ring.ny[e1];
        const n2x = ring.nx[e2];
        const n2y = ring.ny[e2];
        let bx = n1x + n2x;
        let by = n1y + n2y;
        let bLen = Math.hypot(bx, by);
        if (bLen < 0.05) {
          bx = ring.tx[e1] - ring.tx[e2];
          by = ring.ty[e1] - ring.ty[e2];
          bLen = Math.hypot(bx, by);
        }
        if (bLen > 1e-6) {
          bx /= bLen;
          by /= bLen;
          const det1 = n1x * by - n1y * bx;
          const det2 = bx * n2y - by * n2x;
          if (Math.abs(det1) > 1e-4 && Math.abs(det2) > 1e-4) {
            const q1 = {
              x: v.x + (absOffset * by - n1y * miterLimit) / det1,
              y: v.y + (n1x * miterLimit - absOffset * bx) / det1
            };
            const q2 = {
              x: v.x + (miterLimit * n2y - by * absOffset) / det2,
              y: v.y + (bx * absOffset - miterLimit * n2x) / det2
            };
            pushDedup(dedupPts, q1);
            pushDedup(dedupPts, q2);
            continue;
          }
        }
      }
    }

    pushDedup(dedupPts, p);
  }
  if (
    dedupPts.length > 3 &&
    Math.hypot(dedupPts[0].x - dedupPts[dedupPts.length - 1].x, dedupPts[0].y - dedupPts[dedupPts.length - 1].y) < 1e-4
  ) {
    dedupPts.pop();
  }
  if (dedupPts.length < 3) return isShrink ? [] : curves;

  const dedupArea = THREE.ShapeUtils.area(dedupPts);
  if (isShrink && ((dedupArea < 0) !== ring.isCW || Math.abs(dedupArea) < 1e-4)) {
    return [];
  }

  let finalPts = dedupPts;
  if (dedupPts.length > 4) {
    try {
      const qCoord = (v) => Math.round(v * 1e5) / 1e5;
      const polyRing = dedupPts.map(p => [qCoord(p.x), qCoord(p.y)]);
      polyRing.push(polyRing[0]);
      const cleaned = polygonClipping.union([polyRing]);
      let bestRing = null;
      let bestArea = 0;
      for (let m = 0; m < cleaned.length; m++) {
        const poly = cleaned[m];
        if (!poly || !poly[0] || poly[0].length < 4) continue;
        const candidate = poly[0].slice(0, -1).map(([x, y]) => new THREE.Vector2(x, y));
        if (candidate.length >= 3) {
          const area = Math.abs(THREE.ShapeUtils.area(candidate));
          if (area > bestArea) {
            bestArea = area;
            bestRing = candidate;
          }
        }
      }
      if (bestRing && bestRing.length >= 3 && bestArea > 1e-4) {
        if (THREE.ShapeUtils.isClockWise(bestRing) !== ring.isCW) {
          bestRing.reverse();
        }
        finalPts = bestRing;
      } else if (isShrink) {
        return [];
      }
    } catch {
      // Fall back to wavefront-cleaned points if topological union fails on degenerate input
    }
  }

  const finalVecs = finalPts.map(p => new THREE.Vector2(p.x, p.y));
  finalVecs.push(finalVecs[0].clone());
  return new THREE.Path(finalVecs).curves;
}

// Built-in Thread Standards Specifications (Diameter in mm, Pitch in mm)
export const DEFAULT_THREAD_STANDARDS = {
  '1/4-20':      { name: '1/4"-20 UNC (Camera/Tripod Mount)', majorDia: 6.35, pitch: 1.27 },
  'broom-3/4-5': { name: '3/4"-5 TPI Broom Handle (Knuckle/ACME)', majorDia: 19.05, pitch: 5.08, threadForm: 'knuckle' },
  'm8':          { name: 'M8 x 1.25 Metric',                    majorDia: 8.00, pitch: 1.25 },
  'm6':          { name: 'M6 x 1.0 Metric',                    majorDia: 6.00, pitch: 1.00 },
  'm5':          { name: 'M5 x 0.8 Metric',                    majorDia: 5.00, pitch: 0.80 },
  'm4':          { name: 'M4 x 0.7 Metric',                    majorDia: 4.00, pitch: 0.70 },
  'm3':          { name: 'M3 x 0.5 Metric',                    majorDia: 3.00, pitch: 0.50 },
  '10-24':       { name: '#10-24 UNC Machine Screw',           majorDia: 4.83, pitch: 1.06 },
  '8-32':        { name: '#8-32 UNC Machine Screw',            majorDia: 4.17, pitch: 0.79375 },
  'custom':      { name: 'Custom Diameter',                    majorDia: 6.35, pitch: 1.27 }
};

export function normalizeThreadStandard(val) {
  if (!val) return '1/4-20';
  const v = String(val).toLowerCase().trim();
  if (v === 'broom' || v === 'broom-handle' || v === 'broom_handle' || v === '3/4-5' || v === '3/4-5-broom' || v === 'broom-3/4-5' || v === 'broomstick' || v === 'broom-thread') {
    return 'broom-3/4-5';
  }
  if (v === '1/4' || v === '1/4-20' || v === '1/4"-20') return '1/4-20';
  if (v === '10-24' || v === '#10-24') return '10-24';
  if (v === '8-32' || v === '#8-32') return '8-32';
  return v;
}

/**
 * Resolve effective screw depth ratio: engraved mode caps screw sockets at 90% of
 * floor thickness so pockets remain blind underneath carved glyphs.
 */
export function getEffectiveScrewDepthRatio(fillMode = 'embossed', depthRatio = 0.80) {
  const clamped = Number.isFinite(Number(depthRatio))
    ? THREE.MathUtils.clamp(Number(depthRatio), 0.25, 1.0)
    : 0.80;
  return fillMode === 'engraved' ? Math.min(clamped, 0.90) : clamped;
}

/**
 * Compute screw hole depth, blind ceiling Z, and plug roof offset so blind
 * screw sockets have a solid printable roof separating ceiling from capMesh.
 */
export function getScrewHoleDimensions(baseplateThickness, depthRatio = 0.85) {
  const safeThick = Number.isFinite(Number(baseplateThickness)) ? Math.max(0.05, Number(baseplateThickness)) : 2.0;
  const safeRatio = Number.isFinite(Number(depthRatio))
    ? THREE.MathUtils.clamp(Number(depthRatio), 0.05, 1.0)
    : 0.85;
  const isThroughHole = safeRatio >= 0.999;
  const holeDepth = Math.max(0.05, safeThick * safeRatio);

  if (isThroughHole) {
    return {
      isThroughHole: true,
      holeDepth: safeThick,
      ceilingZ: safeThick,
      plugTopZ: safeThick,
      roofThickness: 0,
      capDepth: 0
    };
  }

  const remainingAboveHole = Math.max(0, safeThick - holeDepth);
  let ceilingZ = holeDepth;
  let plugTopZ = holeDepth;
  if (remainingAboveHole >= 0.05) {
    const roofThickness = Math.min(0.4, remainingAboveHole * 0.5);
    plugTopZ = holeDepth + roofThickness;
  } else {
    ceilingZ = Math.max(0.01, holeDepth - 0.02);
    plugTopZ = holeDepth;
  }

  return {
    isThroughHole: false,
    holeDepth,
    ceilingZ,
    plugTopZ,
    roofThickness: plugTopZ - ceilingZ,
    capDepth: Math.max(0, safeThick - plugTopZ)
  };
}

/**
 * Compute horizontal center-to-center positions for 1..6 screw holes across baseplate width.
 */
export function getScrewHolePositions(
  innerWidth,
  innerHeight,
  count = 1,
  outerRadius = 4.2,
  spacingMode = 'auto',
  customSpacing = 40.0,
  extraEdgeClearance = {},
  unit = 'mm'
) {
  const safeW = Number.isFinite(Number(innerWidth)) ? Math.max(0, Number(innerWidth)) : 0;
  const safeH = Number.isFinite(Number(innerHeight)) ? Math.max(0, Number(innerHeight)) : 0;
  const rawCount = Number.isFinite(Number(count)) ? Math.round(Number(count)) : 1;
  const safeCount = THREE.MathUtils.clamp(rawCount, 1, 6);
  const safeOuterR = Number.isFinite(Number(outerRadius)) ? Math.max(0.5, Number(outerRadius)) : 4.2;

  const safeLeft = Math.max(0, Number(extraEdgeClearance?.left) || 0);
  const safeRight = Math.max(0, Number(extraEdgeClearance?.right) || 0);
  const safeTop = Math.max(0, Number(extraEdgeClearance?.top) || 0);
  const safeBottom = Math.max(0, Number(extraEdgeClearance?.bottom) || 0);

  const edgeClearance = safeOuterR + 1.0;
  const minSpacing = safeOuterR * 2 + 1.0;
  const hw = safeW / 2;
  const hh = safeH / 2;

  const minX = -hw + safeLeft + edgeClearance;
  const maxX = hw - safeRight - edgeClearance;
  const minY = -hh + safeBottom + edgeClearance;
  const maxY = hh - safeTop - edgeClearance;

  if (hw <= 0 || hh <= 0 || minY > maxY || minX > maxX) {
    return {
      positions: [],
      effectiveSpacing: 0,
      minSpacing,
      maxSpacing: 0,
      warning: 'Baseplate is too small for the selected screw diameter.'
    };
  }

  const centerX = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  if (safeCount === 1) {
    return {
      positions: [{ x: centerX, y: cy }],
      effectiveSpacing: 0,
      minSpacing,
      maxSpacing: 0,
      warning: ''
    };
  }

  const usableSpan = maxX - minX;
  const maxSpacing = usableSpan / (safeCount - 1);

  if (maxSpacing < minSpacing - 1e-4) {
    const fitCount = Math.max(1, Math.floor(usableSpan / minSpacing) + 1);
    const positions = [];
    if (fitCount === 1) {
      positions.push({ x: centerX, y: cy });
      return {
        positions,
        effectiveSpacing: 0,
        minSpacing,
        maxSpacing: 0,
        warning: `Baseplate only fits 1 screw hole of this size (requested ${safeCount}).`
      };
    }
    const fitSpacing = usableSpan / (fitCount - 1);
    const startX = centerX - ((fitCount - 1) * fitSpacing) / 2;
    for (let i = 0; i < fitCount; i++) {
      positions.push({ x: startX + i * fitSpacing, y: cy });
    }
    return {
      positions,
      effectiveSpacing: fitSpacing,
      minSpacing,
      maxSpacing: fitSpacing,
      warning: `Baseplate width fits ${fitCount} of ${safeCount} requested screw holes cleanly.`
    };
  }

  let effectiveSpacing;
  let warning = '';
  if (spacingMode === 'custom') {
    const reqSpacing = Number.isFinite(Number(customSpacing)) ? Number(customSpacing) : minSpacing;
    effectiveSpacing = THREE.MathUtils.clamp(reqSpacing, minSpacing, maxSpacing);
    if (reqSpacing < minSpacing - 0.05) {
      warning = `Spacing increased to ${formatUnitValue(minSpacing, unit)} minimum to keep threads separated.`;
    } else if (reqSpacing > maxSpacing + 0.05) {
      warning = `Spacing capped at ${formatUnitValue(maxSpacing, unit)} to stay inside the baseplate edges.`;
    }
  } else {
    const targetSpan = safeCount === 2
      ? Math.max(minSpacing, Math.min(usableSpan, usableSpan * 0.75))
      : Math.max(minSpacing * (safeCount - 1), Math.min(usableSpan, usableSpan * 0.85));
    effectiveSpacing = targetSpan / (safeCount - 1);
  }

  const totalSpan = effectiveSpacing * (safeCount - 1);
  const startX = centerX - totalSpan / 2;
  const positions = [];
  for (let i = 0; i < safeCount; i++) {
    positions.push({ x: startX + i * effectiveSpacing, y: cy });
  }

  return {
    positions,
    effectiveSpacing,
    minSpacing,
    maxSpacing,
    warning
  };
}

/**
 * Resolve and clamp a thread standard specification (including custom diameter/pitch).
 */
export function resolveThreadSpec(threadStandard, threadStandards) {
  const normKey = normalizeThreadStandard(threadStandard);
  let rawSpec = null;
  if (threadStandards && typeof threadStandards === 'object') {
    rawSpec = threadStandards[threadStandard] || threadStandards[normKey] || null;
    if (!rawSpec && normKey === 'custom' && ('majorDia' in threadStandards || 'pitch' in threadStandards)) {
      rawSpec = threadStandards;
    }
  }
  const fallbackBase = DEFAULT_THREAD_STANDARDS[threadStandard] ||
    DEFAULT_THREAD_STANDARDS[normKey] ||
    DEFAULT_THREAD_STANDARDS['1/4-20'];
  const spec = rawSpec || fallbackBase;

  const isCustom = normKey === 'custom';
  const parseFinite = (val, fallback) => {
    if (val === undefined || val === null || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  const rawDia = parseFinite(spec.majorDia, fallbackBase.majorDia ?? 6.35);
  const rawPitch = parseFinite(spec.pitch, fallbackBase.pitch ?? 1.27);

  const majorDia = isCustom
    ? THREE.MathUtils.clamp(rawDia, 1.5, 50)
    : Math.max(1.0, rawDia);
  const pitch = isCustom
    ? THREE.MathUtils.clamp(rawPitch, 0.25, 10)
    : Math.max(0.1, rawPitch);

  const threadForm = spec.threadForm || fallbackBase.threadForm || 'standard';
  const defaultDepthRatio = (threadForm === 'knuckle' || threadForm === 'acme') ? 0.50 : 0.54;
  const rawDepthRatio = parseFinite(spec.depthRatio, fallbackBase.depthRatio ?? defaultDepthRatio);
  const depthRatio = THREE.MathUtils.clamp(rawDepthRatio, 0.1, 0.9);
  const name = spec.name || fallbackBase.name || String(threadStandard || '1/4-20');

  return { name, majorDia, pitch, threadForm, depthRatio };
}

// Generate Watertight Tapped Helical Thread Socket Geometry
export function generateScrewThreadPlug(threadStandard, mountHoleOffset, baseplateThickness, mountHoleDepthRatio, threadStandards, material) {
  const spec = resolveThreadSpec(threadStandard, threadStandards);
  const safeOffset = Number.isFinite(Number(mountHoleOffset)) ? Number(mountHoleOffset) : 0;
  const safeThick = Number.isFinite(Number(baseplateThickness)) ? Math.max(0.05, Number(baseplateThickness)) : 2.0;
  const safeRatio = Number.isFinite(Number(mountHoleDepthRatio))
    ? THREE.MathUtils.clamp(Number(mountHoleDepthRatio), 0.05, 1.0)
    : 0.9;
  const pitch = spec.pitch;
  const majorDia = Math.max(1.0, spec.majorDia + safeOffset);
  const { isThroughHole, ceilingZ, plugTopZ } = getScrewHoleDimensions(safeThick, safeRatio);

  const majorR = majorDia / 2;
  const threadDepthRatio = spec.depthRatio;
  const minorR = THREE.MathUtils.clamp(majorR - (pitch * threadDepthRatio), 0.25, Math.max(0.25, majorR - 0.1));
  const wallThick = 1.0;
  const outerR = majorR + wallThick;

  const segments = 64;
  const turns = ceilingZ / pitch;
  const rings = Math.min(320, Math.max(8, Math.floor(turns * 16)));

  const geom = new THREE.BufferGeometry();
  const positions = [];
  const indices = [];

  const getThreadRadius = (z, angle) => {
    const phase = (z / pitch) * Math.PI * 2 - angle;
    if (spec.threadForm === 'acme') {
      const s = Math.sin(phase);
      const trapezoid = THREE.MathUtils.clamp(s * 1.6, -1, 1);
      return minorR + (majorR - minorR) * ((trapezoid + 1) / 2);
    }
    const toothPhase = (Math.sin(phase) + 1) / 2;
    return minorR + (majorR - minorR) * toothPhase;
  };

  const pushCircleRing = (radiusOrFn, z) => {
    const startIdx = positions.length / 3;
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      const rad = typeof radiusOrFn === 'function' ? radiusOrFn(angle) : radiusOrFn;
      positions.push(Math.cos(angle) * rad, Math.sin(angle) * rad, z);
    }
    return startIdx;
  };

  // Ring Group A: Inner Thread Surface Vertices (Z=0 to Z=ceilingZ)
  const idxInnerStart = 0;
  for (let r = 0; r <= rings; r++) {
    const z = (r / rings) * ceilingZ;
    pushCircleRing(angle => getThreadRadius(z, angle), z);
  }

  // Ring Group B: Outer Plug Cylinder Wall Vertices (Z=0 to Z=plugTopZ)
  const idxOuterStart = positions.length / 3;
  for (let r = 0; r <= rings; r++) {
    const z = (r / rings) * plugTopZ;
    pushCircleRing(outerR, z);
  }

  // Ring Group C: Dedicated Bottom Annulus vertices (Z=0) for crisp -Z normals
  const idxBotIn = pushCircleRing(angle => getThreadRadius(0, angle), 0);
  const idxBotOut = pushCircleRing(outerR, 0);

  // --- TRIANGLES ---

  // 1. Inner Thread Surface (Facing Inward toward screw axis)
  for (let r = 0; r < rings; r++) {
    const r1 = idxInnerStart + r * segments;
    const r2 = idxInnerStart + (r + 1) * segments;
    for (let s = 0; s < segments; s++) {
      const sNext = (s + 1) % segments;
      indices.push(r1 + s, r2 + s, r1 + sNext);
      indices.push(r1 + sNext, r2 + s, r2 + sNext);
    }
  }

  // 2. Outer Plug Cylinder Wall (Facing Outward)
  for (let r = 0; r < rings; r++) {
    const r1 = idxOuterStart + r * segments;
    const r2 = idxOuterStart + (r + 1) * segments;
    for (let s = 0; s < segments; s++) {
      const sNext = (s + 1) % segments;
      indices.push(r1 + s, r1 + sNext, r2 + s);
      indices.push(r1 + sNext, r2 + sNext, r2 + s);
    }
  }

  // 3. Bottom Ring Annulus at Z=0 (Facing -Z)
  for (let s = 0; s < segments; s++) {
    const sNext = (s + 1) % segments;
    const in1 = idxBotIn + s;
    const in2 = idxBotIn + sNext;
    const out1 = idxBotOut + s;
    const out2 = idxBotOut + sNext;
    indices.push(in1, in2, out1);
    indices.push(in2, out2, out1);
  }

  if (isThroughHole) {
    // 4a. Top Annulus at Z=plugTopZ (Facing +Z, open center bore)
    const idxTopIn = pushCircleRing(angle => getThreadRadius(ceilingZ, angle), plugTopZ);
    const idxTopOut = pushCircleRing(outerR, plugTopZ);
    for (let s = 0; s < segments; s++) {
      const sNext = (s + 1) % segments;
      const in1 = idxTopIn + s;
      const in2 = idxTopIn + sNext;
      const out1 = idxTopOut + s;
      const out2 = idxTopOut + sNext;
      indices.push(in1, out1, in2);
      indices.push(in2, out1, out2);
    }
  } else {
    // 4b. Top Flat Disc at Z=plugTopZ (Facing +Z, sealed under capMesh)
    const idxTopOut = pushCircleRing(outerR, plugTopZ);
    const idxTopCenter = positions.length / 3;
    positions.push(0, 0, plugTopZ);
    for (let s = 0; s < segments; s++) {
      const sNext = (s + 1) % segments;
      indices.push(idxTopCenter, idxTopOut + s, idxTopOut + sNext);
    }

    // 5. Blind Hole Ceiling Disc at Z=ceilingZ (Facing -Z into hole)
    const idxCeilIn = pushCircleRing(angle => getThreadRadius(ceilingZ, angle), ceilingZ);
    const idxCeilCenter = positions.length / 3;
    positions.push(0, 0, ceilingZ);
    for (let s = 0; s < segments; s++) {
      const sNext = (s + 1) % segments;
      indices.push(idxCeilIn + s, idxCeilCenter, idxCeilIn + sNext);
    }
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  return new THREE.Mesh(geom, material);
}

/**
 * Build a 3D CAD dimension ruler around an axis-aligned bounding box (Box3).
 * Generates calibrated X, Y, and Z ruler baselines, major/minor tick marks,
 * projection extension lines, and callout labels.
 */
export function buildRulerGroup(box, unit = 'mm', options = {}) {
  const group = new THREE.Group();
  group.name = 'viewport-ruler-group';
  if (!box || typeof box.isEmpty !== 'function' || box.isEmpty()) return group;

  const min = box.min;
  const max = box.max;
  if (
    !Number.isFinite(min.x) || !Number.isFinite(min.y) || !Number.isFinite(min.z) ||
    !Number.isFinite(max.x) || !Number.isFinite(max.y) || !Number.isFinite(max.z)
  ) {
    return group;
  }

  const size = box.getSize(new THREE.Vector3());
  if (!Number.isFinite(size.x) || !Number.isFinite(size.y) || (size.x <= 1e-3 && size.y <= 1e-3)) return group;

  const isIn = unit === 'in';
  const unitScale = isIn ? MM_PER_INCH : 1.0;
  const unitSuffix = isIn ? ' in' : ' mm';
  const decimals = isIn ? 2 : 1;

  const margin = Math.max(4.0, Math.min(14.0, Math.min(size.x, size.y) * 0.1));
  const zBed = Math.min(0, min.z);

  const rulerColor = options.color !== undefined ? options.color : 0x38bdf8;
  const extColor = options.extensionColor !== undefined ? options.extensionColor : 0x64748b;
  const majorTickLen = Math.max(2.5, Math.min(5.0, margin * 0.45));
  const minorTickLen = majorTickLen * 0.55;

  const linePositions = [];
  const extPositions = [];

  const addSeg = (arr, x1, y1, z1, x2, y2, z2) => {
    arr.push(x1, y1, z1, x2, y2, z2);
  };

  // Determine tick intervals with cap against pathological box spans
  const computeStepPair = (span) => {
    let major, minor, ticksPerMajor;
    if (isIn) {
      const spanIn = span / MM_PER_INCH;
      const majorIn = (spanIn > 8) ? 2.0 : ((spanIn > 3) ? 1.0 : 0.5);
      ticksPerMajor = 4;
      major = majorIn * MM_PER_INCH;
      minor = major / ticksPerMajor;
    } else if (span > 250) {
      major = 50;
      minor = 10;
      ticksPerMajor = 5;
    } else if (span > 100) {
      major = 20;
      minor = 5;
      ticksPerMajor = 4;
    } else if (span > 40) {
      major = 10;
      minor = 2;
      ticksPerMajor = 5;
    } else {
      major = 5;
      minor = 1;
      ticksPerMajor = 5;
    }
    while (span / minor > 400) {
      major *= 2;
      minor *= 2;
    }
    return { major, minor, ticksPerMajor };
  };

  const xStep = computeStepPair(size.x);

  // 1. X-Axis Ruler (Width) along Y = min.y - margin
  const rxY = min.y - margin;
  addSeg(linePositions, min.x, rxY, zBed, max.x, rxY, zBed);
  addSeg(extPositions, min.x, min.y, zBed, min.x, rxY - majorTickLen * 0.5, zBed);
  addSeg(extPositions, max.x, min.y, zBed, max.x, rxY - majorTickLen * 0.5, zBed);

  const xTicks = Math.floor((size.x + 1e-4) / xStep.minor);
  for (let i = 0; i <= xTicks; i++) {
    const curX = min.x + i * xStep.minor;
    const isMajor = (i % xStep.ticksPerMajor) === 0;
    const tickLen = isMajor ? majorTickLen : minorTickLen;
    addSeg(linePositions, curX, rxY, zBed, curX, rxY - tickLen, zBed);
  }
  if (size.x - xTicks * xStep.minor > 1e-3) {
    addSeg(linePositions, max.x, rxY, zBed, max.x, rxY - majorTickLen, zBed);
  }

  // 2. Y-Axis Ruler (Height) along X = min.x - margin
  const ryX = min.x - margin;
  addSeg(linePositions, ryX, min.y, zBed, ryX, max.y, zBed);
  addSeg(extPositions, min.x, min.y, zBed, ryX - majorTickLen * 0.5, min.y, zBed);
  addSeg(extPositions, min.x, max.y, zBed, ryX - majorTickLen * 0.5, max.y, zBed);

  const yStep = computeStepPair(size.y);
  const yTicks = Math.floor((size.y + 1e-4) / yStep.minor);
  for (let i = 0; i <= yTicks; i++) {
    const curY = min.y + i * yStep.minor;
    const isMajor = (i % yStep.ticksPerMajor) === 0;
    const tickLen = isMajor ? majorTickLen : minorTickLen;
    addSeg(linePositions, ryX, curY, zBed, ryX - tickLen, curY, zBed);
  }
  if (size.y - yTicks * yStep.minor > 1e-3) {
    addSeg(linePositions, ryX, max.y, zBed, ryX - majorTickLen, max.y, zBed);
  }

  // 3. Z-Axis Thickness / Depth Indicator at corner (min.x - margin, min.y - margin)
  if (size.z > 0.1) {
    const rzX = min.x - margin;
    const rzY = min.y - margin;
    addSeg(linePositions, rzX, rzY, min.z, rzX, rzY, max.z);
    addSeg(linePositions, rzX - majorTickLen * 0.5, rzY, min.z, rzX + majorTickLen * 0.5, rzY, min.z);
    addSeg(linePositions, rzX - majorTickLen * 0.5, rzY, max.z, rzX + majorTickLen * 0.5, rzY, max.z);
  }

  // Build line segments
  if (linePositions.length > 0) {
    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: rulerColor,
      linewidth: 2,
      depthTest: true,
      transparent: true,
      opacity: 0.95
    });
    group.add(new THREE.LineSegments(lineGeom, lineMat));
  }

  if (extPositions.length > 0) {
    const extGeom = new THREE.BufferGeometry();
    extGeom.setAttribute('position', new THREE.Float32BufferAttribute(extPositions, 3));
    const extMat = new THREE.LineBasicMaterial({
      color: extColor,
      linewidth: 1,
      transparent: true,
      opacity: 0.45,
      depthTest: true
    });
    group.add(new THREE.LineSegments(extGeom, extMat));
  }

  // 4. Dimension & Tick Measurement Labels (Canvas 2D, browser-only)
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const isLight = options.theme === 'light';
    const endColor = isLight ? '#0369a1' : '#38bdf8';
    const zEndColor = isLight ? '#b45309' : '#f59e0b';
    const tickColor = isLight ? '#334155' : '#cbd5e1';

    const makeEndLabelSprite = (text, textColor = endColor) => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = 'bold 36px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = textColor;
        ctx.fillText(text, 128, 32);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.minFilter = THREE.LinearFilter;
      const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      const endSpriteH = Math.max(2.6, Math.min(4.6, majorTickLen * 1.15));
      const endSpriteW = endSpriteH * 4.0;
      sprite.scale.set(endSpriteW, endSpriteH, 1);
      sprite.userData.baseScale = [endSpriteW, endSpriteH, 1];
      sprite.userData.isSummaryBadge = true;
      return sprite;
    };

    const makeTickSprite = (text) => {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = '600 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = tickColor;
        ctx.fillText(text, 64, 32);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.minFilter = THREE.LinearFilter;
      const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      const tickSpriteH = Math.max(2.0, Math.min(3.4, majorTickLen * 0.82));
      const tickSpriteW = tickSpriteH * 2.0;
      sprite.scale.set(tickSpriteW, tickSpriteH, 1);
      sprite.userData.baseScale = [tickSpriteW, tickSpriteH, 1];
      sprite.userData.isTickLabel = true;
      return sprite;
    };

    const tickSpriteH = Math.max(2.0, Math.min(3.4, majorTickLen * 0.82));
    const tickSpriteW = tickSpriteH * 2.0;
    const formatTickLabel = (valMm) => {
      const val = valMm / unitScale;
      if (isIn) {
        const labelNum = Math.abs(val - Math.round(val)) < 1e-3 ? Math.round(val) : Number(val.toFixed(1));
        return `${labelNum}"`;
      }
      return `${Math.round(val)}`;
    };

    // Total width measurement at the end of the X ruler
    const labelW = (size.x / unitScale).toFixed(decimals) + unitSuffix;
    const spriteW = makeEndLabelSprite(labelW, endColor);
    spriteW.position.set(max.x, rxY - majorTickLen - spriteW.scale.y * 0.5 - 0.8, zBed);
    group.add(spriteW);

    // Total height measurement at the end of the Y ruler
    const labelH = (size.y / unitScale).toFixed(decimals) + unitSuffix;
    const spriteH = makeEndLabelSprite(labelH, endColor);
    spriteH.position.set(ryX - majorTickLen - spriteH.scale.x * 0.5 - 0.8, max.y, zBed);
    group.add(spriteH);

    // Total depth measurement at the top end of the Z axis line
    if (size.z > 0.1) {
      const labelD = (size.z / unitScale).toFixed(decimals) + unitSuffix;
      const spriteD = makeEndLabelSprite(labelD, zEndColor);
      spriteD.position.set(
        ryX - majorTickLen - spriteD.scale.x * 0.5 - 1.0,
        rxY - majorTickLen * 0.5 - 1.0,
        max.z
      );
      group.add(spriteD);
    }

    // Intermediate major-tick measurement labels along X ruler
    const xMajorCount = Math.floor(xTicks / xStep.ticksPerMajor);
    const xLabelEvery = Math.max(1, Math.ceil(xMajorCount / 8));
    const xEndExclusion = Math.max(xStep.major * 0.65, spriteW.scale.x * 0.6);
    for (let m = 0; m <= xMajorCount; m += xLabelEvery) {
      const i = m * xStep.ticksPerMajor;
      const curX = min.x + i * xStep.minor;
      const distMm = i * xStep.minor;
      if (size.x - distMm < xEndExclusion) continue;
      const tickSp = makeTickSprite(formatTickLabel(distMm));
      tickSp.position.set(curX, rxY - majorTickLen - tickSpriteH * 0.55 - 0.5, zBed);
      group.add(tickSp);
    }

    // Intermediate major-tick measurement labels along Y ruler
    const yMajorCount = Math.floor(yTicks / yStep.ticksPerMajor);
    const yLabelEvery = Math.max(1, Math.ceil(yMajorCount / 6));
    const yEndExclusion = Math.max(yStep.major * 0.65, spriteH.scale.y * 0.8);
    for (let m = 0; m <= yMajorCount; m += yLabelEvery) {
      const i = m * yStep.ticksPerMajor;
      const curY = min.y + i * yStep.minor;
      const distMm = i * yStep.minor;
      if (size.y - distMm < yEndExclusion) continue;
      const tickSp = makeTickSprite(formatTickLabel(distMm));
      tickSp.position.set(ryX - majorTickLen - tickSpriteW * 0.55 - 0.5, curY, zBed);
      group.add(tickSp);
    }
  }

  return group;
}
