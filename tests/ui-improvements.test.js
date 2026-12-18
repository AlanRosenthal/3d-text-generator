/**
 * 3D Text STL Studio — UI, Geometry & App Helper Test Suite
 * Covers screw thread generation, engraved screw depth caps, curve offsetting,
 * multi-line/kerning/Y-stretch text extraction, ruler steps, and live URL state sync.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getSyntheticTestFont } from './test-font-helper.js';
import {
  MM_PER_INCH,
  DEFAULT_THREAD_STANDARDS,
  normalizeThreadStandard,
  resolveThreadSpec,
  getEffectiveScrewDepthRatio,
  getScrewHoleDimensions,
  getScrewHolePositions,
  generateScrewThreadPlug,
  buildRulerGroup,
  getCurvesArea,
  offsetPathCurves
} from '../js/geometry.js';
import {
  APP_DEFAULT_PARAMS,
  computeScrewOffsetMm,
  buildSignSTLFilename,
  getExportPartsFromGroup,
  parseParamsFromURL,
  buildShareableURL,
  computeAddressBarUpdate,
  formatBadgeText,
  isMultilineText,
  opentypeToLetterGroups
} from '../js/app.js';

function loadTestFont() {
  return getSyntheticTestFont();
}

function makeRectShape(x0, x1, y0, y1) {
  const s = new THREE.Shape();
  s.moveTo(x0, y0);
  s.lineTo(x1, y0);
  s.lineTo(x1, y1);
  s.lineTo(x0, y1);
  s.lineTo(x0, y0);
  return s;
}

function getBoxForShapes(shapes) {
  const box = new THREE.Box2();
  const tmp = new THREE.Box2();
  shapes.forEach(s => {
    tmp.setFromPoints(s.getPoints(12));
    box.union(tmp);
  });
  return box;
}

// ============================================================================
// 1. THREAD SPEC RESOLUTION & CUSTOM CLAMPING
// ============================================================================

test('resolveThreadSpec & generateScrewThreadPlug: Built-in specs and custom diameter/pitch clamping', () => {
  // Built-in standard resolution
  const broom = resolveThreadSpec('broom-3/4-5', DEFAULT_THREAD_STANDARDS);
  assert.strictEqual(broom.majorDia, 19.05);
  assert.strictEqual(broom.pitch, 5.08);
  assert.strictEqual(broom.threadForm, 'knuckle');
  assert.strictEqual(broom.depthRatio, 0.5);

  const fallback = resolveThreadSpec('nonexistent-std', DEFAULT_THREAD_STANDARDS);
  assert.strictEqual(fallback.majorDia, DEFAULT_THREAD_STANDARDS['1/4-20'].majorDia);
  assert.strictEqual(fallback.pitch, DEFAULT_THREAD_STANDARDS['1/4-20'].pitch);

  // Custom nominal values passed via threadStandards.custom
  const customNominal = resolveThreadSpec('custom', {
    ...DEFAULT_THREAD_STANDARDS,
    custom: { name: 'Custom M10', majorDia: 10, pitch: 1.5, depthRatio: 0.54 }
  });
  assert.strictEqual(customNominal.majorDia, 10);
  assert.strictEqual(customNominal.pitch, 1.5);
  assert.strictEqual(customNominal.depthRatio, 0.54);

  // Custom direct-object form (when caller passes { majorDia, pitch } directly)
  const customDirect = resolveThreadSpec('custom', { majorDia: 14, pitch: 2.0 });
  assert.strictEqual(customDirect.majorDia, 14);
  assert.strictEqual(customDirect.pitch, 2.0);

  // Lower clamping: majorDia >= 1.5, pitch >= 0.25, depthRatio >= 0.1
  const customLow = resolveThreadSpec('custom', {
    custom: { majorDia: 0.2, pitch: 0.05, depthRatio: 0.01 }
  });
  assert.strictEqual(customLow.majorDia, 1.5);
  assert.strictEqual(customLow.pitch, 0.25);
  assert.strictEqual(customLow.depthRatio, 0.1);

  // Upper clamping: majorDia <= 50, pitch <= 10, depthRatio <= 0.9
  const customHigh = resolveThreadSpec('custom', {
    custom: { majorDia: 180, pitch: 40, depthRatio: 1.5 }
  });
  assert.strictEqual(customHigh.majorDia, 50);
  assert.strictEqual(customHigh.pitch, 10);
  assert.strictEqual(customHigh.depthRatio, 0.9);

  // Non-finite inputs fall back to default custom spec (6.35 / 1.27)
  const customInvalid = resolveThreadSpec('custom', {
    custom: { majorDia: 'abc', pitch: '' }
  });
  assert.strictEqual(customInvalid.majorDia, 6.35);
  assert.strictEqual(customInvalid.pitch, 1.27);

  // Verify generateScrewThreadPlug respects clamped custom diameter in generated 3D geometry
  const mat = new THREE.MeshStandardMaterial();
  const hiPlug = generateScrewThreadPlug(
    'custom',
    0,
    6.0,
    0.9,
    { ...DEFAULT_THREAD_STANDARDS, custom: { majorDia: 120, pitch: 25 } },
    mat
  );
  hiPlug.geometry.computeBoundingBox();
  const hiSize = hiPlug.geometry.boundingBox.getSize(new THREE.Vector3());
  // Clamped majorDia = 50 -> majorR = 25, wallThick = 1 -> outerR = 26 -> width = 52
  assert.ok(Math.abs(hiSize.x - 52.0) < 0.2, `High custom dia clamped to 50mm (outer width ~52mm, got ${hiSize.x})`);
  assert.ok(Math.abs(hiSize.y - 52.0) < 0.2);
  assert.ok(!Array.from(hiPlug.geometry.attributes.position.array).some(Number.isNaN));

  const loPlug = generateScrewThreadPlug(
    'custom',
    0,
    6.0,
    0.9,
    { ...DEFAULT_THREAD_STANDARDS, custom: { majorDia: 0.1, pitch: 0.01 } },
    mat
  );
  loPlug.geometry.computeBoundingBox();
  const loSize = loPlug.geometry.boundingBox.getSize(new THREE.Vector3());
  // Clamped majorDia = 1.5 -> majorR = 0.75, wallThick = 1 -> outerR = 1.75 -> width = 3.5
  assert.ok(Math.abs(loSize.x - 3.5) < 0.2, `Low custom dia clamped to 1.5mm (outer width ~3.5mm, got ${loSize.x})`);
  assert.ok(!Array.from(loPlug.geometry.attributes.position.array).some(Number.isNaN));
});

// ============================================================================
// 2. 3D RULER INDEPENDENT yStep & UNCLUTTERED SPRITE OFFSETS
// ============================================================================

test('buildRulerGroup: Independent yStep on asymmetric mm/inch boxes and uncluttered sprite offsets', () => {
  const countTicks = (lineMesh, rxY, ryX) => {
    const pos = lineMesh.geometry.attributes.position;
    let xTicks = 0;
    let yTicks = 0;
    for (let i = 0; i < pos.count; i += 2) {
      const x1 = pos.getX(i), y1 = pos.getY(i);
      const x2 = pos.getX(i + 1), y2 = pos.getY(i + 1);
      if (Math.abs(y1 - rxY) < 1e-4 && y2 < rxY - 1e-4 && Math.abs(x1 - x2) < 1e-4) {
        xTicks++;
      } else if (Math.abs(x1 - ryX) < 1e-4 && x2 < ryX - 1e-4 && Math.abs(y1 - y2) < 1e-4) {
        yTicks++;
      }
    }
    return { xTicks, yTicks };
  };

  // 1. Asymmetric mm box: 20 x 120 x 5 mm (xStep minor=1 -> 21 ticks; yStep minor=5 -> 25 ticks)
  const asymMmBox = new THREE.Box3(new THREE.Vector3(-10, -60, 0), new THREE.Vector3(10, 60, 5));
  const marginMm = Math.max(4.0, Math.min(14.0, Math.min(20, 120) * 0.1)); // 4.0
  const rulerMm = buildRulerGroup(asymMmBox, 'mm');
  const mmTicks = countTicks(rulerMm.children[0], -60 - marginMm, -10 - marginMm);
  assert.strictEqual(mmTicks.xTicks, 21, 'X axis uses 1mm minor ticks (21)');
  assert.strictEqual(mmTicks.yTicks, 25, 'Y axis uses independent 5mm minor ticks (25, not 121)');

  // 2. Asymmetric inch box: 1" x 10" (25.4 x 254 mm)
  const asymInBox = new THREE.Box3(
    new THREE.Vector3(-MM_PER_INCH / 2, -5 * MM_PER_INCH, 0),
    new THREE.Vector3(MM_PER_INCH / 2, 5 * MM_PER_INCH, 10)
  );
  const marginIn = Math.max(4.0, Math.min(14.0, Math.min(MM_PER_INCH, 10 * MM_PER_INCH) * 0.1));
  const rulerIn = buildRulerGroup(asymInBox, 'in');
  const inTicks = countTicks(rulerIn.children[0], -5 * MM_PER_INCH - marginIn, -MM_PER_INCH / 2 - marginIn);
  assert.strictEqual(inTicks.xTicks, 9, '1" X axis uses 0.125" minor ticks (9)');
  assert.strictEqual(inTicks.yTicks, 21, '10" Y axis uses independent 0.5" minor ticks (21, not 81)');

  // 3. Sprite baseScale, uncluttered offsets past tick tips, and numeric tick measurement labels
  const origDocument = globalThis.document;
  const drawnTexts = [];
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return {};
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 0,
            font: '',
            textAlign: '',
            textBaseline: '',
            beginPath() {},
            roundRect() {},
            rect() {},
            fill() {},
            stroke() {},
            fillText(txt) { drawnTexts.push(txt); }
          };
        }
      };
    }
  };
  try {
    const box = new THREE.Box3(new THREE.Vector3(-50, -30, 0), new THREE.Vector3(50, 30, 8));
    const margin = Math.max(4.0, Math.min(14.0, Math.min(100, 60) * 0.1)); // 6.0
    const majorTickLen = Math.max(2.5, Math.min(5.0, margin * 0.45)); // 2.7
    const ryX = -50 - margin;
    const rxY = -30 - margin;

    const grp = buildRulerGroup(box, 'mm');
    grp.children.forEach(child => {
      if (child.material) {
        assert.strictEqual(child.material.depthTest, true, 'Ruler lines and sprites are occluded by solid meshes');
      }
    });
    const sprites = grp.children.filter(c => c.isSprite);
    const summarySprites = sprites.filter(c => !c.userData?.isTickLabel);
    const tickSprites = sprites.filter(c => c.userData?.isTickLabel);
    assert.strictEqual(summarySprites.length, 3);
    assert.ok(tickSprites.length > 0, 'Generates major-tick measurement sprites');

    const [spriteW, spriteH, spriteD] = summarySprites;
    sprites.forEach((sp, idx) => {
      assert.ok(Array.isArray(sp.userData.baseScale), `Sprite ${idx} has baseScale`);
      assert.strictEqual(sp.userData.baseScale.length, 3);
      assert.strictEqual(sp.userData.baseScale[0], sp.scale.x);
      assert.strictEqual(sp.userData.baseScale[1], sp.scale.y);
      assert.strictEqual(sp.userData.baseScale[2], 1);
    });

    // End measurements sit cleanly at each ruler's end without boxes and clear tick tips
    assert.ok(Math.abs(spriteW.position.x - box.max.x) < 1e-4, 'spriteW sits at X ruler end (max.x)');
    assert.ok(spriteW.position.y + spriteW.scale.y * 0.5 < rxY - majorTickLen, 'spriteW clears X tick tips');
    assert.ok(Math.abs(spriteH.position.y - box.max.y) < 1e-4, 'spriteH sits at Y ruler end (max.y)');
    assert.ok(spriteH.position.x + spriteH.scale.x * 0.5 < ryX - majorTickLen, 'spriteH clears Y tick tips');
    assert.ok(Math.abs(spriteD.position.z - box.max.z) < 1e-4, 'spriteD sits at Z axis top end (max.z)');
    assert.ok(spriteD.position.x + spriteD.scale.x * 0.5 < ryX - majorTickLen, 'spriteD clears Z tick tips along X');
    assert.ok(spriteD.position.y < rxY - majorTickLen * 0.5, 'spriteD clears Z tick caps along Y');

    // Inch ruler formats end measurement without W:/H:/D: prefix and tick labels with inch marks
    drawnTexts.length = 0;
    const inBox = new THREE.Box3(
      new THREE.Vector3(-MM_PER_INCH, -0.5 * MM_PER_INCH, 0),
      new THREE.Vector3(MM_PER_INCH, 0.5 * MM_PER_INCH, 5)
    );
    const grpIn = buildRulerGroup(inBox, 'in');
    assert.ok(grpIn.children.some(c => c.userData?.isTickLabel), 'Inch ruler includes tick measurement sprites');
    assert.ok(drawnTexts.includes('2.00 in'), 'Inch X ruler end shows total length 2.00 in');
    assert.ok(drawnTexts.includes('0"') && drawnTexts.includes('1"'), 'Inch tick labels format 0" and 1"');
  } finally {
    if (origDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = origDocument;
    }
  }
});

// ============================================================================
// 9. SMOOTH BOLDNESS OFFSET CURVES & LINE SPACING BADGE FORMATTING
// ============================================================================

test('offsetPathCurves: Smooth outward boldening, acute convex corner beveling, inward collapse, and badge formatting', () => {
  // 1. Outward boldening on a mixed straight + curved contour increases area smoothly with finite points
  const arch = new THREE.Shape();
  arch.moveTo(0, 0);
  arch.lineTo(6, 0);
  arch.quadraticCurveTo(10, 5, 6, 10);
  arch.lineTo(0, 10);
  arch.closePath();

  const baseArea = Math.abs(getCurvesArea(arch.curves));
  const thickened = offsetPathCurves(arch.curves, 0.8);
  assert.ok(thickened.length >= 4, 'Thickened contour retains segments');
  assert.ok(
    thickened.every(c => Number.isFinite(c.v1.x) && Number.isFinite(c.v1.y) && Number.isFinite(c.v2.x) && Number.isFinite(c.v2.y)),
    'Thickened contour vertices are finite'
  );
  assert.ok(Math.abs(getCurvesArea(thickened)) > baseArea + 5, 'Outward boldening expands glyph contour area');

  // 2. Acute convex corner beveling prevents miter spikes beyond miterLimit
  const wedge = new THREE.Shape();
  wedge.moveTo(-2, 0);
  wedge.lineTo(2, 0);
  wedge.lineTo(0, 10);
  wedge.closePath();

  const boldWedge = offsetPathCurves(wedge.curves, 1.0);
  assert.ok(boldWedge.length >= 4, 'Beveled acute tip adds bevel edge');
  const maxY = Math.max(...boldWedge.map(c => Math.max(c.v1.y, c.v2.y)));
  assert.ok(maxY > 11.0 && maxY <= 12.2, `Acute tip beveled smoothly without spike (maxY=${maxY.toFixed(2)})`);

  // 3. Inward shrink beyond half-width collapses small contours cleanly
  const smallSquare = makeRectShape(0, 4, 0, 4);
  assert.deepStrictEqual(offsetPathCurves(smallSquare.curves, -5.0), []);

  // 4. Fine-stepped multiplier badge formatting preserves two decimals
  assert.strictEqual(formatBadgeText(1.2, 'x'), '1.20x');
  assert.strictEqual(formatBadgeText(1.25, 'x'), '1.25x');
});

test('isMultilineText: Detects multiple non-empty lines while ignoring empty or trailing newlines', () => {
  assert.strictEqual(isMultilineText(''), false);
  assert.strictEqual(isMultilineText('   '), false);
  assert.strictEqual(isMultilineText('Your Text Here'), false);
  assert.strictEqual(isMultilineText('Single Line\n'), false);
  assert.strictEqual(isMultilineText('Single Line\r\n   \r\n'), false);
  assert.strictEqual(isMultilineText('Line 1\nLine 2'), true);
  assert.strictEqual(isMultilineText('Line 1\r\nLine 2'), true);
  assert.strictEqual(isMultilineText('Top\n\nBottom'), true);
});

// ============================================================================
// 4. MULTI-LINE opentypeToLetterGroups & KERNING
// ============================================================================

test('opentypeToLetterGroups: Multi-line alignment (left/center/right), lineSpacing, and kerning', () => {
  const font = loadTestFont();
  const size = 24;

  const getLineBounds = (groups, targetLine) => {
    const shapes = groups.filter(g => g.lineIndex === targetLine).flatMap(g => g.shapes);
    return getBoxForShapes(shapes);
  };

  // Left alignment: both lines start near x = 0
  const leftGroups = opentypeToLetterGroups(font, 'WIDE LINE\nHI', size, 0, 0, {
    align: 'left',
    lineSpacing: 1.2,
    kerning: false
  });
  const l0Left = getLineBounds(leftGroups, 0);
  const l1Left = getLineBounds(leftGroups, 1);
  assert.ok(Math.abs(l0Left.min.x) < 1e-3, 'Line 0 min.x aligned to 0 in left mode');
  assert.ok(Math.abs(l1Left.min.x) < 1e-3, 'Line 1 min.x aligned to 0 in left mode');
  assert.ok(l1Left.max.y < l0Left.min.y, 'Line 1 sits cleanly below line 0');

  // Center alignment: both lines centered around x = 0
  const centerGroups = opentypeToLetterGroups(font, 'WIDE LINE\nHI', size, 0, 0, {
    align: 'center',
    lineSpacing: 1.2,
    kerning: false
  });
  const l0Center = getLineBounds(centerGroups, 0);
  const l1Center = getLineBounds(centerGroups, 1);
  assert.ok(Math.abs(l0Center.getCenter(new THREE.Vector2()).x) < 1e-3, 'Line 0 centered at X=0');
  assert.ok(Math.abs(l1Center.getCenter(new THREE.Vector2()).x) < 1e-3, 'Line 1 centered at X=0');

  // Right alignment: both lines end near x = 0
  const rightGroups = opentypeToLetterGroups(font, 'WIDE LINE\nHI', size, 0, 0, {
    align: 'right',
    lineSpacing: 1.2,
    kerning: false
  });
  const l0Right = getLineBounds(rightGroups, 0);
  const l1Right = getLineBounds(rightGroups, 1);
  assert.ok(Math.abs(l0Right.max.x) < 1e-3, 'Line 0 max.x aligned to 0 in right mode');
  assert.ok(Math.abs(l1Right.max.x) < 1e-3, 'Line 1 max.x aligned to 0 in right mode');

  // lineSpacing increases vertical separation between lines
  const wideSpacingGroups = opentypeToLetterGroups(font, 'TOP\nBOTTOM', size, 0, 0, {
    align: 'center',
    lineSpacing: 2.0,
    kerning: false
  });
  const tightSpacingGroups = opentypeToLetterGroups(font, 'TOP\nBOTTOM', size, 0, 0, {
    align: 'center',
    lineSpacing: 1.0,
    kerning: false
  });
  const wideDy = getLineBounds(wideSpacingGroups, 0).min.y - getLineBounds(wideSpacingGroups, 1).max.y;
  const tightDy = getLineBounds(tightSpacingGroups, 0).min.y - getLineBounds(tightSpacingGroups, 1).max.y;
  assert.ok(Math.abs((wideDy - tightDy) - size * (2.0 - 1.0)) < 0.25, 'lineSpacing shifts line baseline by size * delta');

  // useKerning reduces advance across kerning pairs like "AV" / "TA"
  assert.ok(font.getKerningValue(font.charToGlyph('A'), font.charToGlyph('V')) < 0);
  assert.ok(font.getKerningValue(font.charToGlyph('T'), font.charToGlyph('A')) < 0);
  const unkerned = opentypeToLetterGroups(font, 'AVATAR', size, 0, 0, { kerning: false });
  const kerned = opentypeToLetterGroups(font, 'AVATAR', size, 0, 0, { kerning: true });
  const unkernedW = getBoxForShapes(unkerned.flatMap(g => g.shapes)).getSize(new THREE.Vector2()).x;
  const kernedW = getBoxForShapes(kerned.flatMap(g => g.shapes)).getSize(new THREE.Vector2()).x;
  assert.ok(kernedW < unkernedW - 1.0, `Kerning tightens AVATAR width (${kernedW.toFixed(2)} < ${unkernedW.toFixed(2)})`);
});

// ============================================================================
// 12. URL PARAMETER HYDRATION, ROUND-TRIP & NEW APP HELPERS
// ============================================================================

test('parseParamsFromURL & buildShareableURL: Multi-line, mirrorText, legacy query hygiene, and dafont normalization', () => {
  // 1. Out-of-range clamping for new Y-stretch & screw parameters + metric M8 pitchUnit hydration
  const clamped = parseParamsFromURL('?stretchY=9999&screwOffset=-999&screwDepth=2.5&screwCount=20&screwSpacing=2&threadStandard=m8');
  assert.strictEqual(clamped.params.textStretchY, 500);
  assert.strictEqual(clamped.params.mountHoleOffset, -10);
  assert.strictEqual(clamped.params.mountHoleDepthRatio, 1.0);
  assert.strictEqual(clamped.params.screwCount, 6);
  assert.strictEqual(clamped.params.screwSpacing, 4);
  assert.strictEqual(clamped.params.threadStandard, 'm8');
  assert.strictEqual(clamped.params.screwPitchUnit, 'mm');

  // 2. Legacy removed URL params (?magnetHole=true&magnetDepth=10&bed=180x180) must NOT inflate baseplateThickness or serialize
  const legacyCleaned = parseParamsFromURL('?magnetHole=true&magnetDepth=10&bed=180x180&puzzleEdge=true&format=3mf&flipExport=true');
  assert.strictEqual(legacyCleaned.params.baseplateThickness, APP_DEFAULT_PARAMS.baseplateThickness);
  assert.strictEqual(computeAddressBarUpdate('http://localhost:8000/', legacyCleaned.params), null);

  // 3. Multi-line alignment/spacing, mirrorText, dafont URL
  const fullParsed = parseParamsFromURL(
    '?font=dafont&dafont=https://www.dafont.com/akira.font&text=LINE1%0ALINE2&align=left&lineSpacing=1.65&mirrorText=true'
  );
  assert.strictEqual(fullParsed.params.font, 'dafont');
  assert.strictEqual(fullParsed.params.dafontUrl, 'https://www.dafont.com/akira.font');
  assert.strictEqual(fullParsed.params.text, 'LINE1\nLINE2');
  assert.strictEqual(fullParsed.params.textAlign, 'left');
  assert.strictEqual(fullParsed.params.lineSpacing, 1.65);
  assert.strictEqual(fullParsed.params.mirrorText, true);

  // Legacy builtin/builtin-sans font links normalize to dafont; baseplate=false disables screw hole hardware
  const legacyBuiltinSans = parseParamsFromURL('?font=builtin-sans&baseplate=false&mountHole=true');
  assert.strictEqual(legacyBuiltinSans.params.font, 'dafont');
  assert.strictEqual(legacyBuiltinSans.params.mountHoleEnabled, false);

  const legacyBuiltin = parseParamsFromURL('?font=builtin');
  assert.strictEqual(legacyBuiltin.params.font, 'dafont');

  // buildShareableURL round-trip & legacy local/builtin-sans fallback to dafont
  const sharedUrl = buildShareableURL('https://example.com/studio', fullParsed.params, 'dafont');
  const roundTrip = parseParamsFromURL(new URL(sharedUrl).search);
  assert.strictEqual(roundTrip.params.font, 'dafont');
  assert.strictEqual(roundTrip.params.dafontUrl, 'https://www.dafont.com/akira.font');
  assert.strictEqual(roundTrip.params.text, 'LINE1\nLINE2');
  assert.strictEqual(roundTrip.params.textAlign, 'left');
  assert.strictEqual(roundTrip.params.lineSpacing, 1.65);
  assert.strictEqual(roundTrip.params.mirrorText, true);

  const localShared = buildShareableURL('https://example.com/studio', { ...APP_DEFAULT_PARAMS, font: 'local' }, 'local');
  assert.strictEqual(parseParamsFromURL(new URL(localShared).search).params.font, 'dafont');
});

test('App helpers: buildSignSTLFilename & getExportPartsFromGroup', () => {
  assert.strictEqual(
    buildSignSTLFilename('Agile Sloth', 'Hi', 'engraved', true),
    'Agile_Sloth_3D_Hi_ENGRAVED_MIRRORED.stl'
  );

  // getExportPartsFromGroup semantic grouping, exclusion of alignment/seam overlays, centerAtOrigin, and flipFaceDown
  const root = new THREE.Group();
  root.position.set(10, 5, 0);

  const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 2), new THREE.MeshStandardMaterial());
  baseMesh.position.set(10, 5, 1);
  baseMesh.userData.partRole = 'base';
  root.add(baseMesh);

  const textMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 4), new THREE.MeshStandardMaterial());
  textMesh.position.set(10, 5, 4);
  textMesh.userData.partRole = 'text';
  root.add(textMesh);

  const alignGroup = new THREE.Group();
  alignGroup.userData.isAlignmentHardware = true;
  const alignMesh = new THREE.Mesh(new THREE.BoxGeometry(15, 2, 1), new THREE.MeshStandardMaterial());
  alignGroup.add(alignMesh);
  root.add(alignGroup);

  const seamOverlay = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  seamOverlay.userData.isSeamOverlay = true;
  root.add(seamOverlay);

  const partsCentered = getExportPartsFromGroup(root, APP_DEFAULT_PARAMS, {
    flipFaceDown: false,
    centerAtOrigin: true
  });
  assert.strictEqual(partsCentered.length, 2, 'Excludes alignment hardware and seam overlay');
  assert.strictEqual(partsCentered[0].name, 'Baseplate');
  assert.strictEqual(partsCentered[1].name, 'Text');
  partsCentered[1].geometry.computeBoundingBox();
  assert.ok(Math.abs(partsCentered[1].geometry.boundingBox.min.z - 2.0) < 1e-4);
  assert.ok(Math.abs(partsCentered[1].geometry.boundingBox.max.z - 6.0) < 1e-4);

  const partsFlipped = getExportPartsFromGroup(root, APP_DEFAULT_PARAMS, {
    flipFaceDown: true,
    centerAtOrigin: true
  });
  partsFlipped[0].geometry.computeBoundingBox();
  partsFlipped[1].geometry.computeBoundingBox();
  // Text top (was z=6) flips to z=0; baseplate bottom (was z=0) flips to z=6
  assert.ok(Math.abs(partsFlipped[1].geometry.boundingBox.min.z - 0.0) < 1e-4);
  assert.ok(Math.abs(partsFlipped[0].geometry.boundingBox.max.z - 6.0) < 1e-4);
});

test('Screw hole helpers: Standards (#8-32, M8), engraved depth cap, through-hole bore, spacing, and URL round-trip', () => {
  // 1. Thread standards & TPI normalization
  assert.strictEqual(normalizeThreadStandard('#8-32'), '8-32');
  assert.strictEqual(DEFAULT_THREAD_STANDARDS['8-32'].majorDia, 4.17);
  assert.ok(Math.abs(MM_PER_INCH / DEFAULT_THREAD_STANDARDS['8-32'].pitch - 32) < 0.01);
  assert.strictEqual(DEFAULT_THREAD_STANDARDS.m8.majorDia, 8.0);
  assert.strictEqual(DEFAULT_THREAD_STANDARDS.m8.pitch, 1.25);

  // 2. getEffectiveScrewDepthRatio: Embossed allows 1.0 through-hole, Engraved caps at 0.90 blind pocket
  assert.strictEqual(getEffectiveScrewDepthRatio('embossed', 1.0), 1.0);
  assert.strictEqual(getEffectiveScrewDepthRatio('engraved', 1.0), 0.90);
  assert.strictEqual(getEffectiveScrewDepthRatio('engraved', 0.75), 0.75);
  assert.strictEqual(getEffectiveScrewDepthRatio('embossed', 0.1), 0.25);

  // 3. getScrewHoleDimensions (blind roof separation vs 100% through-hole)
  const blindDefault = getScrewHoleDimensions(2.0, 0.80);
  assert.strictEqual(blindDefault.isThroughHole, false);
  assert.strictEqual(Number(blindDefault.ceilingZ.toFixed(2)), 1.6);
  assert.strictEqual(Number(blindDefault.plugTopZ.toFixed(2)), 1.8);
  assert.strictEqual(Number(blindDefault.capDepth.toFixed(2)), 0.2);

  const tightBlind = getScrewHoleDimensions(2.0, 0.99);
  assert.strictEqual(tightBlind.isThroughHole, false);
  assert.ok(tightBlind.plugTopZ - tightBlind.ceilingZ >= 0.01);

  const throughHole = getScrewHoleDimensions(2.5, 1.0);
  assert.strictEqual(throughHole.isThroughHole, true);
  assert.strictEqual(throughHole.ceilingZ, 2.5);
  assert.strictEqual(throughHole.plugTopZ, 2.5);
  assert.strictEqual(throughHole.capDepth, 0);

  // 4. generateScrewThreadPlug with depthRatio = 1.0 produces open through-bore (no blind center cap vertices)
  const mat = new THREE.MeshStandardMaterial();
  const openPlug = generateScrewThreadPlug('m6', 0, 3.0, 1.0, DEFAULT_THREAD_STANDARDS, mat);
  assert.ok(openPlug.isMesh);
  const openPos = openPlug.geometry.attributes.position;
  assert.ok(openPos.count > 0);
  assert.ok(!Array.from(openPos.array).some(Number.isNaN));
  openPlug.geometry.computeBoundingBox();
  assert.ok(Math.abs(openPlug.geometry.boundingBox.min.z - 0) < 1e-4);
  assert.ok(Math.abs(openPlug.geometry.boundingBox.max.z - 3.0) < 1e-4);
  let hasCenterVertex = false;
  for (let i = 0; i < openPos.count; i++) {
    if (Math.hypot(openPos.getX(i), openPos.getY(i)) < 1e-4) {
      hasCenterVertex = true;
      break;
    }
  }
  assert.strictEqual(hasCenterVertex, false, 'Through-hole plug leaves center bore open with no blind ceiling disc');

  // 5. getScrewHolePositions (single, auto, custom, fitCount===1 fallback, extraEdgeClearance, inch warning)
  const single = getScrewHolePositions(100, 24, 1, 4.25, 'auto', 40);
  assert.deepStrictEqual(single.positions, [{ x: 0, y: 0 }]);
  assert.strictEqual(single.warning, '');

  const autoThree = getScrewHolePositions(120, 24, 3, 4.25, 'auto', 40);
  assert.strictEqual(autoThree.positions.length, 3);
  assert.strictEqual(Number(autoThree.positions[1].x.toFixed(4)), 0);
  assert.ok(Math.abs(autoThree.positions[2].x - autoThree.positions[1].x - autoThree.effectiveSpacing) < 1e-6);
  assert.ok(Math.abs(autoThree.positions[1].x - autoThree.positions[0].x - autoThree.effectiveSpacing) < 1e-6);

  const customThree = getScrewHolePositions(120, 24, 3, 4.25, 'custom', 30);
  assert.strictEqual(customThree.positions.length, 3);
  assert.strictEqual(Number(customThree.effectiveSpacing.toFixed(2)), 30);
  assert.strictEqual(customThree.positions[0].x, -30);
  assert.strictEqual(customThree.positions[2].x, 30);
  assert.strictEqual(customThree.warning, '');

  const tooClose = getScrewHolePositions(120, 24, 3, 4.25, 'custom', 4, {}, 'mm');
  assert.strictEqual(Number(tooClose.effectiveSpacing.toFixed(2)), 9.5);
  assert.match(tooClose.warning, /9\.5 mm minimum/i);

  const tooCloseInches = getScrewHolePositions(120, 24, 3, 4.25, 'custom', 4, {}, 'in');
  assert.match(tooCloseInches.warning, /0\.374 in minimum/i);

  const tooWide = getScrewHolePositions(60, 24, 2, 4.25, 'custom', 90, {}, 'mm');
  assert.strictEqual(Number(tooWide.effectiveSpacing.toFixed(2)), 49.5);
  assert.match(tooWide.warning, /edges/i);

  const narrowFit = getScrewHolePositions(28, 24, 4, 4.25, 'auto', 40);
  assert.strictEqual(narrowFit.positions.length, 2);
  assert.match(narrowFit.warning, /fits 2 of 4/i);

  // Narrow plate that only fits 1 hole when 3 requested + asymmetric extraEdgeClearance
  const fitOne = getScrewHolePositions(18, 24, 3, 4.25, 'auto', 40);
  assert.strictEqual(fitOne.positions.length, 1);
  assert.match(fitOne.warning, /only fits 1/i);

  const shiftedClearance = getScrewHolePositions(60, 24, 1, 4.25, 'auto', 40, { left: 10, right: 0 });
  assert.strictEqual(shiftedClearance.positions.length, 1);
  assert.strictEqual(shiftedClearance.positions[0].x, 5);

  const tooSmall = getScrewHolePositions(8, 8, 2, 4.25, 'auto', 40);
  assert.strictEqual(tooSmall.positions.length, 0);
  assert.match(tooSmall.warning, /too small/i);

  // 6. URL hydration and round-trip for screw hole settings
  const presetHydrated = parseParamsFromURL('?mountHole=true&threadStandard=%238-32');
  assert.strictEqual(presetHydrated.params.mountHoleEnabled, true);
  assert.strictEqual(presetHydrated.params.threadStandard, '8-32');
  assert.strictEqual(presetHydrated.params.screwMajorDia, 4.17);
  assert.strictEqual(presetHydrated.params.screwPitch, 0.79375);
  assert.strictEqual(presetHydrated.params.screwPitchUnit, 'tpi');

  const noBaseScrew = parseParamsFromURL('?baseplate=false&mountHole=true');
  assert.strictEqual(noBaseScrew.params.mountHoleEnabled, false);

  // Legacy screw-hole URL fallbacks (tolerance mm -> %, holeDepthRatio -> screwDepth)
  const legacyM6 = parseParamsFromURL('?mountHole=true&threadStandard=m6&tolerance=0.3&holeDepthRatio=1');
  assert.strictEqual(legacyM6.params.mountHoleOffset, 5);
  assert.strictEqual(legacyM6.params.mountHoleDepthRatio, 1.0);

  const legacyDefaultDia = parseParamsFromURL('?mountHole=true&tolerance=0.2');
  assert.strictEqual(legacyDefaultDia.params.mountHoleOffset, 3.15);

  const legacyClampedHigh = parseParamsFromURL('?mountHole=true&threadStandard=m3&tolerance=5');
  assert.strictEqual(legacyClampedHigh.params.mountHoleOffset, 25);

  const legacyClampedLow = parseParamsFromURL('?mountHole=true&threadStandard=m3&tolerance=-5');
  assert.strictEqual(legacyClampedLow.params.mountHoleOffset, -10);

  const modernPrecedence = parseParamsFromURL(
    '?mountHole=true&threadStandard=m6&tolerance=0.3&screwOffset=2.5&holeDepthRatio=1&screwDepth=0.75'
  );
  assert.strictEqual(modernPrecedence.params.mountHoleOffset, 2.5);
  assert.strictEqual(modernPrecedence.params.mountHoleDepthRatio, 0.75);

  const customParsed = parseParamsFromURL(
    '?mountHole=true&threadStandard=custom&screwDia=8.5&screwPitch=1.25&screwPitchUnit=mm' +
    '&screwOffset=3.5&screwDepth=0.9&screwCount=3&screwSpacingMode=custom&screwSpacing=32'
  );
  const sharedScrewUrl = buildShareableURL('https://example.com/studio', customParsed.params, 'dafont');
  const screwRoundTrip = parseParamsFromURL(new URL(sharedScrewUrl).search);
  assert.strictEqual(screwRoundTrip.params.mountHoleEnabled, true);
  assert.strictEqual(screwRoundTrip.params.threadStandard, 'custom');
  assert.strictEqual(screwRoundTrip.params.screwMajorDia, 8.5);
  assert.strictEqual(screwRoundTrip.params.screwPitch, 1.25);
  assert.strictEqual(screwRoundTrip.params.screwPitchUnit, 'mm');
  assert.strictEqual(screwRoundTrip.params.mountHoleOffset, 3.5);
  assert.strictEqual(screwRoundTrip.params.mountHoleDepthRatio, 0.9);
  assert.strictEqual(screwRoundTrip.params.screwCount, 3);
  assert.strictEqual(screwRoundTrip.params.screwSpacingMode, 'custom');
  assert.strictEqual(screwRoundTrip.params.screwSpacing, 32);

  // 7. Percent fit tolerance conversion, edge clamping (majorDia >= 1.0mm), & badge formatting
  assert.ok(Math.abs(computeScrewOffsetMm(19.05, 3.0) - 0.5715) < 1e-6);
  assert.ok(Math.abs(computeScrewOffsetMm(6.35, -2.0) - (-0.127)) < 1e-6);
  assert.strictEqual(computeScrewOffsetMm(6.35, 0), 0);
  assert.strictEqual(computeScrewOffsetMm(-5, 3.0), 0);
  assert.strictEqual(computeScrewOffsetMm(NaN, 3.0), 0);
  assert.strictEqual(formatBadgeText(3.5, '%', true), '+3.5%');
  assert.strictEqual(formatBadgeText(-1.5, '%', true), '-1.5%');
  assert.strictEqual(formatBadgeText(80, '%', false), '80%');

  const minClampedOffsetMm = computeScrewOffsetMm(1.5, -90);
  const minClampedPlug = generateScrewThreadPlug(
    'custom',
    minClampedOffsetMm,
    4.0,
    0.8,
    { ...DEFAULT_THREAD_STANDARDS, custom: { majorDia: 1.5, pitch: 0.5 } },
    mat
  );
  minClampedPlug.geometry.computeBoundingBox();
  const minPlugSize = minClampedPlug.geometry.boundingBox.getSize(new THREE.Vector3());
  // Clamped majorDia = max(1.0, 1.5 - 1.35) = 1.0mm -> outerR = 1.5mm -> width = 3.0mm
  assert.ok(Math.abs(minPlugSize.x - 3.0) < 0.2, `Negative % offset clamps thread majorDia >= 1.0mm (width=${minPlugSize.x.toFixed(2)})`);
});

test('Y-Axis Stretch: single/multi-line opentypeToLetterGroups scaling (<1 & >1 + boldness) and URL round-trip', () => {
  const font = loadTestFont();
  const baseSingle = opentypeToLetterGroups(font, 'TEST', 20, 0, 0);
  const stretchedSingle = opentypeToLetterGroups(font, 'TEST', 20, 0, 0, { scaleY: 1.8 });
  const squashedSingle = opentypeToLetterGroups(font, 'TEST', 20, 0, 0, { scaleY: 0.5 });
  const boldStretched = opentypeToLetterGroups(font, 'BA', 20, 0, 0.4, { scaleY: 1.6 });

  const baseBox = getBoxForShapes(baseSingle.flatMap(g => g.shapes));
  const stretchedBox = getBoxForShapes(stretchedSingle.flatMap(g => g.shapes));
  const squashedBox = getBoxForShapes(squashedSingle.flatMap(g => g.shapes));

  const baseW = baseBox.max.x - baseBox.min.x;
  const baseH = baseBox.max.y - baseBox.min.y;
  const stretchedW = stretchedBox.max.x - stretchedBox.min.x;
  const stretchedH = stretchedBox.max.y - stretchedBox.min.y;
  const squashedH = squashedBox.max.y - squashedBox.min.y;
  assert.ok(Math.abs(stretchedW - baseW) < 0.05, `Single-line width unchanged (${stretchedW.toFixed(2)} vs ${baseW.toFixed(2)})`);
  assert.ok(Math.abs((stretchedH / baseH) - 1.8) < 0.02, `Single-line height scales 1.8x (${(stretchedH / baseH).toFixed(3)})`);
  assert.ok(Math.abs((squashedH / baseH) - 0.5) < 0.02, `Single-line height scales 0.5x (${(squashedH / baseH).toFixed(3)})`);

  // Boldening + Y-stretch maintains positive CCW contours and CW holes
  assert.strictEqual(boldStretched.length, 2);
  boldStretched.forEach(g => {
    g.shapes.forEach(s => {
      assert.ok(getCurvesArea(s.curves) > 0);
      s.holes.forEach(h => assert.ok(getCurvesArea(h.curves) < 0));
    });
  });

  // Multi-line vertical spacing scales with scaleY so lines stay separated
  const stretchedMulti = opentypeToLetterGroups(font, 'AB\nCD', 20, 0, 0, { scaleY: 1.8, lineSpacing: 1.2 });
  const line0Box = getBoxForShapes(stretchedMulti.filter(g => g.lineIndex === 0).flatMap(g => g.shapes));
  const line1Box = getBoxForShapes(stretchedMulti.filter(g => g.lineIndex === 1).flatMap(g => g.shapes));
  assert.ok(line0Box.min.y > line1Box.max.y, 'Multi-line rows remain vertically separated at 180% Y stretch');

  // URL parameter parsing & round-trip (?stretchY=175)
  const parsed = parseParamsFromURL('?stretchY=175');
  assert.strictEqual(parsed.params.textStretchY, 175);
  const sharedUrl = buildShareableURL('https://example.com/studio', parsed.params, 'dafont');
  const roundTrip = parseParamsFromURL(new URL(sharedUrl).search);
  assert.strictEqual(roundTrip.params.textStretchY, 175);
});

test('computeAddressBarUpdate: Live URL sync diffing, idempotency, defaults reset, subpaths & hashes', () => {
  // 1. Default params on clean URL produce null (no-op)
  assert.strictEqual(
    computeAddressBarUpdate('http://localhost:8000/', { ...APP_DEFAULT_PARAMS }),
    null
  );

  // 2. Modified params include only non-default parameters
  const modified = {
    ...APP_DEFAULT_PARAMS,
    text: 'LIVE',
    fontSize: 30,
    textStretchY: 160,
    mountHoleEnabled: true,
    textColor: '#ff00aa'
  };
  const nextRel = computeAddressBarUpdate('http://localhost:8000/', modified);
  assert.ok(nextRel && nextRel.startsWith('/?'));
  const parsedNext = new URLSearchParams(nextRel.slice(2));
  assert.strictEqual(parsedNext.get('text'), 'LIVE');
  assert.strictEqual(parsedNext.get('fontHeight'), '30');
  assert.strictEqual(parsedNext.get('stretchY'), '160');
  assert.strictEqual(parsedNext.get('mountHole'), 'true');
  assert.strictEqual(parsedNext.get('textColor'), '#ff00aa');
  assert.strictEqual(parsedNext.has('baseThickness'), false, 'Default values remain omitted');

  // 3. Idempotent when address bar already matches current params
  assert.strictEqual(
    computeAddressBarUpdate(`http://localhost:8000${nextRel}`, modified),
    null
  );

  // 4. Resetting all params back to defaults clears query string cleanly
  assert.strictEqual(
    computeAddressBarUpdate(`http://localhost:8000${nextRel}`, { ...APP_DEFAULT_PARAMS }),
    '/'
  );

  // 5. Subpaths and #hash fragments are preserved
  const subpathUpdate = computeAddressBarUpdate('https://example.com/studio/?text=OLD#preview', {
    ...APP_DEFAULT_PARAMS,
    text: 'NEW'
  });
  assert.strictEqual(subpathUpdate, '/studio/?text=NEW#preview');
  assert.strictEqual(
    computeAddressBarUpdate('https://example.com/studio/?text=NEW#preview', { ...APP_DEFAULT_PARAMS }),
    '/studio/#preview'
  );

  // 6. Custom daFont URL adds ?font=dafont&dafont=... and resetting clears both
  const customFontParams = {
    ...APP_DEFAULT_PARAMS,
    dafontUrl: 'https://www.dafont.com/akira.font'
  };
  const fontUpdate = computeAddressBarUpdate('http://localhost:8000/', customFontParams);
  assert.ok(fontUpdate);
  const fontSearch = new URLSearchParams(fontUpdate.split('?')[1]);
  assert.strictEqual(fontSearch.get('font'), 'dafont');
  assert.strictEqual(fontSearch.get('dafont'), 'https://www.dafont.com/akira.font');
  assert.strictEqual(
    computeAddressBarUpdate(`http://localhost:8000${fontUpdate}`, { ...APP_DEFAULT_PARAMS }),
    '/'
  );

  // 7. Invalid href safely returns null
  assert.strictEqual(computeAddressBarUpdate('not a valid url', modified), null);
});
