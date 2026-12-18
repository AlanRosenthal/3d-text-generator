/**
 * 3D Text STL Studio — Phase 1 & Phase 2 Audit Regression Test Suite
 * Covers hardened worker.js security controls, untested geometry.js exports,
 * boundary/edge cases, and regression tests for audited defects.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import opentype from 'opentype.js';
import JSZip from 'jszip';
import { getSyntheticTestFont, createSyntheticFontZipArrayBuffer } from './test-font-helper.js';
import worker, {
  MAX_RESPONSE_BYTES,
  MIN_RESPONSE_BYTES,
  FETCH_TIMEOUT_MS,
  MAX_REDIRECTS,
  validateTargetUrl
} from '../worker.js';
import {
  DEFAULT_THREAD_STANDARDS,
  normalizeThreadStandard,
  formatUnitValue,
  parseUnitInputValue,
  getEffectiveTextBounds,
  createTextFrameShape,
  createBaseplateShape,
  applyTextZTaper,
  pruneDegenerateTriangles,
  cleanCollinearShape,
  filterMicroNotches,
  mirrorCurve2DX,
  mirrorShape2DX,
  translateCurve2D,
  translateShape2D,
  reverseCurve,
  getCurvesArea,
  shapesToPolyCoords,
  polyCoordsToShapes,
  pointInPolygon,
  offsetPathCurves,
  generateScrewThreadPlug,
  buildRulerGroup
} from '../js/geometry.js';
import {
  APP_DEFAULT_PARAMS,
  parseDafontUrl,
  detectPackageMagic,
  selectFontFilesFromZip,
  formatBadgeText,
  sanitizeFilenamePart,
  buildSignSTLFilename,
  parseParamsFromURL,
  buildShareableURL,
  disposeObject3D,
  buildCarvedBaseplateShapes,
  opentypeToLetterGroups,
  opentypeToThreeShapes
} from '../js/app.js';

function makeRectShape(x0, x1, y0, y1) {
  const s = new THREE.Shape();
  s.moveTo(x0, y0);
  s.lineTo(x1, y0);
  s.lineTo(x1, y1);
  s.lineTo(x0, y1);
  s.lineTo(x0, y0);
  return s;
}

// ============================================================================
// SECTION 1: WORKER SECURITY & HARDENING TESTS
// ============================================================================

test('Worker API: Enforces GET and OPTIONS methods only (405 for POST/PUT/DELETE/PATCH/HEAD)', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(new Uint8Array(256), { status: 200 });
  };

  try {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
      const req = new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=akira', { method });
      const res = await worker.fetch(req);
      assert.strictEqual(res.status, 405, `Method ${method} rejected with 405`);
      assert.strictEqual(res.headers.get('Allow'), 'GET, OPTIONS');
      assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
      assert.strictEqual(res.headers.get('Content-Type'), 'text/plain; charset=utf-8');
    }
    assert.strictEqual(fetchCalled, false, 'Upstream fetch never invoked for disallowed methods');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker API: OPTIONS preflight includes CORS and security headers', async () => {
  const res = await worker.fetch(new Request('https://worker.dev/', { method: 'OPTIONS' }));
  assert.strictEqual(res.status, 204);
  assert.strictEqual(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.strictEqual(res.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS');
  assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.strictEqual(res.headers.get('Cross-Origin-Resource-Policy'), 'cross-origin');
});

test('Worker API: Strict URL, hostname, protocol, port, and credential validation', async () => {
  const validUrls = [
    'https://dafont.com/',
    'https://www.dafont.com/midstar.font',
    'https://dl.dafont.com/dl/?f=akira_expanded',
    'http://dl.dafont.com/dl/?f=test',
    'http://dl.dafont.com:80/dl/?f=test',
    'https://dl.dafont.com:443/dl/?f=test',
    'https://www.dafont.com/akira.font#section'
  ];
  for (const u of validUrls) {
    const check = validateTargetUrl(u);
    assert.strictEqual(check.ok, true, `Expected valid target URL: ${u}`);
    assert.strictEqual(check.url.hash, '', 'Fragment hash stripped from validated URL');
  }

  const invalidUrls = [
    null,
    undefined,
    '',
    '   ',
    'not-a-url',
    `https://www.dafont.com/${'a'.repeat(2050)}`,
    'https://dl.dafont.com/\n',
    'https://dl.dafont.com/a\nb',
    'https://dl.dafont.com/\r',
    'https://user:pass@www.dafont.com/font.font',
    'https://evil.com@dl.dafont.com/dl/?f=test',
    'ftp://dl.dafont.com/dl/?f=test',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://dl.dafont.com:80/dl/?f=test',
    'http://dl.dafont.com:443/dl/?f=test',
    'https://dl.dafont.com:8443/dl/?f=test',
    'http://dl.dafont.com:8080/dl/?f=test',
    'https://.dafont.com/dl/?f=test',
    'https://dafont.com./dl/?f=test',
    'https://sub..dafont.com/dl/?f=test',
    'https://-bad.dafont.com/dl/?f=test',
    'https://bad-.dafont.com/dl/?f=test',
    'https://evil-dafont.com/font.zip',
    'https://dafont.com.evil.com/font.zip',
    'https://127.0.0.1/font.zip',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/font.zip'
  ];

  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(new Uint8Array(256), { status: 200 });
  };

  try {
    for (const bad of invalidUrls) {
      const check = validateTargetUrl(bad);
      assert.strictEqual(check.ok, false, `Expected invalid target URL: ${String(bad)}`);

      const targetParam = bad === null || bad === undefined ? '' : `?url=${encodeURIComponent(bad)}`;
      const res = await worker.fetch(new Request(`https://worker.dev/${targetParam}`));
      assert.strictEqual(res.status, 400, `Worker returns 400 for invalid URL: ${String(bad)}`);
      assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
    }
    assert.strictEqual(fetchCalled, false, 'Upstream fetch never called for rejected URLs');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker API: SSRF redirect validation uses redirect:manual and blocks disallowed targets', async () => {
  const origFetch = globalThis.fetch;

  // 1. Disallowed external & metadata redirect targets blocked before second fetch
  const evilRedirects = [
    'http://169.254.169.254/latest/meta-data/',
    'https://evil.com/payload.zip',
    '//evil.com/payload.zip',
    'http://127.0.0.1:8080/admin',
    'https://user:pass@dl.dafont.com/file.zip',
    'https://dl.dafont.com:8443/file.zip',
    'file:///etc/passwd'
  ];

  try {
    for (const loc of evilRedirects) {
      const fetchedUrls = [];
      let seenInit = null;
      globalThis.fetch = async (target, init) => {
        fetchedUrls.push(target);
        seenInit = init;
        return new Response(null, {
          status: 302,
          headers: { Location: loc }
        });
      };

      const res = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=akira'));
      assert.strictEqual(seenInit?.redirect, 'manual', 'Must force redirect: manual');
      assert.ok(seenInit?.signal instanceof AbortSignal, 'Must supply AbortSignal');
      assert.deepStrictEqual(seenInit?.cf?.cacheTtlByStatus, {
        '200-299': 86400,
        '300-399': 0,
        '400-599': 0
      }, 'Must cache only 2xx responses and skip caching redirects/errors');
      assert.strictEqual(res.status, 502, `Blocked SSRF redirect to ${loc}`);
      assert.strictEqual(fetchedUrls.length, 1, `Never followed blocked redirect ${loc}`);
      assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
    }

    // 2. Redirect missing Location header -> 502
    globalThis.fetch = async () => new Response(null, { status: 302 });
    const missingLocRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=akira'));
    assert.strictEqual(missingLocRes.status, 502);

    // 3. Opaque redirect -> 502
    globalThis.fetch = async () => ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() });
    const opaqueRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=akira'));
    assert.strictEqual(opaqueRes.status, 502);

    // 4. Redirect loop exceeding MAX_REDIRECTS -> 502
    let loopHops = 0;
    globalThis.fetch = async () => {
      loopHops++;
      return new Response(null, {
        status: 302,
        headers: { Location: `https://dl.dafont.com/dl/?f=loop${loopHops}` }
      });
    };
    const loopRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=loop0'));
    assert.strictEqual(loopRes.status, 502);
    assert.strictEqual(loopHops, MAX_REDIRECTS + 1);

    // 5. Safe relative & subdomain dafont.com redirects succeed with security headers
    const payload = new Uint8Array(MIN_RESPONSE_BYTES + 20);
    payload.fill(0x50);
    const hopLog = [];
    globalThis.fetch = async (target) => {
      hopLog.push(target);
      if (hopLog.length === 1) {
        return new Response(null, { status: 301, headers: { Location: '/dl/?f=akira_real' } });
      }
      if (hopLog.length === 2) {
        return new Response(null, { status: 302, headers: { Location: 'https://dl2.dafont.com/files/akira.zip' } });
      }
      return new Response(payload, { status: 200 });
    };

    const okRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=akira'));
    assert.strictEqual(okRes.status, 200);
    assert.deepStrictEqual(hopLog, [
      'https://dl.dafont.com/dl/?f=akira',
      'https://dl.dafont.com/dl/?f=akira_real',
      'https://dl2.dafont.com/files/akira.zip'
    ]);
    assert.strictEqual(okRes.headers.get('Content-Type'), 'application/octet-stream');
    assert.strictEqual(okRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.strictEqual(okRes.headers.get('X-Frame-Options'), 'DENY');
    assert.strictEqual(okRes.headers.get('Referrer-Policy'), 'no-referrer');
    assert.strictEqual(okRes.headers.get('Content-Security-Policy'), "default-src 'none'");
    assert.strictEqual(okRes.headers.get('Cache-Control'), 'public, max-age=86400, s-maxage=86400');
    const outBuf = new Uint8Array(await okRes.arrayBuffer());
    assert.strictEqual(outBuf.byteLength, payload.byteLength);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker API: Enforces Content-Length and streaming body response size caps (413)', async () => {
  const origFetch = globalThis.fetch;
  assert.strictEqual(MAX_RESPONSE_BYTES, 10 * 1024 * 1024, 'MAX_RESPONSE_BYTES capped at 10 MiB');

  try {
    // 1. Oversized Content-Length header rejected immediately without reading body
    let streamCancelled = false;
    const hugeHeaderBody = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024));
      },
      cancel() {
        streamCancelled = true;
      }
    });
    globalThis.fetch = async () => new Response(hugeHeaderBody, {
      status: 200,
      headers: { 'Content-Length': String(MAX_RESPONSE_BYTES + 1) }
    });

    const headerCapRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=huge'));
    assert.strictEqual(headerCapRes.status, 413);
    assert.strictEqual(streamCancelled, true);
    assert.strictEqual(headerCapRes.headers.get('X-Content-Type-Options'), 'nosniff');

    // 2. Chunked stream without Content-Length exceeding MAX_RESPONSE_BYTES is cancelled mid-stream
    let chunkedCancelled = false;
    let chunkCount = 0;
    const chunkSize = 5 * 1024 * 1024; // 5 MiB chunks -> 3rd chunk pushes past 10 MiB
    const chunkedStream = new ReadableStream({
      pull(controller) {
        chunkCount++;
        if (chunkCount > 10) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(chunkSize));
      },
      cancel() {
        chunkedCancelled = true;
      }
    });
    globalThis.fetch = async () => new Response(chunkedStream, { status: 200 });

    const streamCapRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=stream'));
    assert.strictEqual(streamCapRes.status, 413);
    assert.strictEqual(chunkedCancelled, true);
    assert.ok(chunkCount <= 4, `Stopped reading early at chunk ${chunkCount}`);

    // 3. Valid Content-Length streaming body uses single pre-allocated buffer and preserves exact bytes
    const partA = new Uint8Array(128).fill(0x11);
    const partB = new Uint8Array(128).fill(0x22);
    const totalExpected = partA.byteLength + partB.byteLength;
    let partIdx = 0;
    const exactStream = new ReadableStream({
      pull(controller) {
        if (partIdx === 0) controller.enqueue(partA);
        else if (partIdx === 1) controller.enqueue(partB);
        else controller.close();
        partIdx++;
      }
    });
    globalThis.fetch = async () => new Response(exactStream, {
      status: 200,
      headers: { 'Content-Length': String(totalExpected) }
    });

    const exactRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=exact'));
    assert.strictEqual(exactRes.status, 200);
    const exactBytes = new Uint8Array(await exactRes.arrayBuffer());
    assert.strictEqual(exactBytes.byteLength, totalExpected);
    assert.strictEqual(exactBytes[0], 0x11);
    assert.strictEqual(exactBytes[127], 0x11);
    assert.strictEqual(exactBytes[128], 0x22);
    assert.strictEqual(exactBytes[255], 0x22);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker API: Enforces upstream timeout (504) and handles upstream HTTP/network errors', async (t) => {
  const origFetch = globalThis.fetch;

  try {
    // 1. Timeout via AbortController timer
    t.mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

    const pendingRes = worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=slow'));
    t.mock.timers.tick(FETCH_TIMEOUT_MS);
    const timeoutRes = await pendingRes;
    assert.strictEqual(timeoutRes.status, 504);
    assert.strictEqual(timeoutRes.headers.get('Cache-Control'), 'no-store');
    t.mock.timers.reset();

    // 2. Upstream 404 propagates safely with security headers
    globalThis.fetch = async () => new Response('Not Found', { status: 404, statusText: 'Not Found' });
    const notFoundRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=missing'));
    assert.strictEqual(notFoundRes.status, 404);
    assert.strictEqual(notFoundRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.strictEqual(notFoundRes.headers.get('Cache-Control'), 'no-store');

    // 3. Network exception returns 502
    globalThis.fetch = async () => {
      throw new Error('DNS resolution failure');
    };
    const errRes = await worker.fetch(new Request('https://worker.dev/?url=https://dl.dafont.com/dl/?f=err'));
    assert.strictEqual(errRes.status, 502);
    assert.ok((await errRes.text()).includes('DNS resolution failure'));
  } finally {
    t.mock.timers.reset();
    globalThis.fetch = origFetch;
  }
});

// ============================================================================
// SECTION 2: GEOMETRY COVERAGE GAPS & WEAK-ASSERTION HARDENING
// ============================================================================

test('shapesToPolyCoords & polyCoordsToShapes: Round-trip contours, holes, and invalid inputs', () => {
  assert.deepStrictEqual(shapesToPolyCoords(null), []);
  assert.deepStrictEqual(shapesToPolyCoords([]), []);
  assert.deepStrictEqual(polyCoordsToShapes(null), []);
  assert.deepStrictEqual(polyCoordsToShapes([]), []);

  const degenerate = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1, 0)]);
  assert.deepStrictEqual(shapesToPolyCoords([null, degenerate]), []);

  const shape = makeRectShape(0, 20, 0, 15);
  const hole = new THREE.Path([
    new THREE.Vector2(4, 4),
    new THREE.Vector2(4, 11),
    new THREE.Vector2(16, 11),
    new THREE.Vector2(16, 4)
  ]);
  shape.holes.push(hole);

  const coords = shapesToPolyCoords([shape]);
  assert.strictEqual(coords.length, 1);
  assert.strictEqual(coords[0].length, 2, 'Contains outer ring + 1 hole ring');
  // Each ring must be explicitly closed (first === last)
  for (const ring of coords[0]) {
    assert.deepStrictEqual(ring[0], ring[ring.length - 1], 'Ring first and last coords match');
  }

  const rebuilt = polyCoordsToShapes(coords);
  assert.strictEqual(rebuilt.length, 1);
  assert.strictEqual(rebuilt[0].holes.length, 1);
  const geom = new THREE.ExtrudeGeometry(rebuilt[0], { depth: 2.0, bevelEnabled: false });
  assert.ok(geom.attributes.position.count > 0);
  assert.ok(!Array.from(geom.attributes.position.array).some(Number.isNaN));
});

test('createTextFrameShape & getEffectiveTextBounds: Extrudes watertight circle/rect frames', () => {
  assert.deepStrictEqual(getEffectiveTextBounds(30, 12, 'none'), { effectiveWidth: 30, effectiveHeight: 12 });
  assert.strictEqual(createTextFrameShape(30, 12, 'none'), null);

  for (const frameType of ['circle', 'rectangle']) {
    const bounds = getEffectiveTextBounds(40, 14, frameType, 2.5, 3.0);
    const frame = createTextFrameShape(40, 14, frameType, 2.5, 3.0);
    assert.ok(frame, `${frameType} frame shape created`);
    assert.strictEqual(frame.holes.length, 1, `${frameType} frame has 1 inner cutout`);

    // Verify outer CCW and inner CW orientation
    assert.ok(getCurvesArea(frame.curves) > 0, `${frameType} outer contour is CCW`);
    assert.ok(getCurvesArea(frame.holes[0].curves) < 0, `${frameType} inner hole is CW`);

    const geom = new THREE.ExtrudeGeometry(frame, { depth: 3.0, curveSegments: 24, bevelEnabled: false });
    geom.computeBoundingBox();
    const size = geom.boundingBox.getSize(new THREE.Vector3());
    assert.ok(Math.abs(size.x - bounds.effectiveWidth) < 0.25, `${frameType} extruded width matches effectiveWidth`);
    assert.ok(Math.abs(size.y - bounds.effectiveHeight) < 0.25, `${frameType} extruded height matches effectiveHeight`);
    assert.ok(!Array.from(geom.attributes.position.array).some(Number.isNaN));
  }
});

test('buildRulerGroup: Size tiers (mm/in), flat Z=0 boxes, degenerate boxes, and canvas sprites', () => {
  // 1. Zero-area box returns empty group
  const flatZero = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 5));
  assert.strictEqual(buildRulerGroup(flatZero).children.length, 0);

  // 2. 2D flat box (size.z <= 0.1) omits Z-axis ruler & labels
  const flatZBox = new THREE.Box3(new THREE.Vector3(-15, -10, 0), new THREE.Vector3(15, 10, 0.05));
  const flatGroup = buildRulerGroup(flatZBox, 'mm');
  assert.strictEqual(flatGroup.children.length, 2);

  // 3. All mm and inch size brackets produce valid non-NaN LineSegments
  const boxes = [
    new THREE.Box3(new THREE.Vector3(-15, -10, 0), new THREE.Vector3(15, 10, 4)),    // <= 40mm
    new THREE.Box3(new THREE.Vector3(-35, -20, 0), new THREE.Vector3(35, 20, 6)),    // 40-100mm
    new THREE.Box3(new THREE.Vector3(-80, -25, 0), new THREE.Vector3(80, 25, 8)),    // 100-250mm
    new THREE.Box3(new THREE.Vector3(-150, -40, 0), new THREE.Vector3(150, 40, 10))  // > 250mm (> 8")
  ];
  for (const box of boxes) {
    for (const unit of ['mm', 'in']) {
      const grp = buildRulerGroup(box, unit);
      assert.ok(grp.children.length >= 2);
      for (const child of grp.children) {
        const arr = child.geometry.attributes.position.array;
        assert.ok(!Array.from(arr).some(Number.isNaN));
      }
    }
  }

  // 4. Browser canvas sprite path (mock document.createElement)
  const origDocument = globalThis.document;
  const drawnTexts = [];
  let boxCalls = 0;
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
            beginPath() { boxCalls++; },
            roundRect() { boxCalls++; },
            rect() { boxCalls++; },
            fill() { boxCalls++; },
            stroke() { boxCalls++; },
            fillText(txt) { drawnTexts.push(txt); }
          };
        }
      };
    }
  };
  try {
    const spriteGroup = buildRulerGroup(boxes[1], 'mm');
    const sprites = spriteGroup.children.filter(c => c.isSprite);
    const summarySprites = sprites.filter(c => !c.userData?.isTickLabel);
    const tickSprites = sprites.filter(c => c.userData?.isTickLabel);
    assert.strictEqual(summarySprites.length, 3, 'Creates end measurement sprites for X, Y, and Z when document exists');
    assert.ok(tickSprites.length > 0, 'Creates numeric ruler tick sprites when document exists');
    assert.strictEqual(boxCalls, 0, 'Ruler measurements render without background boxes');
    assert.ok(drawnTexts.includes('70.0 mm'));
    assert.ok(drawnTexts.includes('40.0 mm'));
    assert.ok(drawnTexts.includes('6.0 mm'));
    assert.ok(drawnTexts.includes('0') && drawnTexts.includes('10') && drawnTexts.includes('20'));
  } finally {
    if (origDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = origDocument;
    }
  }
});

test('normalizeThreadStandard & generateScrewThreadPlug: All DEFAULT_THREAD_STANDARDS and fallbacks', () => {
  assert.strictEqual(normalizeThreadStandard(null), '1/4-20');
  assert.strictEqual(normalizeThreadStandard(''), '1/4-20');
  assert.strictEqual(normalizeThreadStandard('1/4'), '1/4-20');
  assert.strictEqual(normalizeThreadStandard('1/4"-20'), '1/4-20');
  assert.strictEqual(normalizeThreadStandard('#10-24'), '10-24');
  assert.strictEqual(normalizeThreadStandard('  M6  '), 'm6');
  assert.strictEqual(normalizeThreadStandard('unknown-std'), 'unknown-std');

  const mat = new THREE.MeshStandardMaterial();
  for (const key of Object.keys(DEFAULT_THREAD_STANDARDS)) {
    const plug = generateScrewThreadPlug(key, 0.1, 4.0, 0.85, DEFAULT_THREAD_STANDARDS, mat);
    assert.ok(plug.isMesh, `Generated mesh for built-in standard ${key}`);
    assert.ok(plug.geometry.attributes.position.count > 0);
    assert.ok(!Array.from(plug.geometry.attributes.position.array).some(Number.isNaN));
  }

  // Unknown standard falls back cleanly to 1/4-20 without throwing
  const fallbackPlug = generateScrewThreadPlug('nonexistent', 0, 3.0, 0.8, DEFAULT_THREAD_STANDARDS, mat);
  assert.ok(fallbackPlug.isMesh);
  assert.ok(fallbackPlug.geometry.attributes.position.count > 0);
});

test('filterMicroNotches, pointInPolygon, reverseCurve, translateShape2D, mirrorShape2DX, offsetPathCurves', () => {
  // 1. Wrap-around micro-notch spanning ring end->start boundary (idx > i || idx < j)
  const wrapPts = [
    new THREE.Vector2(0.4, 0.02), // Deep hairpin tip at vertex 0 (perim ~0.8mm >> dist 0.02mm)
    new THREE.Vector2(0, 0),      // Back onto baseline at vertex 1
    new THREE.Vector2(10, 0),
    new THREE.Vector2(10, 10),
    new THREE.Vector2(0, 10),
    new THREE.Vector2(0, 0.02)    // Near vertex 1 (dist 0.02 < 0.12)
  ];
  const wrapFiltered = filterMicroNotches(wrapPts, 0.12, 1.0);
  assert.strictEqual(wrapFiltered.length, 5, 'Wrap-around micro-notch vertex removed cleanly');
  assert.ok(!wrapFiltered.some(p => Math.abs(p.x - 0.4) < 1e-4), 'Hairpin tip vertex eliminated');

  // 2. Concave L-shape pointInPolygon
  const lPoly = [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 },
    { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }
  ];
  assert.strictEqual(pointInPolygon({ x: 2, y: 8 }, lPoly), true);
  assert.strictEqual(pointInPolygon({ x: 8, y: 8 }, lPoly), false, 'Point in concave cutout is outside');

  // 3. Unknown curve fallback in reverseCurve
  const dummyCurve = { custom: true };
  assert.strictEqual(reverseCurve(dummyCurve), dummyCurve);

  // 4. translateShape2D & mirrorShape2DX preserve holes and winding
  const holed = makeRectShape(0, 12, 0, 12);
  const inner = new THREE.Path([
    new THREE.Vector2(3, 3),
    new THREE.Vector2(3, 9),
    new THREE.Vector2(9, 9),
    new THREE.Vector2(9, 3)
  ]);
  holed.holes.push(inner);

  const translated = translateShape2D(holed, 10, -5);
  assert.strictEqual(translated.holes.length, 1);
  const tHolePts = translated.holes[0].getPoints(2);
  assert.strictEqual(Math.min(...tHolePts.map(p => p.x)), 13);
  assert.strictEqual(Math.min(...tHolePts.map(p => p.y)), -2);

  const mirrored = mirrorShape2DX(holed);
  assert.ok(getCurvesArea(mirrored.curves) > 0, 'Mirrored outer shape retains CCW orientation');
  assert.ok(getCurvesArea(mirrored.holes[0].curves) < 0, 'Mirrored inner hole retains CW orientation');

  // 5. offsetPathCurves on multi-segment curved circle (> 4 vertices triggers topological union cleanup)
  const circle = new THREE.Shape();
  circle.absarc(0, 0, 10, 0, Math.PI * 2, false);
  const origArea = getCurvesArea(circle.curves);
  const expanded = offsetPathCurves(circle.curves, 1.5);
  const shrunk = offsetPathCurves(circle.curves, -1.5);
  assert.ok(getCurvesArea(expanded) > origArea * 1.25, 'Positive offset expands curved contour area');
  assert.ok(getCurvesArea(shrunk) < origArea * 0.80 && getCurvesArea(shrunk) > 0, 'Negative offset shrinks curved contour safely');
});

// ============================================================================
// SECTION 3: PHASE 2 GEOMETRY BUG-FIX & EDGE-CASE REGRESSIONS
// ============================================================================

test('applyTextZTaper: Engraved single-shape baseplate top cap is never overwritten and stale UVs are deleted', () => {
  // Single carved letter inside a larger rectangular baseplate -> groups.length === 2 === 2 * [letter].length
  const letterI = makeRectShape(-4, 4, -8, 8);
  const baseShape = createBaseplateShape(30, 18, 3, 'fillet');
  const carvedShapes = buildCarvedBaseplateShapes(baseShape, [letterI], 12);
  assert.strictEqual(carvedShapes.length, 1);

  for (const opts of [{ retriangulateTopCap: false }, {}]) {
    const topGeom = new THREE.ExtrudeGeometry(carvedShapes, { depth: 1.4, curveSegments: 12, bevelEnabled: false });
    applyTextZTaper(topGeom, [letterI], 1.4, -10, 12, 0, opts);

    topGeom.computeBoundingBox();
    const min = topGeom.boundingBox.min;
    const max = topGeom.boundingBox.max;
    assert.ok(Math.abs(min.x - (-30)) < 0.1, `Baseplate left edge preserved (${min.x})`);
    assert.ok(Math.abs(max.x - 30) < 0.1, `Baseplate right edge preserved (${max.x})`);
    assert.ok(Math.abs(min.y - (-18)) < 0.1, `Baseplate bottom edge preserved (${min.y})`);
    assert.ok(Math.abs(max.y - 18) < 0.1, `Baseplate top edge preserved (${max.y})`);
  }

  // Embossed retriangulation deletes stale UV attribute when position buffer is rebuilt
  const letterGeo = new THREE.ExtrudeGeometry(letterI, { depth: 5.0, steps: 6, bevelEnabled: false });
  assert.ok(letterGeo.attributes.uv, 'ExtrudeGeometry creates initial UV attribute');
  applyTextZTaper(letterGeo, [letterI], 5.0, 12, 12, 1.0);
  assert.strictEqual(letterGeo.attributes.uv, undefined, 'Stale UV attribute deleted after top-cap retriangulation');
  assert.strictEqual(letterGeo.attributes.normal.count, letterGeo.attributes.position.count);

  // Non-finite or zero depth returns geometry untouched
  const before = letterGeo.attributes.position.array.slice();
  applyTextZTaper(letterGeo, [letterI], NaN, 10, 12, 0);
  applyTextZTaper(letterGeo, [letterI], 0, 10, 12, 0);
  assert.deepStrictEqual(Array.from(letterGeo.attributes.position.array), Array.from(before));
});

test('offsetPathCurves & cleanCollinearShape: Collapse returns [] and winding normalizes cleanly', () => {
  // Small 4x4 square shrunk inward by 3mm (-3mm offset) collapses past zero -> returns []
  const tinySquare = makeRectShape(0, 4, 0, 4);
  const collapsed = offsetPathCurves(tinySquare.curves, -3.0);
  assert.deepStrictEqual(collapsed, [], 'Over-shrunk 4x4 square returns [] instead of inverting winding');

  // Small triangle shrunk past zero -> returns []
  const tri = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(3, 0),
    new THREE.Vector2(1.5, 2.5)
  ]);
  assert.deepStrictEqual(offsetPathCurves(tri.curves, -2.0), [], 'Over-shrunk triangle returns []');

  // Inverted CW outer contour + CCW hole + zero-area hole normalized by cleanCollinearShape
  const cwOuter = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0, 20),
    new THREE.Vector2(20, 20),
    new THREE.Vector2(20, 0)
  ]);
  const ccwHole = new THREE.Path([
    new THREE.Vector2(4, 4),
    new THREE.Vector2(16, 4),
    new THREE.Vector2(16, 16),
    new THREE.Vector2(4, 16)
  ]);
  const zeroHole = new THREE.Path([
    new THREE.Vector2(1, 1),
    new THREE.Vector2(2, 1),
    new THREE.Vector2(3, 1)
  ]);
  cwOuter.holes.push(ccwHole, zeroHole);

  const normalized = cleanCollinearShape(cwOuter);
  assert.ok(getCurvesArea(normalized.curves) > 0, 'CW outer normalized to CCW');
  assert.strictEqual(normalized.holes.length, 1, 'Zero-area hole dropped');
  assert.ok(getCurvesArea(normalized.holes[0].curves) < 0, 'CCW hole normalized to CW');
});

test('EllipseCurve ops, pruneDegenerateTriangles, frame, thread, and unit edge guards', () => {
  // 1. EllipseCurve reverseCurve, mirrorCurve2DX, translateCurve2D
  const ellipse = new THREE.EllipseCurve(10, 5, 4, 2, 0, Math.PI / 2, false, 0);
  const revEllipse = reverseCurve(ellipse);
  assert.ok(revEllipse.isEllipseCurve);
  assert.ok(revEllipse.getPoint(0).distanceTo(ellipse.getPoint(1)) < 1e-4);
  assert.ok(revEllipse.getPoint(1).distanceTo(ellipse.getPoint(0)) < 1e-4);

  const mirEllipse = mirrorCurve2DX(ellipse);
  assert.ok(mirEllipse.isEllipseCurve);
  assert.strictEqual(mirEllipse.aX, -10);
  assert.ok(Math.abs(mirEllipse.getPoint(0).x - (-ellipse.getPoint(1).x)) < 1e-4);

  const trEllipse = translateCurve2D(ellipse, 5, -2);
  assert.ok(trEllipse.isEllipseCurve);
  assert.strictEqual(trEllipse.aX, 15);
  assert.strictEqual(trEllipse.aY, 3);

  // 2. pruneDegenerateTriangles drops NaN/Infinity triangles and non-multiple-of-3 tail vertices
  const nanGeom = new THREE.BufferGeometry();
  nanGeom.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0,   5, 0, 0,   0, 5, 0,       // valid
    NaN, 0, 0, 1, 1, 0,   2, 0, 0,       // NaN vertex
    0, 0, 0,   Infinity, 0, 0, 0, 1, 0,  // Infinity vertex
    9, 9                                 // incomplete trailing vertices
  ], 3));
  pruneDegenerateTriangles(nanGeom);
  assert.strictEqual(nanGeom.attributes.position.count, 3);
  assert.ok(!Array.from(nanGeom.attributes.position.array).some(v => !Number.isFinite(v)));

  // 3. createTextFrameShape with non-positive / NaN thickness -> null
  assert.strictEqual(createTextFrameShape(30, 12, 'circle', 0, 2), null);
  assert.strictEqual(createTextFrameShape(30, 12, 'rectangle', -1, 2), null);
  assert.strictEqual(createTextFrameShape(30, 12, 'circle', NaN, 2), null);

  // 4. generateScrewThreadPlug with extreme negative mountHoleOffset & zero thickness
  const mat = new THREE.MeshStandardMaterial();
  const clampedPlug = generateScrewThreadPlug('m3', -10, 0, 0, DEFAULT_THREAD_STANDARDS, mat);
  assert.ok(clampedPlug.isMesh);
  assert.ok(clampedPlug.geometry.attributes.position.count > 0);
  assert.ok(!Array.from(clampedPlug.geometry.attributes.position.array).some(Number.isNaN));

  // 5. formatUnitValue & parseUnitInputValue edge cases
  assert.strictEqual(formatUnitValue(NaN, 'mm'), '0.0 mm');
  assert.strictEqual(formatUnitValue(-0, 'mm'), '0.0 mm');
  assert.strictEqual(parseUnitInputValue('10', 'mm', 50, 10), 50);
});

// ============================================================================
// SECTION 4: FRONTEND PURE HELPERS & REGRESSION TESTS (js/app.js)
// ============================================================================

test('parseDafontUrl: Supports standard, locale, scheme-less, and dl URLs; rejects invalid hosts/slugs', () => {
  const std = parseDafontUrl('https://www.dafont.com/midstar.font');
  assert.strictEqual(std.slug, 'midstar');
  assert.strictEqual(std.displayName, 'Midstar');
  assert.ok(std.targetUrls.includes('https://dl.dafont.com/dl/?f=midstar'));

  const localized = parseDafontUrl('https://www.dafont.com/fr/agile-sloth.font');
  assert.strictEqual(localized.slug, 'agile-sloth');
  assert.strictEqual(localized.displayName, 'Agile Sloth');
  assert.ok(localized.targetUrls.includes('https://dl.dafont.com/dl/?f=agile_sloth'));
  assert.ok(localized.targetUrls.includes('https://dl.dafont.com/dl/?f=agile-sloth'));

  const noScheme = parseDafontUrl('dl.dafont.com/dl/?f=akira_expanded');
  assert.strictEqual(noScheme.slug, 'akira_expanded');
  assert.ok(noScheme.targetUrls.includes('https://dl.dafont.com/dl/?f=akira_expanded'));

  assert.strictEqual(parseDafontUrl('https://evil.com/midstar.font'), null);
  assert.strictEqual(parseDafontUrl('https://dafont.com.evil.com/midstar.font'), null);
  assert.strictEqual(parseDafontUrl('https://user:pass@www.dafont.com/midstar.font'), null);
  assert.strictEqual(parseDafontUrl('https://www.dafont.com:8080/midstar.font'), null);
  assert.strictEqual(parseDafontUrl('https://www.dafont.com/new.php'), null);
  assert.strictEqual(parseDafontUrl('https://www.dafont.com/search.php?q=test'), null);
  assert.strictEqual(parseDafontUrl(''), null);
  assert.strictEqual(parseDafontUrl(null), null);
});

test('detectPackageMagic & selectFontFilesFromZip: Validates font/ZIP headers and prioritizes Regular TTF/OTF', async () => {
  const makeBufWithMagic = (u32) => {
    const ab = new ArrayBuffer(128);
    new DataView(ab).setUint32(0, u32, false);
    return ab;
  };
  assert.strictEqual(detectPackageMagic(makeBufWithMagic(0x4F54544F)), 'font'); // OTTO
  assert.strictEqual(detectPackageMagic(makeBufWithMagic(0x00010000)), 'font'); // TTF
  assert.strictEqual(detectPackageMagic(makeBufWithMagic(0x74727565)), 'font'); // true
  assert.strictEqual(detectPackageMagic(makeBufWithMagic(0x774F4646)), 'font'); // wOFF
  assert.strictEqual(detectPackageMagic(makeBufWithMagic(0x504B0304)), 'zip');  // PK\x03\x04
  assert.strictEqual(detectPackageMagic(makeBufWithMagic(0x3C21444F)), null);   // <!DO (HTML)
  assert.strictEqual(detectPackageMagic(new ArrayBuffer(64)), null);            // Too short

  const zip = new JSZip();
  zip.file('__MACOSX/._Demo-Regular.otf', new Uint8Array(10));
  zip.file('Demo-Italic.woff', new Uint8Array(10));
  zip.file('Demo-Bold.ttf', new Uint8Array(10));
  zip.file('Demo-Regular.otf', new Uint8Array(10));

  const selected = selectFontFilesFromZip(zip);
  assert.strictEqual(selected.length, 3, 'Excludes __MACOSX/._ resource fork entries');
  assert.strictEqual(selected[0].name, 'Demo-Regular.otf', 'Prioritizes Regular OTF/TTF first');
  assert.strictEqual(selected[selected.length - 1].name, 'Demo-Italic.woff', 'Deprioritizes Italic/WOFF');
});

test('formatBadgeText, sanitizeFilenamePart, and buildSignSTLFilename', () => {
  assert.strictEqual(formatBadgeText(3.2, '', false, 'mm'), '3');
  assert.strictEqual(formatBadgeText(4, '', true, 'mm'), '+4');
  assert.strictEqual(formatBadgeText(12.5, '°', true, 'mm'), '+12.5°');
  assert.strictEqual(formatBadgeText(25.4, 'mm', false, 'in'), '1.00 in');

  assert.strictEqual(sanitizeFilenamePart('Hello World! @2026', 'text', 40), 'Hello_World_2026');
  assert.strictEqual(sanitizeFilenamePart('!!!', 'fallback', 40), 'fallback');
  assert.strictEqual(sanitizeFilenamePart('a'.repeat(60), 'text', 40).length, 40);

  assert.strictEqual(
    buildSignSTLFilename('Agile Sloth', 'Hi', 'embossed', true),
    'Agile_Sloth_3D_Hi_EMBOSSED_MIRRORED.stl'
  );
  assert.strictEqual(
    buildSignSTLFilename('Font', 'Hi', 'engraved', false),
    'Font_3D_Hi_ENGRAVED.stl'
  );
});

test('parseParamsFromURL & buildShareableURL: Clamping, enum/color/URL validation, and file:// safety', () => {
  assert.strictEqual(parseParamsFromURL('').hasParams, false);

  const parsed = parseParamsFromURL(
    '?style=engraved&baseplate=false&extrudeDepth=9999&textBevel=-999&baseProfile=invalid&textColor=ff00aa&dafont=https://evil.com/x.font'
  );
  assert.strictEqual(parsed.hasParams, true);
  assert.strictEqual(parsed.params.baseplateEnabled, true, 'Engraved mode forces baseplateEnabled=true');
  assert.strictEqual(parsed.params.extrudeDepth, 200, 'Clamped to max 200');
  assert.strictEqual(parsed.params.textBevelAngle, -35, 'Clamped to min -35');
  assert.strictEqual(parsed.params.baseplateProfile, APP_DEFAULT_PARAMS.baseplateProfile, 'Invalid enum ignored');
  assert.strictEqual(parsed.params.textColor, '#ff00aa', 'Hex color normalized with #');
  assert.strictEqual(parsed.params.dafontUrl, APP_DEFAULT_PARAMS.dafontUrl, 'Non-dafont URL rejected');

  // Embossed with baseplate=false disables dependent screw hole mounting
  const noBase = parseParamsFromURL('?style=embossed&baseplate=false&mountHole=true');
  assert.strictEqual(noBase.params.mountHoleEnabled, false);

  // buildShareableURL works on file:// baseHref and round-trips through parseParamsFromURL
  const custom = {
    ...APP_DEFAULT_PARAMS,
    text: 'Sign',
    fillMode: 'engraved',
    dafontUrl: 'https://www.dafont.com/midstar.font'
  };
  const shared = buildShareableURL('file:///Users/test/index.html#old', custom, 'dafont');
  assert.ok(shared.startsWith('file:///Users/test/index.html?'));
  assert.ok(!shared.includes('#old'));
  const roundTrip = parseParamsFromURL(new URL(shared).search);
  assert.strictEqual(roundTrip.params.text, 'Sign');
  assert.strictEqual(roundTrip.params.fillMode, 'engraved');
  assert.strictEqual(roundTrip.params.dafontUrl, 'https://www.dafont.com/midstar.font');
});

test('disposeObject3D: Disposes unique geometries, materials (single & array), and textures once while preserving shared Sprite geometry', () => {
  let geomDisposes = 0;
  let spriteGeomDisposes = 0;
  let matDisposes = 0;
  let texDisposes = 0;

  const sharedTex = { dispose: () => { texDisposes++; } };
  const spriteTex = { dispose: () => { texDisposes++; } };
  const sharedGeom = new THREE.BoxGeometry(2, 2, 2);
  sharedGeom.dispose = () => { geomDisposes++; };
  const mat1 = new THREE.MeshStandardMaterial({ map: sharedTex, roughnessMap: sharedTex });
  mat1.dispose = () => { matDisposes++; };
  const mat2 = new THREE.MeshStandardMaterial({ normalMap: sharedTex });
  mat2.dispose = () => { matDisposes++; };
  const spriteMat = new THREE.SpriteMaterial({ map: spriteTex });
  spriteMat.dispose = () => { matDisposes++; };

  const sprite = new THREE.Sprite(spriteMat);
  const origSpriteGeomDispose = sprite.geometry.dispose;
  sprite.geometry.dispose = () => { spriteGeomDisposes++; };

  const root = new THREE.Group();
  const childGroup = new THREE.Group();
  childGroup.add(new THREE.Mesh(sharedGeom, mat1));
  childGroup.add(new THREE.Mesh(sharedGeom, [mat1, mat2]));
  childGroup.add(sprite);
  root.add(childGroup);

  try {
    disposeObject3D(null);
    disposeObject3D(root);
  } finally {
    sprite.geometry.dispose = origSpriteGeomDispose;
  }

  assert.strictEqual(geomDisposes, 1, 'Shared mesh geometry disposed exactly once');
  assert.strictEqual(spriteGeomDisposes, 0, 'Shared static Sprite geometry must not be disposed');
  assert.strictEqual(matDisposes, 3, 'Each unique material (including SpriteMaterial) disposed exactly once');
  assert.strictEqual(texDisposes, 2, 'Each unique texture (including Sprite texture) disposed exactly once');
});

test('buildCarvedBaseplateShapes: Carves shapes, preserves nested islands, and handles edge cases', () => {
  assert.deepStrictEqual(buildCarvedBaseplateShapes(null, []), []);
  const base = createBaseplateShape(40, 20, 4, 'fillet');
  assert.deepStrictEqual(buildCarvedBaseplateShapes(base, []), [base]);

  // Boxed letter 'O' (outer + inner hole) overlapping seam + solid letter 'I'
  const letterO = makeRectShape(-25, -5, -10, 10);
  letterO.holes.push(new THREE.Path([
    new THREE.Vector2(-20, -5),
    new THREE.Vector2(-20, 5),
    new THREE.Vector2(-10, 5),
    new THREE.Vector2(-10, -5)
  ]));
  const letterI = makeRectShape(10, 15, -10, 10);

  const carved = buildCarvedBaseplateShapes(base, [letterO, letterI], 12);
  // Baseplate outer shape (with 2 carved cutouts) + 1 separated inner island from 'O'
  assert.strictEqual(carved.length, 2, 'Carved baseplate + inner island produced');
  const geom = new THREE.ExtrudeGeometry(carved, { depth: 1.5, bevelEnabled: false });
  assert.ok(geom.attributes.position.count > 0);
  assert.ok(!Array.from(geom.attributes.position.array).some(Number.isNaN));
});

// ============================================================================
// SECTION 5: SYNTHETIC OPENTYPE FONT & ZIP INTEGRATION TESTS (CI-SAFE)
// ============================================================================

test('Synthetic OpenType Fonts: Boldening (+2.0mm) prevents inverted holes, Z-taper + pruning, and boxed island carving', () => {
  const testFont = getSyntheticTestFont();

  // 1. 'B' with thin slit + wide counter at +2.0mm textThickness: thin slit drops cleanly, surviving counter stays CW (never inverted)
  const boldGroups = opentypeToLetterGroups(testFont, 'BA', 25, 0, 2.0);
  assert.strictEqual(boldGroups.length, 2);
  for (const g of boldGroups) {
    for (const s of g.shapes) {
      assert.ok(getCurvesArea(s.curves) > 0, `Glyph '${g.char}' outer contour is CCW`);
      for (const h of s.holes) {
        assert.ok(getCurvesArea(h.curves) < 0, `Glyph '${g.char}' surviving hole must be CW (never inverted)`);
      }
    }
  }

  // 2. 'Ab' at +2.0mm thickness extrudes cleanly with Z-taper + pruning
  const abShapes = opentypeToThreeShapes(testFont, 'Ab', 25, 0, 2.0);
  assert.ok(abShapes.length >= 2);
  const abGeo = new THREE.ExtrudeGeometry(abShapes, { depth: 5.0, steps: 6, bevelEnabled: false });
  applyTextZTaper(abGeo, abShapes, 5.0, 5, 12, 0.8);
  pruneDegenerateTriangles(abGeo);
  assert.ok(abGeo.attributes.position.count > 0);
  assert.ok(!Array.from(abGeo.attributes.position.array).some(Number.isNaN));

  // 3. Nested 2-level boxed glyph 'X' carves cleanly in engraved mode
  const boxShapes = opentypeToThreeShapes(testFont, 'XO', 25, 0, 0);
  assert.ok(boxShapes.length >= 2);
  const box = new THREE.Box2();
  boxShapes.forEach(s => box.union(new THREE.Box2().setFromPoints(s.getPoints(12))));
  const cCenter = box.getCenter(new THREE.Vector2());
  const cSize = box.getSize(new THREE.Vector2());
  const centeredBox = boxShapes.map(s => translateShape2D(s, -cCenter.x, -cCenter.y));
  const baseShape = createBaseplateShape(cSize.x / 2 + 4, cSize.y / 2 + 4, 4, 'fillet');
  const carved = buildCarvedBaseplateShapes(baseShape, centeredBox, 12);
  assert.ok(carved.length >= 2, 'Carved baseplate preserves nested inner islands');
  const carvedGeo = new THREE.ExtrudeGeometry(carved, { depth: 1.4, bevelEnabled: false });
  applyTextZTaper(carvedGeo, centeredBox, 1.4, -5, 12, 0, { retriangulateTopCap: false });
  assert.ok(!Array.from(carvedGeo.attributes.position.array).some(Number.isNaN));
});

test('In-Memory Font ZIP: package magic detection, zip selection, and 3D glyph extrusion', async () => {
  const zipArrayBuf = await createSyntheticFontZipArrayBuffer();
  assert.strictEqual(detectPackageMagic(zipArrayBuf), 'zip');

  const zip = await JSZip.loadAsync(zipArrayBuf);
  const fontFiles = selectFontFilesFromZip(zip);
  assert.ok(fontFiles.length >= 1);
  assert.strictEqual(fontFiles[0].name, 'SyntheticDemo-Regular.otf');

  const fontBuf = await fontFiles[0].async('arraybuffer');
  assert.strictEqual(detectPackageMagic(fontBuf), 'font');
  const parsedFont = opentype.parse(fontBuf);
  const shapes = opentypeToThreeShapes(parsedFont, 'AKIRA', 25, 0, 0);
  assert.ok(shapes.length >= 5);
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: 4.0, bevelEnabled: false });
  assert.ok(geo.attributes.position.count > 0);
  assert.ok(!Array.from(geo.attributes.position.array).some(Number.isNaN));
});
