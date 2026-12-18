/**
 * In-memory synthetic OpenType font and ZIP fixture builder for CI-safe tests.
 * Avoids any dependency on gitignored local font files in scratch/.
 */

import opentype from 'opentype.js';
import JSZip from 'jszip';

function addClosedRect(path, x0, y0, x1, y1, ccw = true) {
  path.moveTo(x0, y0);
  if (ccw) {
    path.lineTo(x1, y0);
    path.lineTo(x1, y1);
    path.lineTo(x0, y1);
  } else {
    path.lineTo(x0, y1);
    path.lineTo(x1, y1);
    path.lineTo(x1, y0);
  }
  path.close();
}

function addClosedTriangle(path, p0, p1, p2) {
  path.moveTo(p0[0], p0[1]);
  path.lineTo(p1[0], p1[1]);
  path.lineTo(p2[0], p2[1]);
  path.close();
}

function makeGlyph(name, unicode, advanceWidth, buildPathFn) {
  const p = new opentype.Path();
  if (typeof buildPathFn === 'function') {
    buildPathFn(p);
  }
  return new opentype.Glyph({
    name,
    unicode,
    advanceWidth,
    path: p
  });
}

let cachedSyntheticFont = null;

/**
 * Create (and cache) an in-memory opentype.Font covering ASCII test strings,
 * multi-hole glyphs ('B', 'O', 'A', 'D', 'b'), nested boxed islands ('X'),
 * and negative kerning pairs ('AV', 'VA', 'TA').
 */
export function getSyntheticTestFont() {
  if (cachedSyntheticFont) return cachedSyntheticFont;

  const glyphs = [
    makeGlyph('.notdef', 0, 500, (p) => addClosedRect(p, 50, 0, 450, 700, true)),
    makeGlyph('space', 32, 280),

    // 'A': solid wedge with wide triangular counter hole that survives +2mm boldening
    makeGlyph('A', 65, 680, (p) => {
      addClosedRect(p, 40, 0, 640, 720, true);
      addClosedRect(p, 180, 140, 500, 580, false);
    }),

    // 'B': wide bar with one large counter (survives +2mm) and one thin counter (collapses cleanly without inversion)
    makeGlyph('B', 66, 700, (p) => {
      addClosedRect(p, 40, 0, 660, 720, true);
      // Thin upper slit (height 120 units -> 3mm @ fontSize=25, collapses under +2mm radial expansion)
      addClosedRect(p, 160, 500, 540, 620, false);
      // Large lower counter (360x280 units -> 9x7mm @ fontSize=25, survives +2mm boldening as CW hole)
      addClosedRect(p, 160, 100, 520, 420, false);
    }),

    // 'C', 'E', 'G', 'H', 'I', 'K', 'L', 'M', 'N', 'P', 'R', 'S', 'T', 'V', 'W'
    makeGlyph('C', 67, 620, (p) => addClosedRect(p, 50, 0, 570, 720, true)),
    makeGlyph('D', 68, 680, (p) => {
      addClosedRect(p, 40, 0, 640, 720, true);
      addClosedRect(p, 180, 140, 500, 580, false);
    }),
    makeGlyph('E', 69, 600, (p) => addClosedRect(p, 50, 0, 550, 720, true)),
    makeGlyph('G', 71, 660, (p) => addClosedRect(p, 50, 0, 610, 720, true)),
    makeGlyph('H', 72, 680, (p) => addClosedRect(p, 50, 0, 630, 720, true)),
    makeGlyph('I', 73, 300, (p) => addClosedRect(p, 60, 0, 240, 720, true)),
    makeGlyph('K', 75, 640, (p) => addClosedRect(p, 50, 0, 590, 720, true)),
    makeGlyph('L', 76, 560, (p) => addClosedRect(p, 50, 0, 510, 720, true)),
    makeGlyph('M', 77, 780, (p) => addClosedRect(p, 50, 0, 730, 720, true)),
    makeGlyph('N', 78, 680, (p) => addClosedRect(p, 50, 0, 630, 720, true)),
    makeGlyph('O', 79, 720, (p) => {
      addClosedRect(p, 40, 0, 680, 720, true);
      addClosedRect(p, 180, 140, 540, 580, false);
    }),
    makeGlyph('P', 80, 620, (p) => addClosedRect(p, 50, 0, 570, 720, true)),
    makeGlyph('R', 82, 650, (p) => addClosedRect(p, 50, 0, 600, 720, true)),
    makeGlyph('S', 83, 600, (p) => addClosedRect(p, 50, 0, 550, 720, true)),
    makeGlyph('T', 84, 620, (p) => addClosedRect(p, 40, 0, 580, 720, true)),
    makeGlyph('V', 86, 640, (p) => {
      addClosedTriangle(p, [60, 720], [580, 720], [320, 0]);
    }),
    makeGlyph('W', 87, 820, (p) => addClosedRect(p, 40, 0, 780, 720, true)),

    // 'X': 2-level nested boxed glyph (outer frame -> inner cutout -> center island)
    makeGlyph('X', 88, 700, (p) => {
      addClosedRect(p, 40, 0, 660, 720, true);
      addClosedRect(p, 120, 80, 580, 640, false);
      addClosedRect(p, 240, 200, 460, 520, true);
    }),

    // Lowercase 'a', 'b'
    makeGlyph('a', 97, 560, (p) => {
      addClosedRect(p, 40, 0, 520, 540, true);
      addClosedRect(p, 160, 120, 400, 400, false);
    }),
    makeGlyph('b', 98, 580, (p) => {
      addClosedRect(p, 40, 0, 540, 720, true);
      addClosedRect(p, 160, 120, 420, 400, false);
    })
  ];

  const font = new opentype.Font({
    familyName: 'SyntheticStudioTest',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs
  });

  // Assign explicit sequential glyph indices & wire kerning pairs for 'AV', 'VA', 'TA'
  font.kerningPairs = font.kerningPairs || {};
  const byChar = new Map();
  for (let i = 0; i < font.glyphs.length; i++) {
    const g = font.glyphs.get(i);
    if (g) {
      g.index = i;
      if (g.unicode) {
        byChar.set(String.fromCharCode(g.unicode), i);
      }
    }
  }
  const setKern = (leftCh, rightCh, val) => {
    const li = byChar.get(leftCh);
    const ri = byChar.get(rightCh);
    if (li !== undefined && ri !== undefined) {
      font.kerningPairs[`${li},${ri}`] = val;
    }
  };
  setKern('A', 'V', -120);
  setKern('V', 'A', -100);
  setKern('T', 'A', -120);

  cachedSyntheticFont = font;
  return font;
}

/**
 * Generate an in-memory ZIP ArrayBuffer containing synthetic font packages and a README.
 */
export async function createSyntheticFontZipArrayBuffer() {
  const font = getSyntheticTestFont();
  const fontBytes = new Uint8Array(font.toArrayBuffer());
  const zip = new JSZip();
  zip.file('SyntheticDemo-Regular.otf', fontBytes);
  zip.file('SyntheticDemo-Italic.woff', new Uint8Array(64));
  zip.file('README.txt', 'Synthetic test font archive');
  return zip.generateAsync({ type: 'arraybuffer' });
}
