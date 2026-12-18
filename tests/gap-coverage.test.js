/**
 * 3D Text STL Studio — Gap Coverage Unit Tests
 * Focuses on specific target areas and edge cases:
 * 1. cleanCollinearShape: Continuous closed curve loops on outer contours and inner holes.
 * 2. pruneDegenerateTriangles: Vertex normals attribute recomputation and position count matching.
 * 3. formatUnitValue & parseUnitInputValue: Unit conversion and precision boundary between 0.039" and 1.0".
 * 4. Edge cases: Negative letter spacing shape union, extreme bevel/fillet parameters, empty/degenerate path commands.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  formatUnitValue,
  parseUnitInputValue,
  createBaseplateShape,
  cleanCollinearShape,
  pruneDegenerateTriangles,
  applyTextZTaper,
  filterMicroNotches,
  simplifyPolygonRDP,
  offsetPathCurves,
  getCurvesArea,
  mergeOverlappingShapes,
  buildRulerGroup
} from '../js/geometry.js';

// --- TARGET 1: cleanCollinearShape CLOSED CURVE LOOPS ---

test('cleanCollinearShape: Outer contours and inner holes form strictly closed curve loops', () => {
  // Outer contour with redundant collinear points along straight segments
  const outerPts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(5, 0),   // Collinear
    new THREE.Vector2(10, 0),
    new THREE.Vector2(10, 5),  // Collinear
    new THREE.Vector2(10, 10),
    new THREE.Vector2(5, 10),  // Collinear
    new THREE.Vector2(0, 10),
    new THREE.Vector2(0, 5)    // Collinear
  ];
  const shape = new THREE.Shape(outerPts);

  // Add an inner hole with redundant collinear points
  const holePts = [
    new THREE.Vector2(2, 2),
    new THREE.Vector2(5, 2),   // Collinear
    new THREE.Vector2(8, 2),
    new THREE.Vector2(8, 5),   // Collinear
    new THREE.Vector2(8, 8),
    new THREE.Vector2(5, 8),   // Collinear
    new THREE.Vector2(2, 8),
    new THREE.Vector2(2, 5)    // Collinear
  ];
  shape.holes.push(new THREE.Path(holePts));

  const cleaned = cleanCollinearShape(shape, 0.05);

  // Outer contour verification
  assert.ok(cleaned.curves.length >= 3, 'Cleaned shape has at least 3 curves');
  assert.strictEqual(cleaned.curves.length, 4, 'Cleaned shape has 4 sides after removing collinear vertices');

  // Verify that outer curves form a continuous closed ring
  for (let i = 0; i < cleaned.curves.length; i++) {
    const currCurve = cleaned.curves[i];
    const nextCurve = cleaned.curves[(i + 1) % cleaned.curves.length];
    const currEnd = currCurve.v2 || currCurve.getPoint(1);
    const nextStart = nextCurve.v1 || nextCurve.getPoint(0);
    assert.ok(
      currEnd.distanceTo(nextStart) < 1e-5,
      `Outer curve ${i} end connects to curve ${(i + 1) % cleaned.curves.length} start`
    );
  }

  // Specifically verify the final closing curve connects back to the first curve's start point
  const lastOuterCurve = cleaned.curves[cleaned.curves.length - 1];
  const firstOuterCurve = cleaned.curves[0];
  assert.ok(
    lastOuterCurve.v2.distanceTo(firstOuterCurve.v1) < 1e-5,
    'Final outer curve closes the ring back to the initial vertex'
  );

  // Inner hole verification
  assert.strictEqual(cleaned.holes.length, 1, 'Inner hole is preserved');
  const cleanedHole = cleaned.holes[0];
  assert.strictEqual(cleanedHole.curves.length, 4, 'Cleaned hole has 4 sides after collinear simplification');

  // Verify that hole curves form a continuous closed ring
  for (let i = 0; i < cleanedHole.curves.length; i++) {
    const currCurve = cleanedHole.curves[i];
    const nextCurve = cleanedHole.curves[(i + 1) % cleanedHole.curves.length];
    const currEnd = currCurve.v2 || currCurve.getPoint(1);
    const nextStart = nextCurve.v1 || nextCurve.getPoint(0);
    assert.ok(
      currEnd.distanceTo(nextStart) < 1e-5,
      `Hole curve ${i} end connects to hole curve ${(i + 1) % cleanedHole.curves.length} start`
    );
  }
  const lastHoleCurve = cleanedHole.curves[cleanedHole.curves.length - 1];
  const firstHoleCurve = cleanedHole.curves[0];
  assert.ok(
    lastHoleCurve.v2.distanceTo(firstHoleCurve.v1) < 1e-5,
    'Final hole curve closes the ring back to the hole initial vertex'
  );

  // Edge cases for cleanCollinearShape
  assert.strictEqual(cleanCollinearShape(null), null);
  const emptyObj = {};
  assert.strictEqual(cleanCollinearShape(emptyObj), emptyObj);
  // Shape with only 2 vertices cannot form a polygon -> returns original shape
  const lineShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(5, 5)]);
  assert.strictEqual(cleanCollinearShape(lineShape), lineShape);
});

test('cleanCollinearShape: Multi-hole shape preservation with closed loops for all counters', () => {
  const outer = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(10, 0),
    new THREE.Vector2(10, 20),
    new THREE.Vector2(0, 20)
  ];
  const shape = new THREE.Shape(outer);
  // Hole 1 (lower counter)
  shape.holes.push(new THREE.Path([
    new THREE.Vector2(2, 2),
    new THREE.Vector2(8, 2),
    new THREE.Vector2(8, 8),
    new THREE.Vector2(2, 8)
  ]));
  // Hole 2 (upper counter)
  shape.holes.push(new THREE.Path([
    new THREE.Vector2(2, 12),
    new THREE.Vector2(8, 12),
    new THREE.Vector2(8, 18),
    new THREE.Vector2(2, 18)
  ]));

  const cleaned = cleanCollinearShape(shape, 0.05);
  assert.strictEqual(cleaned.holes.length, 2);
  cleaned.holes.forEach((hole, hIdx) => {
    assert.strictEqual(hole.curves.length, 4);
    for (let i = 0; i < hole.curves.length; i++) {
      const pEnd = hole.curves[i].v2;
      const pNext = hole.curves[(i + 1) % hole.curves.length].v1;
      assert.ok(pEnd.distanceTo(pNext) < 1e-5, `Hole ${hIdx} curve ${i} connects to next`);
    }
    const lastHoleCurve = hole.curves[hole.curves.length - 1];
    const firstHoleCurve = hole.curves[0];
    assert.ok(
      lastHoleCurve.v2.distanceTo(firstHoleCurve.v1) < 1e-5,
      `Hole ${hIdx} final curve strictly closes back to the start`
    );
  });
});

// --- TARGET 2: pruneDegenerateTriangles NORMALS RECOMPUTATION ---

test('pruneDegenerateTriangles: Vertex normals attribute is properly recomputed matching position count', () => {
  const geom = new THREE.BufferGeometry();
  // Construct 2 valid CCW triangles on XY plane facing +Z and 4 degenerate triangles
  const positions = new Float32Array([
    // Triangle 1: Valid CCW on XY plane
    0, 0, 0,
    10, 0, 0,
    10, 10, 0,
    // Triangle 2: Degenerate - collapsed edge (vertex A == vertex B)
    1, 1, 1,
    1, 1, 1,
    2, 2, 2,
    // Triangle 3: Valid CCW on XY plane
    0, 0, 0,
    10, 10, 0,
    0, 10, 0,
    // Triangle 4: Degenerate - collinear zero area
    0, 0, 0,
    5, 0, 0,
    10, 0, 0,
    // Triangle 5: Degenerate - collapsed edge (vertex B == vertex C)
    3, 3, 3,
    4, 4, 4,
    4, 4, 4,
    // Triangle 6: Degenerate - sub-threshold area (< 1e-7)
    0, 0, 0,
    1e-5, 0, 0,
    0, 1e-5, 0
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  // Add dummy UV attribute and outdated normal attribute with old length
  const dummyUVs = new Float32Array(18 * 2);
  geom.setAttribute('uv', new THREE.BufferAttribute(dummyUVs, 2));
  const outdatedNormals = new Float32Array(18 * 3);
  geom.setAttribute('normal', new THREE.BufferAttribute(outdatedNormals, 3));

  assert.strictEqual(geom.attributes.position.count, 18);
  assert.strictEqual(geom.attributes.normal.count, 18);

  const pruned = pruneDegenerateTriangles(geom);

  // Position count must be 6 (2 valid triangles * 3 vertices)
  assert.strictEqual(pruned.attributes.position.count, 6, 'Pruned to exactly 2 valid triangles (6 vertices)');

  // Normal attribute must be recomputed and match new position count
  assert.ok(pruned.attributes.normal, 'Normal attribute exists on pruned geometry');
  assert.strictEqual(pruned.attributes.normal.count, 6, 'Normal count matches position count exactly');
  assert.strictEqual(pruned.attributes.normal.itemSize, 3, 'Normal has itemSize of 3');

  // Verify normals are valid, non-NaN unit vectors pointing in +Z direction
  const normAttr = pruned.attributes.normal;
  for (let i = 0; i < 6; i++) {
    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);

    assert.ok(!Number.isNaN(nx) && !Number.isNaN(ny) && !Number.isNaN(nz), `Normal at vertex ${i} is not NaN`);
    const len = Math.hypot(nx, ny, nz);
    assert.ok(Math.abs(len - 1.0) < 1e-3, `Normal at vertex ${i} is a normalized unit vector (len=${len})`);
    assert.ok(
      Math.abs(nx) < 1e-4 && Math.abs(ny) < 1e-4 && Math.abs(nz - 1.0) < 1e-4,
      `Normal at vertex ${i} points strictly along +Z axis`
    );
  }

  // UV attribute should be deleted to prevent slicer/viewport corruption
  assert.strictEqual(pruned.attributes.uv, undefined, 'Outdated UV attribute is safely deleted');

  // Passing non-degraded geometry leaves normals intact and returns same geometry
  const validGeom = new THREE.BufferGeometry();
  validGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  validGeom.computeVertexNormals();
  const countBefore = validGeom.attributes.position.count;
  pruneDegenerateTriangles(validGeom);
  assert.strictEqual(validGeom.attributes.position.count, countBefore);
});

// --- TARGET 3: formatUnitValue & parseUnitInputValue PRECISION BOUNDARIES ---

test('formatUnitValue & parseUnitInputValue: Precision boundary between 0.039" and 1.0"', () => {
  // Exactly 0 -> '0.00 in' (2 decimals)
  assert.strictEqual(formatUnitValue(0, 'in'), '0.00 in');

  // Precision boundary: values between 0 and 1.0 inch format with 3 decimal places
  // 0.5 mm = 0.019685... in -> '0.020 in'
  assert.strictEqual(formatUnitValue(0.5, 'in'), '0.020 in');
  // 1.0 mm = 0.03937... in -> '0.039 in'
  assert.strictEqual(formatUnitValue(1.0, 'in'), '0.039 in');
  // 5.0 mm = 0.19685... in -> '0.197 in' (NOT '0.20 in')
  assert.strictEqual(formatUnitValue(5.0, 'in'), '0.197 in');
  assert.strictEqual(formatUnitValue(5.0, 'in', true), '+0.197 in');
  // 12.7 mm = 0.5 in -> '0.500 in'
  assert.strictEqual(formatUnitValue(12.7, 'in'), '0.500 in');
  // 25.0 mm = 0.98425... in -> '0.984 in'
  assert.strictEqual(formatUnitValue(25.0, 'in'), '0.984 in');
  // 25.39 mm = 0.9996... in -> '1.000 in'
  assert.strictEqual(formatUnitValue(25.39, 'in'), '1.000 in');

  // Precision boundary at exactly 1.0 inch (25.4 mm): transitions to 2 decimal places
  assert.strictEqual(formatUnitValue(25.4, 'in'), '1.00 in');
  assert.strictEqual(formatUnitValue(25.4, 'in', true), '+1.00 in');

  // Values >= 1.0 inch format with 2 decimal places
  assert.strictEqual(formatUnitValue(26.0, 'in'), '1.02 in');
  assert.strictEqual(formatUnitValue(50.8, 'in'), '2.00 in');

  // Negative values in inches
  assert.strictEqual(formatUnitValue(-5.0, 'in'), '-0.197 in');
  assert.strictEqual(formatUnitValue(-25.4, 'in'), '-1.00 in');

  // Millimeters formatting
  assert.strictEqual(formatUnitValue(5, 'mm'), '5.0 mm');
  assert.strictEqual(formatUnitValue(5.25, 'mm'), '5.25 mm');
  assert.strictEqual(formatUnitValue(5.25, 'mm', true), '+5.25 mm');
  assert.strictEqual(formatUnitValue(-3.5, 'mm'), '-3.5 mm');

  // parseUnitInputValue conversion from inches to mm
  assert.strictEqual(parseUnitInputValue('0.197', 'in'), 5.0038);
  assert.strictEqual(parseUnitInputValue('0.039', 'in'), 0.9906);
  assert.strictEqual(parseUnitInputValue('1.0', 'in'), 25.4);
  assert.strictEqual(parseUnitInputValue('1.00', 'in'), 25.4);
  assert.strictEqual(parseUnitInputValue('2.0', 'in'), 50.8);

  // parseUnitInputValue parsing mm
  assert.strictEqual(parseUnitInputValue('5.0', 'mm'), 5.0);
  assert.strictEqual(parseUnitInputValue('25.4', 'mm'), 25.4);
  assert.strictEqual(parseUnitInputValue('  12.75  ', 'mm'), 12.75);

  // Clamping min/max
  assert.strictEqual(parseUnitInputValue('2.0', 'in', 0, 30), 30); // 50.8 clamped to 30
  assert.strictEqual(parseUnitInputValue('-5.0', 'mm', 0, 50), 0); // -5 clamped to 0

  // Invalid / degenerate inputs
  assert.strictEqual(parseUnitInputValue(''), null);
  assert.strictEqual(parseUnitInputValue('   '), null);
  assert.strictEqual(parseUnitInputValue(null), null);
  assert.strictEqual(parseUnitInputValue(undefined), null);
  assert.strictEqual(parseUnitInputValue('invalid-text'), null);
  assert.strictEqual(parseUnitInputValue('Infinity'), null);
  assert.strictEqual(parseUnitInputValue('-Infinity'), null);
});

// --- TARGET 4: EDGE CASES ---

test('Edge Cases: Zero and negative letter spacing shape union', () => {
  const makeRectShape = (x0, x1, y0, y1) => {
    const s = new THREE.Shape();
    s.moveTo(x0, y0);
    s.lineTo(x1, y0);
    s.lineTo(x1, y1);
    s.lineTo(x0, y1);
    s.lineTo(x0, y0);
    return s;
  };

  // mergeOverlappingShapes with negative letter spacing overlap
  const shape1 = makeRectShape(0, 10, 0, 10);
  const shape2 = makeRectShape(6, 16, 0, 10);
  const merged = mergeOverlappingShapes([shape1, shape2]);
  assert.strictEqual(merged.length, 1, 'Overlapping shapes merged into single shape');
  const pts = merged[0].getPoints(8);
  const minX = Math.min(...pts.map(p => p.x));
  const maxX = Math.max(...pts.map(p => p.x));
  assert.ok(Math.abs(minX - 0) < 0.2);
  assert.ok(Math.abs(maxX - 16) < 0.2);
});

test('Edge Cases: Extreme baseplate fillet/chamfer radii and Z-taper fillet parameters', () => {
  // Negative radius: falls back to square (4 curves)
  const negRadShape = createBaseplateShape(20, 15, -10, 'fillet');
  assert.strictEqual(negRadShape.curves.length, 4, 'Negative radius falls back to square');

  // Zero radius: falls back to square (4 curves)
  const zeroRadShape = createBaseplateShape(20, 15, 0, 'fillet');
  assert.strictEqual(zeroRadShape.curves.length, 4, 'Zero radius falls back to square');

  // Extremely tiny radius (below threshold): falls back to square (4 curves)
  const tinyRadShape = createBaseplateShape(20, 15, 0.0005, 'fillet');
  assert.strictEqual(tinyRadShape.curves.length, 4, 'Radius <= 0.001 falls back to square');

  // Huge radius (1000mm) clamped to Math.min(rad, hw, hh) = 15
  const hugeRadShape = createBaseplateShape(20, 15, 1000, 'fillet');
  assert.strictEqual(hugeRadShape.curves.length, 8, 'Huge radius clamped to min(hw, hh) producing 8 curves');

  // Huge radius with chamfer
  const hugeChamferShape = createBaseplateShape(20, 15, 1000, 'chamfer');
  assert.strictEqual(hugeChamferShape.curves.length, 8, 'Huge chamfer clamped producing 8 line segments');

  // Extreme Z-taper & topFilletRadius
  const geom = new THREE.BufferGeometry();
  const boxPositions = new Float32Array([
    0, 0, 0,   10, 0, 0,   10, 10, 0,
    0, 0, 5,   10, 0, 5,   10, 10, 5
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(boxPositions, 3));
  const s = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(10, 0),
    new THREE.Vector2(10, 10),
    new THREE.Vector2(0, 10)
  ]);

  // Negative fillet radius: effFilletR is 0, does not throw or corrupt
  const resNeg = applyTextZTaper(geom.clone(), [s], 5.0, 0, 12, -10);
  assert.ok(resNeg.attributes.position);

  // Huge fillet radius (e.g. 500mm): clamped safely to maxAllowed without crashing
  const resHuge = applyTextZTaper(geom.clone(), [s], 5.0, 0, 12, 500);
  assert.ok(resHuge.attributes.position);

  // Extreme draft angles: clamped to [-35, 45]
  const resExtremeAngle = applyTextZTaper(geom.clone(), [s], 5.0, 180, 12, 0);
  assert.ok(resExtremeAngle.attributes.position);

  // Zero depth: returns geometry directly
  const resZeroDepth = applyTextZTaper(geom.clone(), [s], 0, 5, 12, 1);
  assert.ok(resZeroDepth);
});

test('Edge Cases: Empty and degenerate path commands and curve segments', () => {
  // 1. THREE.ShapePath handling of empty and degenerate command sequences
  const emptyPath = new THREE.ShapePath();
  assert.deepStrictEqual(emptyPath.toShapes(), [], 'Empty ShapePath yields empty shapes array');

  const degenPath1 = new THREE.ShapePath();
  degenPath1.moveTo(0, 0);
  // Path with only MoveTo yields no shapes
  assert.deepStrictEqual(degenPath1.toShapes(), [], 'MoveTo without curves yields no shapes');

  const degenPath2 = new THREE.ShapePath();
  degenPath2.moveTo(0, 0);
  degenPath2.lineTo(0, 0); // Collapsed zero-length segment
  if (degenPath2.currentPath && degenPath2.currentPath.curves.length > 0) {
    degenPath2.currentPath.closePath();
  }
  const shapes2 = degenPath2.toShapes();
  shapes2.forEach(s => {
    const cleaned = cleanCollinearShape(s);
    assert.ok(cleaned);
  });

  // 2. offsetPathCurves degenerate inputs
  assert.deepStrictEqual(offsetPathCurves([], 2.0), [], 'Empty curves return empty');
  assert.deepStrictEqual(offsetPathCurves(null, 2.0), null);
  const sampleCurves = [new THREE.LineCurve(new THREE.Vector2(0, 0), new THREE.Vector2(10, 0))];
  assert.strictEqual(offsetPathCurves(sampleCurves, 0), sampleCurves, 'Offset 0 returns original curves');

  // 3. getCurvesArea degenerate inputs
  assert.strictEqual(getCurvesArea([]), 0, 'Empty curves has area 0');
  assert.strictEqual(getCurvesArea(null), 0, 'Null curves has area 0');

  // 4. simplifyPolygonRDP & filterMicroNotches degenerates
  assert.deepStrictEqual(simplifyPolygonRDP([]), []);
  assert.deepStrictEqual(simplifyPolygonRDP(null), null);
  const twoPts = [new THREE.Vector2(0, 0), new THREE.Vector2(1, 1)];
  assert.deepStrictEqual(simplifyPolygonRDP(twoPts), twoPts);

  assert.deepStrictEqual(filterMicroNotches([]), []);
  assert.deepStrictEqual(filterMicroNotches(null), null);
  assert.deepStrictEqual(filterMicroNotches(twoPts), twoPts);
});

// --- TARGET 6: buildRulerGroup 3D DIMENSION RULER ---

test('buildRulerGroup: Generates dimension ruler around bounding box in mm and inches', () => {
  // 1. Empty or degenerate boxes return empty groups safely
  const emptyGroup = buildRulerGroup(new THREE.Box3());
  assert.strictEqual(emptyGroup.children.length, 0);

  const nullGroup = buildRulerGroup(null);
  assert.strictEqual(nullGroup.children.length, 0);

  // 2. Valid box in mm (112.94 x 61.32 x 15.88 mm)
  const boxMm = new THREE.Box3(
    new THREE.Vector3(-56.47, -30.66, 0),
    new THREE.Vector3(56.47, 30.66, 15.88)
  );
  const rulerMm = buildRulerGroup(boxMm, 'mm');
  assert.ok(rulerMm instanceof THREE.Group);
  assert.strictEqual(rulerMm.name, 'viewport-ruler-group');
  assert.ok(rulerMm.children.length >= 2, 'Has ruler baseline and extension lines');

  // Check that line geometry has valid vertices
  const lineMesh = rulerMm.children[0];
  assert.ok(lineMesh.geometry && lineMesh.geometry.attributes.position);
  assert.ok(lineMesh.geometry.attributes.position.count > 10, 'Has ruler lines and tick marks');

  // 3. Valid box in inches
  const rulerIn = buildRulerGroup(boxMm, 'in');
  assert.ok(rulerIn instanceof THREE.Group);
  assert.ok(rulerIn.children.length >= 2);
  const lineMeshIn = rulerIn.children[0];
  assert.ok(lineMeshIn.geometry.attributes.position.count > 10);
});

test('applyTextZTaper: Retriangulates top cap to prevent inverted chord triangles across acute counter holes', () => {
  // Shape with acute triangular counter hole (similar to 'A' glyph)
  // Outer triangle/trapezoid: bottom width 50, top width 20, height 50
  const letterA = new THREE.Shape();
  letterA.moveTo(0, 0);
  letterA.lineTo(15, 0);
  letterA.lineTo(20, 15);
  letterA.lineTo(30, 15);
  letterA.lineTo(35, 0);
  letterA.lineTo(50, 0);
  letterA.lineTo(35, 50);
  letterA.lineTo(15, 50);
  letterA.closePath();

  // Acute triangular counter hole with apex at (25, 42)
  const hole = new THREE.Path();
  hole.moveTo(25, 42);
  hole.lineTo(32, 22);
  hole.lineTo(18, 22);
  hole.closePath();
  letterA.holes.push(hole);

  const depth = 6.35;
  const bevelAngle = 5;
  const topFillet = 1.4;

  const geom = new THREE.ExtrudeGeometry(letterA, { depth, steps: 8, bevelEnabled: false });
  applyTextZTaper(geom, [letterA], depth, bevelAngle, 12, topFillet);

  const pos = geom.attributes.position;
  let topCapTriCount = 0;
  let invertedCount = 0;

  for (let i = 0; i < pos.count; i += 3) {
    const az = pos.getZ(i), bz = pos.getZ(i + 1), cz = pos.getZ(i + 2);
    if (Math.abs(az - depth) < 1e-3 && Math.abs(bz - depth) < 1e-3 && Math.abs(cz - depth) < 1e-3) {
      topCapTriCount++;
      const ax = pos.getX(i), ay = pos.getY(i);
      const bx = pos.getX(i + 1), by = pos.getY(i + 1);
      const cx = pos.getX(i + 2), cy = pos.getY(i + 2);
      const signedArea = 0.5 * ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
      if (signedArea < -1e-5) {
        invertedCount++;
      }
    }
  }

  assert.ok(topCapTriCount > 0, 'Top cap contains triangles');
  assert.strictEqual(invertedCount, 0, 'All top cap triangles have strictly positive winding with zero inverted faces');
});

