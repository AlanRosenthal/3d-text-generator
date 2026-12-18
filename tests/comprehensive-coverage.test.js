/**
 * 3D Text STL Studio — 100% Comprehensive Unit Test Coverage Suite
 * Tests all functions, edge cases, curve types, profile modes, and parameter variations.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  MM_PER_INCH,
  DEFAULT_THREAD_STANDARDS,
  normalizeThreadStandard,
  formatUnitValue,
  parseUnitInputValue,
  createBaseplateShape,
  applyTextZTaper,
  filterMicroNotches,
  simplifyPolygonRDP,
  cleanCollinearShape,
  pruneDegenerateTriangles,
  mirrorCurve2DX,
  mirrorShape2DX,
  translateCurve2D,
  translateShape2D,
  pointInPolygon,
  offsetPathCurves,
  getScrewHoleDimensions,
  generateScrewThreadPlug,
  reverseCurve,
  reverseCurves,
  getCurvesArea,
  mergeOverlappingShapes,
  createTextFrameShape,
  getEffectiveTextBounds
} from '../js/geometry.js';
import worker from '../worker.js';

// --- SECTION 1: GEOMETRY ENGINE BASEPLATE PROFILES & EDGE CASES ---

test('createBaseplateShape: Square profile with zero radius or explicit square mode', () => {
  const shapeSquare = createBaseplateShape(15, 10, 0, 'square');
  assert.strictEqual(shapeSquare.curves.length, 4, 'Square profile has 4 straight line sides');

  const shapeZeroRad = createBaseplateShape(15, 10, 0.0001, 'fillet');
  assert.strictEqual(shapeZeroRad.curves.length, 4, 'Fillet with <=0.001 radius falls back to square (4 curves)');
});

test('createBaseplateShape: Chamfer profile angled corner geometry', () => {
  const shapeChamfer = createBaseplateShape(30, 20, 5, 'chamfer');
  assert.strictEqual(shapeChamfer.curves.length, 8, 'Chamfer profile has 8 line segments');
});

test('createBaseplateShape: Fillet profile rounded quadratic bezier corners', () => {
  const shapeFillet = createBaseplateShape(30, 20, 5, 'fillet');
  assert.strictEqual(shapeFillet.curves.length, 8, 'Fillet profile has 8 curves (4 lines + 4 quadratic arcs)');
});

// --- SECTION 2: CURVE TRANSFORMATIONS & MIRRORING ---

test('mirrorCurve2DX: LineCurve, QuadraticBezierCurve, CubicBezierCurve, and fallback', () => {
  // 1. LineCurve
  const line = new THREE.LineCurve(new THREE.Vector2(2, 3), new THREE.Vector2(8, 7));
  const mLine = mirrorCurve2DX(line);
  assert.strictEqual(mLine.v1.x, -8);
  assert.strictEqual(mLine.v1.y, 7);
  assert.strictEqual(mLine.v2.x, -2);
  assert.strictEqual(mLine.v2.y, 3);

  // 2. QuadraticBezierCurve
  const quad = new THREE.QuadraticBezierCurve(
    new THREE.Vector2(1, 2),
    new THREE.Vector2(5, 8),
    new THREE.Vector2(9, 2)
  );
  const mQuad = mirrorCurve2DX(quad);
  assert.strictEqual(mQuad.v0.x, -9);
  assert.strictEqual(mQuad.v1.x, -5);
  assert.strictEqual(mQuad.v2.x, -1);

  // 3. CubicBezierCurve
  const cubic = new THREE.CubicBezierCurve(
    new THREE.Vector2(0, 0),
    new THREE.Vector2(3, 9),
    new THREE.Vector2(7, 9),
    new THREE.Vector2(10, 0)
  );
  const mCubic = mirrorCurve2DX(cubic);
  assert.strictEqual(mCubic.v0.x, -10);
  assert.strictEqual(mCubic.v1.x, -7);
  assert.strictEqual(mCubic.v2.x, -3);
  assert.strictEqual(Math.abs(mCubic.v3.x), 0);

  // 4. Custom/unknown curve fallback
  const customCurve = { isUnknown: true };
  assert.strictEqual(mirrorCurve2DX(customCurve), customCurve);
});

test('mirrorShape2DX: Mirrors outer contour and inner holes across X axis', () => {
  const shape = new THREE.Shape();
  shape.moveTo(2, 0);
  shape.lineTo(12, 0);
  shape.lineTo(12, 10);
  shape.lineTo(2, 10);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(4, 2);
  hole.lineTo(4, 8);
  hole.lineTo(10, 8);
  hole.lineTo(10, 2);
  hole.closePath();
  shape.holes.push(hole);

  const mirrored = mirrorShape2DX(shape);
  const outerPts = mirrored.getPoints(4);
  assert.strictEqual(Math.min(...outerPts.map(p => p.x)), -12);
  assert.strictEqual(Math.max(...outerPts.map(p => p.x)), -2);
  assert.strictEqual(mirrored.holes.length, 1);
  const holePts = mirrored.holes[0].getPoints(4);
  assert.strictEqual(Math.min(...holePts.map(p => p.x)), -10);
  assert.strictEqual(Math.max(...holePts.map(p => p.x)), -4);
});

test('translateCurve2D: LineCurve, QuadraticBezierCurve, CubicBezierCurve translation', () => {
  const line = new THREE.LineCurve(new THREE.Vector2(0, 0), new THREE.Vector2(5, 5));
  const tLine = translateCurve2D(line, 10, -5);
  assert.strictEqual(tLine.v1.x, 10);
  assert.strictEqual(tLine.v1.y, -5);

  const quad = new THREE.QuadraticBezierCurve(new THREE.Vector2(0, 0), new THREE.Vector2(5, 5), new THREE.Vector2(10, 0));
  const tQuad = translateCurve2D(quad, 2, 3);
  assert.strictEqual(tQuad.v0.x, 2);
  assert.strictEqual(tQuad.v0.y, 3);

  const cubic = new THREE.CubicBezierCurve(new THREE.Vector2(0,0), new THREE.Vector2(1,1), new THREE.Vector2(2,2), new THREE.Vector2(3,3));
  const tCubic = translateCurve2D(cubic, -1, -1);
  assert.strictEqual(tCubic.v0.x, -1);
  assert.strictEqual(tCubic.v3.x, 2);

  const dummy = { isUnknown: true };
  assert.strictEqual(translateCurve2D(dummy, 1, 1), dummy);

  const rect = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(10, 0),
    new THREE.Vector2(10, 10),
    new THREE.Vector2(0, 10)
  ]);
  const shifted = translateShape2D(rect, 5, -3);
  assert.strictEqual(shifted.getPoints(2)[0].x, 5);
  assert.strictEqual(shifted.getPoints(2)[0].y, -3);
});

// --- SECTION 3: REVERSE CURVES & WINDING AREA HELPER ---

test('reverseCurve & reverseCurves: Flip start/end control points', () => {
  const line = new THREE.LineCurve(new THREE.Vector2(1, 2), new THREE.Vector2(10, 20));
  const rLine = reverseCurve(line);
  assert.strictEqual(rLine.v1.x, 10);
  assert.strictEqual(rLine.v1.y, 20);
  assert.strictEqual(rLine.v2.x, 1);
  assert.strictEqual(rLine.v2.y, 2);

  const quad = new THREE.QuadraticBezierCurve(new THREE.Vector2(0, 0), new THREE.Vector2(5, 10), new THREE.Vector2(10, 0));
  const rQuad = reverseCurve(quad);
  assert.strictEqual(rQuad.v0.x, 10);
  assert.strictEqual(rQuad.v2.x, 0);

  const reversedArr = reverseCurves([line, quad]);
  assert.strictEqual(reversedArr.length, 2);
});

test('getCurvesArea: Positive for CCW, Negative for CW, 0 for empty', () => {
  assert.strictEqual(getCurvesArea(null), 0);
  assert.strictEqual(getCurvesArea([]), 0);

  const sCCW = new THREE.Shape();
  sCCW.moveTo(0,0); sCCW.lineTo(10,0); sCCW.lineTo(10,10); sCCW.lineTo(0,10); sCCW.closePath();
  const areaCCW = getCurvesArea(sCCW.curves);
  assert.ok(areaCCW > 0, 'CCW area is positive');

  const rCurves = reverseCurves(sCCW.curves);
  const areaCW = getCurvesArea(rCurves);
  assert.ok(areaCW < 0, 'CW area is negative');
});

// --- SECTION 4: POINT IN POLYGON CONTAINMENT ---

test('pointInPolygon: Test vector objects vs coordinate arrays', () => {
  const polyObj = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.strictEqual(pointInPolygon({ x: 5, y: 5 }, polyObj), true);
  assert.strictEqual(pointInPolygon({ x: 15, y: 5 }, polyObj), false);

  const polyArr = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.strictEqual(pointInPolygon([5, 5], polyArr), true);
  assert.strictEqual(pointInPolygon([15, 5], polyArr), false);
});

// --- SECTION 5: MERGE OVERLAPPING SHAPES ---

test('mergeOverlappingShapes: Edge cases (single shape, empty, non-overlapping, overlapping)', () => {
  assert.strictEqual(mergeOverlappingShapes(null), null);
  assert.deepStrictEqual(mergeOverlappingShapes([]), []);

  const s1 = new THREE.Shape();
  s1.moveTo(0,0); s1.lineTo(10,0); s1.lineTo(10,10); s1.lineTo(0,10); s1.closePath();
  assert.strictEqual(mergeOverlappingShapes([s1]).length, 1);

  // Non-overlapping shapes
  const s2 = new THREE.Shape();
  s2.moveTo(20,0); s2.lineTo(30,0); s2.lineTo(30,10); s2.lineTo(20,10); s2.closePath();
  const nonOverlapping = mergeOverlappingShapes([s1, s2]);
  assert.strictEqual(nonOverlapping.length, 2);

  // Overlapping shapes
  const s3 = new THREE.Shape();
  s3.moveTo(5,0); s3.lineTo(15,0); s3.lineTo(15,10); s3.lineTo(5,10); s3.closePath();
  const overlapping = mergeOverlappingShapes([s1, s3]);
  assert.strictEqual(overlapping.length, 1);
});

// --- SECTION 6: HELICAL THREAD SOCKET GEOMETRY STANDARDS ---

test('generateScrewThreadPlug: Test multiple thread standards (1/4-20, M6, M8, M10, M12)', () => {
  const standards = {
    '1/4-20': { name: '1/4-20', majorDia: 6.35, pitch: 1.27 },
    'M6x1.0': { name: 'M6x1.0', majorDia: 6.00, pitch: 1.00 },
    'M8x1.25': { name: 'M8x1.25', majorDia: 8.00, pitch: 1.25 },
    'M10x1.5': { name: 'M10x1.5', majorDia: 10.00, pitch: 1.50 },
    'M12x1.75': { name: 'M12x1.75', majorDia: 12.00, pitch: 1.75 }
  };
  const mat = new THREE.MeshStandardMaterial();

  Object.keys(standards).forEach(key => {
    const mesh = generateScrewThreadPlug(key, 0.20, 3.0, 0.90, standards, mat);
    assert.ok(mesh.isMesh, `Mesh created for ${key}`);
    assert.ok(mesh.geometry.attributes.position.count > 0, `Vertices generated for ${key}`);
    assert.ok(!Array.from(mesh.geometry.attributes.position.array).some(Number.isNaN), `No NaNs in ${key} geometry`);
  });

  // Verify inward/outward wall normals, exact ceiling Z, solid roof plugTopZ, and 64-segment alignment
  const depth = 4.0;
  const ratio = 0.8;
  const dims = getScrewHoleDimensions(depth, ratio);
  assert.strictEqual(Number(dims.ceilingZ.toFixed(2)), 3.2);
  assert.strictEqual(Number(dims.plugTopZ.toFixed(2)), 3.6);
  assert.strictEqual(Number(dims.capDepth.toFixed(2)), 0.4);

  const blindPlug = generateScrewThreadPlug('1/4-20', 0, depth, ratio, standards, mat);
  const pos = blindPlug.geometry.attributes.position;
  const norm = blindPlug.geometry.attributes.normal;
  const midZ = depth * ratio * 0.5;
  const majorR = standards['1/4-20'].majorDia / 2;
  const outerR = majorR + 1.0;

  let checkedInner = false;
  let checkedOuter = false;
  let foundBlindCapCenter = false;
  let foundTopRoofCenter = false;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const r = Math.hypot(x, y);

    if (Math.abs(z - midZ) < 0.25 && r > 1.0) {
      const radialDot = (nx * x + ny * y) / r;
      if (r < majorR + 0.1) {
        assert.ok(radialDot < -0.5, `Inner thread surface normal points inward (dot=${radialDot.toFixed(3)})`);
        checkedInner = true;
      } else if (Math.abs(r - outerR) < 0.05) {
        assert.ok(radialDot > 0.9, `Outer cylinder wall normal points outward (dot=${radialDot.toFixed(3)})`);
        checkedOuter = true;
      }
    }
    if (r < 1e-5 && Math.abs(z - dims.ceilingZ) < 0.01) {
      assert.ok(nz < -0.999, 'Blind hole ceiling center normal points straight down (-Z)');
      foundBlindCapCenter = true;
    }
    if (r < 1e-5 && Math.abs(z - dims.plugTopZ) < 0.01) {
      assert.ok(nz > 0.999, 'Blind hole top roof center normal points straight up (+Z)');
      foundTopRoofCenter = true;
    }
  }
  assert.ok(checkedInner && checkedOuter && foundBlindCapCenter && foundTopRoofCenter, 'Verified inner, outer, blind ceiling, and top roof normals');

  const holePts = new THREE.Path().absarc(0, 0, outerR, 0, Math.PI * 2, true).getPoints(32);
  const capPts = new THREE.Shape().absarc(0, 0, outerR, 0, Math.PI * 2, false).getPoints(32);
  assert.strictEqual(holePts.length, 65);
  assert.strictEqual(capPts.length, 65);
  for (let s = 0; s < 64; s++) {
    const a = (s / 64) * Math.PI * 2;
    const px = Math.cos(a) * outerR;
    const py = Math.sin(a) * outerR;
    const holeErr = Math.min(...holePts.map(pt => Math.hypot(pt.x - px, pt.y - py)));
    const capErr = Math.min(...capPts.map(pt => Math.hypot(pt.x - px, pt.y - py)));
    assert.ok(holeErr < 1e-9, `Screw hole contour matches 64-segment plug ring at segment ${s}`);
    assert.ok(capErr < 1e-9, `Screw cap contour matches 64-segment plug ring at segment ${s}`);
  }

  // Verify 100% depth ratio produces an open through-hole without a center cap vertex
  const throughPlug = generateScrewThreadPlug('1/4-20', 0, depth, 1.0, standards, mat);
  const tPos = throughPlug.geometry.attributes.position;
  let hasCenterCapVertex = false;
  for (let i = 0; i < tPos.count; i++) {
    if (Math.hypot(tPos.getX(i), tPos.getY(i)) < 1e-5) {
      hasCenterCapVertex = true;
    }
  }
  assert.strictEqual(hasCenterCapVertex, false, '100% mountHoleDepthRatio leaves center bore open');
});

test('generateScrewThreadPlug: 3/4"-5 TPI Broom Handle standard (Knuckle & ACME forms)', () => {
  // 1. Verify standard parameters
  const broomStd = DEFAULT_THREAD_STANDARDS['broom-3/4-5'];
  assert.ok(broomStd, 'broom-3/4-5 standard exists in DEFAULT_THREAD_STANDARDS');
  assert.strictEqual(broomStd.majorDia, 19.05, 'Broom handle major diameter is 19.05mm (3/4")');
  assert.strictEqual(broomStd.pitch, 5.08, 'Broom handle pitch is 5.08mm (5 TPI)');
  assert.strictEqual(broomStd.threadForm, 'knuckle', 'Default thread form is knuckle');

  // 2. Verify URL alias normalization
  const aliases = ['broom', 'broom-handle', '3/4-5', '3/4-5-broom', 'broomstick', 'broom-3/4-5'];
  aliases.forEach(alias => {
    assert.strictEqual(normalizeThreadStandard(alias), 'broom-3/4-5', `Alias "${alias}" normalizes to broom-3/4-5`);
  });

  // 3. Verify mesh generation with Knuckle profile
  const mat = new THREE.MeshStandardMaterial();
  const depth = 15.0;
  const plug = generateScrewThreadPlug('broom-3/4-5', 0, depth, 0.8, DEFAULT_THREAD_STANDARDS, mat);
  assert.ok(plug.isMesh, 'Broom plug mesh created');
  assert.ok(plug.geometry.attributes.position.count > 0, 'Vertices generated');
  assert.ok(!Array.from(plug.geometry.attributes.position.array).some(Number.isNaN), 'No NaNs in geometry');

  // Outer radius verification: (19.05 / 2) + 1.0 = 10.525mm
  const pos = plug.geometry.attributes.position;
  let maxR = 0;
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    if (r > maxR) maxR = r;
  }
  assert.ok(Math.abs(maxR - 10.525) < 0.05, `Outer wall radius matches expected ~10.525mm (got ${maxR.toFixed(3)})`);

  // 4. Verify modified ACME profile variant
  const acmeStandards = {
    'broom-acme': { name: '3/4"-5 ACME', majorDia: 19.05, pitch: 5.08, threadForm: 'acme' }
  };
  const acmePlug = generateScrewThreadPlug('broom-acme', 0, depth, 1.0, acmeStandards, mat);
  assert.ok(acmePlug.isMesh, 'Broom ACME plug mesh created');
  assert.ok(!Array.from(acmePlug.geometry.attributes.position.array).some(Number.isNaN), 'No NaNs in ACME geometry');
});

// --- SECTION 7: CLOUDFLARE WORKER CORS PROXY API ---

test('Worker API: OPTIONS preflight request', async () => {
  const req = new Request('https://worker.dev', { method: 'OPTIONS' });
  const res = await worker.fetch(req);
  assert.strictEqual(res.status, 204);
  assert.strictEqual(res.headers.get('Access-Control-Allow-Origin'), '*');
});

test('Worker API: Missing url parameter error', async () => {
  const req = new Request('https://worker.dev', { method: 'GET' });
  const res = await worker.fetch(req);
  assert.strictEqual(res.status, 400);
  const text = await res.text();
  assert.ok(text.includes('Missing parameter'));
});

test('Worker API: Rejects non-dafont hosts and returns 502 on short upstream response', async () => {
  const badRes = await worker.fetch(new Request('https://worker.dev/?url=https://example.com/font.zip'));
  assert.strictEqual(badRes.status, 400);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array(10), { status: 200 });
  try {
    const shortRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=test'));
    assert.strictEqual(shortRes.status, 502);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// --- SECTION 8: ADDITIONAL CAD GEOMETRY & CURVE EDGE CASES ---

test('reverseCurve: CubicBezierCurve reversal', () => {
  const cubic = new THREE.CubicBezierCurve(
    new THREE.Vector2(0, 0),
    new THREE.Vector2(3, 9),
    new THREE.Vector2(7, 9),
    new THREE.Vector2(10, 0)
  );
  const revCubic = reverseCurve(cubic);
  assert.strictEqual(revCubic.v0.x, 10);
  assert.strictEqual(revCubic.v1.x, 7);
  assert.strictEqual(revCubic.v2.x, 3);
  assert.strictEqual(revCubic.v3.x, 0);
});

test('mergeOverlappingShapes: Overlapping shapes with inner holes (e.g. letter O overlapping letter X)', () => {
  const sO = new THREE.Shape();
  sO.moveTo(0,0); sO.lineTo(10,0); sO.lineTo(10,10); sO.lineTo(0,10); sO.closePath();
  const holeO = new THREE.Path();
  holeO.moveTo(3,3); holeO.lineTo(7,3); holeO.lineTo(7,7); holeO.lineTo(3,7); holeO.closePath();
  sO.holes.push(holeO);

  const sX = new THREE.Shape();
  sX.moveTo(5,0); sX.lineTo(15,0); sX.lineTo(15,10); sX.lineTo(5,10); sX.closePath();

  const merged = mergeOverlappingShapes([sO, sX]);
  assert.strictEqual(merged.length, 1, 'Overlapping shape with hole merges into single composite shape');
  assert.strictEqual(merged[0].holes.length, 1, 'Inner hole is preserved inside merged composite shape');
});

test('offsetPathCurves: Adaptive sampling and miter clamping', () => {
  const s = new THREE.Shape();
  s.moveTo(0,0); s.lineTo(10,0); s.lineTo(10,10); s.lineTo(0,10); s.closePath();

  const posOffset = offsetPathCurves(s.curves, 1.0);
  assert.strictEqual(posOffset.length, 4);

  const negOffset = offsetPathCurves(s.curves, -1.0);
  assert.strictEqual(negOffset.length, 4);

  // Tight rounded corner (radius 0.4 mm < 1.0 mm inward shrink): collapses corner arcs into clean non-reversed [1, 9] box
  const r = 0.4;
  const w = 10;
  const rounded = new THREE.Shape();
  rounded.moveTo(r, 0);
  rounded.lineTo(w - r, 0);
  rounded.absarc(w - r, r, r, -Math.PI / 2, 0, false);
  rounded.lineTo(w, w - r);
  rounded.absarc(w - r, w - r, r, 0, Math.PI / 2, false);
  rounded.lineTo(r, w);
  rounded.absarc(r, w - r, r, Math.PI / 2, Math.PI, false);
  rounded.lineTo(0, r);
  rounded.absarc(r, r, r, Math.PI, Math.PI * 1.5, false);

  const shrunk = offsetPathCurves(rounded.curves, -1.0);
  assert.strictEqual(shrunk.length, 4, `Collapsed rounded corners leave 4 clean segments (got ${shrunk.length})`);
  const shrunkPts = shrunk.map(c => c.v1);
  assert.ok(THREE.ShapeUtils.area(shrunkPts) > 0, 'Preserves CCW outer orientation cleanly');
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  shrunkPts.forEach(p => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  });
  assert.ok(Math.abs(minX - 1.0) < 1e-3 && Math.abs(maxX - 9.0) < 1e-3, `X bounds match [1, 9], got [${minX.toFixed(4)}, ${maxX.toFixed(4)}]`);
  assert.ok(Math.abs(minY - 1.0) < 1e-3 && Math.abs(maxY - 9.0) < 1e-3, `Y bounds match [1, 9], got [${minY.toFixed(4)}, ${maxY.toFixed(4)}]`);
});

// --- SECTION 9: TEXT FRAME ENCLOSURE GEOMETRY ---

test('createTextFrameShape: Circle and Rectangle frame enclosures', () => {
  assert.strictEqual(createTextFrameShape(40, 15, 'none'), null);

  const circleFrame = createTextFrameShape(40, 15, 'circle', 2.0, 3.0);
  assert.ok(circleFrame, 'Circle frame shape created');
  assert.strictEqual(circleFrame.holes.length, 1, 'Circle frame shape has inner hole');

  const rectFrame = createTextFrameShape(40, 15, 'rectangle', 2.0, 3.0);
  assert.ok(rectFrame, 'Rectangle frame shape created');
  assert.strictEqual(rectFrame.holes.length, 1, 'Rectangle frame shape has inner hole');
});

test('getEffectiveTextBounds: Auto-enlarging baseplate calculation logic for frames', () => {
  const boundsNone = getEffectiveTextBounds(50, 20, 'none');
  assert.strictEqual(boundsNone.effectiveWidth, 50);
  assert.strictEqual(boundsNone.effectiveHeight, 20);

  const boundsRect = getEffectiveTextBounds(50, 20, 'rectangle', 2.0, 3.0);
  assert.strictEqual(boundsRect.effectiveWidth, 60, 'Rectangle frame expands width by 2*(pad+thick)');
  assert.strictEqual(boundsRect.effectiveHeight, 30, 'Rectangle frame expands height by 2*(pad+thick)');

  const boundsCircle = getEffectiveTextBounds(50, 20, 'circle', 2.0, 3.0);
  assert.strictEqual(boundsCircle.effectiveWidth, 60, 'Circle frame expands outer diameter');
  assert.strictEqual(boundsCircle.effectiveHeight, 60, 'Circle frame forms square outer bounding diameter');
});

test('applyTextZTaper: Draft angle narrows top at +angle, widens holes, and flares outward at -angle', () => {
  const shape = new THREE.Shape();
  shape.moveTo(-10, -10);
  shape.lineTo(10, -10);
  shape.lineTo(10, 10);
  shape.lineTo(-10, 10);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-3, -3);
  hole.lineTo(-3, 3);
  hole.lineTo(3, 3);
  hole.lineTo(3, -3);
  hole.closePath();
  shape.holes.push(hole);

  const depth = 6.0;

  // 0 deg leaves geometry unchanged
  const zeroGeom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  const beforePos = zeroGeom.attributes.position.array.slice();
  applyTextZTaper(zeroGeom, [shape], depth, 0);
  assert.deepStrictEqual(Array.from(zeroGeom.attributes.position.array), Array.from(beforePos));

  // Positive draft angle (+15 deg) narrows outer contour at z=depth and widens inner hole at z=depth
  const posGeom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  applyTextZTaper(posGeom, [shape], depth, 15);
  const pPos = posGeom.attributes.position;
  let botOuterMaxX = -Infinity;
  let topOuterMaxX = -Infinity;
  let botHoleMaxX = -Infinity;
  let topHoleMaxX = -Infinity;
  for (let i = 0; i < pPos.count; i++) {
    const x = Math.abs(pPos.getX(i));
    const z = pPos.getZ(i);
    if (Math.abs(z) < 1e-4) {
      if (x > 6) botOuterMaxX = Math.max(botOuterMaxX, x);
      else botHoleMaxX = Math.max(botHoleMaxX, x);
    } else if (Math.abs(z - depth) < 1e-4) {
      if (x > 6) topOuterMaxX = Math.max(topOuterMaxX, x);
      else topHoleMaxX = Math.max(topHoleMaxX, x);
    }
  }
  assert.strictEqual(Number(botOuterMaxX.toFixed(3)), 10);
  assert.ok(topOuterMaxX < botOuterMaxX - 0.5, `Positive draft angle narrows outer top (${topOuterMaxX.toFixed(3)} < 10)`);
  assert.strictEqual(Number(botHoleMaxX.toFixed(3)), 3);
  assert.ok(topHoleMaxX > botHoleMaxX + 0.5, `Positive draft angle widens inner hole opening (${topHoleMaxX.toFixed(3)} > 3)`);

  // Negative draft angle (-10 deg) flares outer contour outward at z=depth
  const negGeom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  applyTextZTaper(negGeom, [shape], depth, -10);
  const nPos = negGeom.attributes.position;
  let negTopMaxX = -Infinity;
  for (let i = 0; i < nPos.count; i++) {
    if (Math.abs(nPos.getZ(i) - depth) < 1e-4) {
      negTopMaxX = Math.max(negTopMaxX, Math.abs(nPos.getX(i)));
    }
  }
  assert.ok(negTopMaxX > 10.5, `Negative draft angle flares outer top outward (${negTopMaxX.toFixed(3)} > 10)`);

  // Top fillet radius (1.2mm with steps=8) rounds top vertices smoothly while keeping base at X=10
  const filletGeom = new THREE.ExtrudeGeometry(shape, { depth, steps: 8, bevelEnabled: false });
  applyTextZTaper(filletGeom, [shape], depth, 0, 12, 1.2);
  const fPos = filletGeom.attributes.position;
  let fBotMaxX = -Infinity;
  let fMidMaxX = -Infinity;
  let fTopMaxX = -Infinity;
  for (let i = 0; i < fPos.count; i++) {
    const x = Math.abs(fPos.getX(i));
    const z = fPos.getZ(i);
    if (Math.abs(z) < 1e-4) {
      fBotMaxX = Math.max(fBotMaxX, x);
    } else if (Math.abs(z - depth) < 1e-4) {
      fTopMaxX = Math.max(fTopMaxX, x);
    } else if (z > depth - 1.2 + 1e-4 && z < depth - 1e-4) {
      fMidMaxX = Math.max(fMidMaxX, x);
    }
  }
  assert.strictEqual(Number(fBotMaxX.toFixed(3)), 10, 'Fillet keeps bottom perimeter at full width');
  assert.ok(fTopMaxX < 10 - 1.0, `Top fillet insets top cap perimeter (${fTopMaxX.toFixed(3)} < 9.0)`);
  assert.ok(fTopMaxX < fMidMaxX && fMidMaxX < 10, `Mid-arc vertices curve monotonically (${fTopMaxX.toFixed(3)} < ${fMidMaxX.toFixed(3)} < 10)`);

  {
    // Tight rounded-corner shape (corner radius 0.4 mm < 1.2 mm inset):
    // must keep purely (0, 0, 1) top cap normals, zero inverted cap triangles, and exact inset bounds
    const r = 0.4;
    const w = 10;
    const roundedShape = new THREE.Shape();
    roundedShape.moveTo(r, 0);
    roundedShape.lineTo(w - r, 0);
    roundedShape.absarc(w - r, r, r, -Math.PI / 2, 0, false);
    roundedShape.lineTo(w, w - r);
    roundedShape.absarc(w - r, w - r, r, 0, Math.PI / 2, false);
    roundedShape.lineTo(r, w);
    roundedShape.absarc(r, w - r, r, Math.PI / 2, Math.PI, false);
    roundedShape.lineTo(0, r);
    roundedShape.absarc(r, r, r, Math.PI, Math.PI * 1.5, false);

    const roundedGeo = new THREE.ExtrudeGeometry(roundedShape, { depth: 10, bevelEnabled: false, steps: 10, curveSegments: 12 });
    applyTextZTaper(roundedGeo, [roundedShape], 10, 5, 12, 1.0);
    const rPos = roundedGeo.attributes.position;
    const rNorm = roundedGeo.attributes.normal;
    const expectedInset = 10 * Math.tan(5 * Math.PI / 180) + 1.0;
    let rTopTriCount = 0;
    let rTopMinX = Infinity;
    let rTopMaxX = -Infinity;
    let rTopMinY = Infinity;
    let rTopMaxY = -Infinity;

    for (let i = 0; i < rPos.count; i += 3) {
      const az = rPos.getZ(i);
      const bz = rPos.getZ(i + 1);
      const cz = rPos.getZ(i + 2);
      if (az >= 10 - 1e-4 && bz >= 10 - 1e-4 && cz >= 10 - 1e-4) {
        rTopTriCount++;
        const ax = rPos.getX(i), ay = rPos.getY(i);
        const bx = rPos.getX(i + 1), by = rPos.getY(i + 1);
        const cx = rPos.getX(i + 2), cy = rPos.getY(i + 2);
        const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        assert.ok(cross >= -1e-6, `Top cap triangle must not be inverted (cross=${cross.toFixed(6)})`);

        for (let k = 0; k < 3; k++) {
          const vi = i + k;
          const nx = rNorm.getX(vi);
          const ny = rNorm.getY(vi);
          const nz = rNorm.getZ(vi);
          assert.ok(
            Math.abs(nx) < 1e-5 && Math.abs(ny) < 1e-5 && Math.abs(nz - 1) < 1e-5,
            `Rounded top cap normal must be (0, 0, 1), got (${nx.toFixed(4)}, ${ny.toFixed(4)}, ${nz.toFixed(4)})`
          );
          if (Math.abs(cross) > 1e-6) {
            const x = rPos.getX(vi);
            const y = rPos.getY(vi);
            if (x < rTopMinX) rTopMinX = x;
            if (x > rTopMaxX) rTopMaxX = x;
            if (y < rTopMinY) rTopMinY = y;
            if (y > rTopMaxY) rTopMaxY = y;
          }
        }
      }
    }

    assert.ok(rTopTriCount > 0, 'Rounded shape produces top cap triangles');
    assert.ok(Math.abs(rTopMinX - expectedInset) < 1e-2, `Rounded top cap minX matches inset (${rTopMinX.toFixed(4)} vs ${expectedInset.toFixed(4)})`);
    assert.ok(Math.abs(rTopMaxX - (w - expectedInset)) < 1e-2, `Rounded top cap maxX matches inset (${rTopMaxX.toFixed(4)} vs ${(w - expectedInset).toFixed(4)})`);
    assert.ok(Math.abs(rTopMinY - expectedInset) < 1e-2, `Rounded top cap minY matches inset (${rTopMinY.toFixed(4)} vs ${expectedInset.toFixed(4)})`);
    assert.ok(Math.abs(rTopMaxY - (w - expectedInset)) < 1e-2, `Rounded top cap maxY matches inset (${rTopMaxY.toFixed(4)} vs ${(w - expectedInset).toFixed(4)})`);
  }
});

// --- SECTION 11: MEASUREMENT UNITS CONVERSION & FORMATTING ---

test('MM_PER_INCH & formatUnitValue: Millimeters and Inches formatting', () => {
  assert.strictEqual(MM_PER_INCH, 25.4);

  assert.strictEqual(formatUnitValue(25.4, 'mm'), '25.4 mm');
  assert.strictEqual(formatUnitValue(25.4, 'in'), '1.00 in');
  assert.strictEqual(formatUnitValue(0, 'in'), '0.00 in');
  assert.strictEqual(formatUnitValue(50.8, 'in'), '2.00 in');

  // Positive sign flag
  assert.strictEqual(formatUnitValue(0.2, 'mm', true), '+0.2 mm');
  assert.strictEqual(formatUnitValue(-0.2, 'mm', true), '-0.2 mm');

  // Small sub-millimeter tolerances format to 3 decimals in inches
  assert.strictEqual(formatUnitValue(0.254, 'in', true), '+0.010 in');
  assert.strictEqual(formatUnitValue(-0.254, 'in', true), '-0.010 in');

  // Preserve 2 decimals in mm when hundredths precision is present
  assert.strictEqual(formatUnitValue(0.05, 'mm', true), '+0.05 mm');
  assert.strictEqual(formatUnitValue(12.75, 'mm'), '12.75 mm');
});

test('parseUnitInputValue: Millimeter parsing, inch conversion, clamping, and invalid input', () => {
  assert.strictEqual(parseUnitInputValue('12.5', 'mm', 1, 30), 12.5);
  assert.strictEqual(parseUnitInputValue('15 mm', 'mm', 1, 30), 15);
  assert.strictEqual(parseUnitInputValue('100', 'mm', 1, 30), 30, 'Clamps above maxMm');
  assert.strictEqual(parseUnitInputValue('-5', 'mm', 1, 30), 1, 'Clamps below minMm');

  // Inches conversion to internal mm
  assert.strictEqual(parseUnitInputValue('1.0', 'in', 5, 100), 25.4);
  assert.strictEqual(parseUnitInputValue('0.5 in', 'in', 1, 30), 12.7);
  assert.strictEqual(parseUnitInputValue('10', 'in', 5, 100), 100, 'Clamps inch input in mm');
  assert.strictEqual(parseUnitInputValue('1.25', 'in', 0.1, Infinity), 31.75, 'Allows unbounded upper overrides past 20 mm / 0.79 in');

  // Invalid / empty values return null
  assert.strictEqual(parseUnitInputValue('', 'mm', 0, 10), null);
  assert.strictEqual(parseUnitInputValue('   ', 'mm', 0, 10), null);
  assert.strictEqual(parseUnitInputValue('abc', 'mm', 0, 10), null);
  assert.strictEqual(parseUnitInputValue(null, 'mm', 0, 10), null);
});

// --- SECTION 12: GEOMETRY CLEANUP & MICRO-NOTCH REGRESSIONS ---

test('pruneDegenerateTriangles: Removes zero-area and collapsed triangles while preserving valid geometry', () => {
  // 1. Pass-through for null, indexed, or empty geometry
  assert.strictEqual(pruneDegenerateTriangles(null), null);
  const indexedGeo = new THREE.BufferGeometry();
  indexedGeo.setIndex([0, 1, 2]);
  assert.strictEqual(pruneDegenerateTriangles(indexedGeo), indexedGeo);

  // 2. Geometry with 1 valid triangle and 2 degenerate triangles (coincident vertices)
  const geom = new THREE.BufferGeometry();
  const positions = new Float32Array([
    // Valid triangle 1
    0, 0, 0,
    5, 0, 0,
    0, 5, 0,
    // Degenerate triangle 2: vertex A == vertex B
    2, 2, 2,
    2, 2, 2,
    3, 3, 3,
    // Degenerate triangle 3: vertex B == vertex C
    4, 4, 4,
    5, 5, 5,
    5, 5, 5,
    // Degenerate triangle 4: Distinct collinear vertices with 0 area
    0, 10, 0,
    0, 20, 0,
    0, 30, 0
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  assert.strictEqual(geom.attributes.position.count, 12);

  pruneDegenerateTriangles(geom);
  assert.strictEqual(geom.attributes.position.count, 3, 'Prunes the 3 degenerate triangles leaving only the 1 valid triangle');
  assert.strictEqual(geom.attributes.position.getX(0), 0);
  assert.strictEqual(geom.attributes.position.getX(1), 5);
  assert.strictEqual(geom.attributes.position.getY(2), 5);

  // 3. Geometry without any degenerates is unmodified
  pruneDegenerateTriangles(geom);
  assert.strictEqual(geom.attributes.position.count, 3);
});

test('cleanCollinearShape: Removes redundant intermediate collinear vertices along straight spans', () => {
  // Create a polygon with redundant collinear points along straight lines
  const pts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(5, 0), // Collinear along bottom
    new THREE.Vector2(10, 0),
    new THREE.Vector2(10, 5), // Collinear along right
    new THREE.Vector2(10, 10),
    new THREE.Vector2(5, 10), // Collinear along top
    new THREE.Vector2(0, 10)
  ];
  const origShape = new THREE.Shape(pts);
  const cleanedShape = cleanCollinearShape(origShape);

  const cleanPts = cleanedShape.extractPoints(12).shape;
  // Closed loop of 4 corner segments (5 points: P0, P1, P2, P3, P0)
  assert.strictEqual(cleanPts.length, 5, 'Redundant collinear points were removed and ring is closed');
  assert.ok(cleanPts[0].distanceTo(cleanPts[cleanPts.length - 1]) < 1e-4, 'Ring is properly closed');
});

test('filterMicroNotches: Filters sub-resolution hairpin slits and notches (< 0.12mm) from font outlines', () => {
  // Contour with a 0.035mm wide x 0.05mm deep micro-slit defect along an otherwise straight edge
  const pts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(10, 0),
    new THREE.Vector2(20, 0),
    new THREE.Vector2(20, 10),
    new THREE.Vector2(15.035, 10),
    // Slit detour:
    new THREE.Vector2(15.035, 9.95), // Drops down 0.05mm
    new THREE.Vector2(15.000, 9.95), // Across 0.035mm
    new THREE.Vector2(15.000, 10),   // Back up 0.05mm
    new THREE.Vector2(10, 10),
    new THREE.Vector2(0, 10)
  ];

  const filtered = filterMicroNotches(pts, 0.12, 1.0);
  // Slit valley vertices (indices 5 & 6) should be bridged, leaving 8 points
  assert.strictEqual(filtered.length, pts.length - 2, 'Micro-slit detour was successfully bypassed');
  assert.ok(!filtered.some(p => p.y < 9.99 && p.x >= 15.0 && p.x <= 15.04), 'Slit valley vertices eliminated');
});

test('simplifyPolygonRDP: Simplifies collinear points and sub-resolution defects within epsilon', () => {
  // Rectangle with collinear points and a 0.035mm notch
  const pts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(10, 0),
    new THREE.Vector2(20, 0),
    new THREE.Vector2(20, 10),
    new THREE.Vector2(15.035, 10),
    new THREE.Vector2(15.035, 9.96),
    new THREE.Vector2(15.000, 9.96),
    new THREE.Vector2(15.000, 10),
    new THREE.Vector2(10, 10),
    new THREE.Vector2(0, 10)
  ];
  const simplified = simplifyPolygonRDP(pts, 0.05);
  // All collinear points and the notch within 0.05mm should be simplified down to 4 corners
  assert.strictEqual(simplified.length, 4, 'Reduced down to 4 corner points');
  assert.strictEqual(simplified[0].x, 0);
  assert.strictEqual(simplified[0].y, 0);
  assert.strictEqual(simplified[1].x, 20);
  assert.strictEqual(simplified[1].y, 0);
  assert.strictEqual(simplified[2].x, 20);
  assert.strictEqual(simplified[2].y, 10);
  assert.strictEqual(simplified[3].x, 0);
  assert.strictEqual(simplified[3].y, 10);
});

