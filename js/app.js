/**
 * 3D Text STL Studio — Core Application Logic
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import opentype from 'opentype.js';
import JSZip from 'jszip';
import polygonClipping from 'polygon-clipping';
import {
  MM_PER_INCH,
  DEFAULT_THREAD_STANDARDS,
  normalizeThreadStandard,
  resolveThreadSpec,
  formatUnitValue,
  parseUnitInputValue,
  createBaseplateShape,
  mirrorShape2DX,
  translateShape2D,
  offsetPathCurves,
  getEffectiveScrewDepthRatio,
  getScrewHoleDimensions,
  getScrewHolePositions,
  generateScrewThreadPlug,
  applyTextZTaper,
  cleanCollinearShape,
  pruneDegenerateTriangles,
  reverseCurves,
  getCurvesArea,
  mergeOverlappingShapes,
  polyCoordsToShapes,
  createTextFrameShape,
  getEffectiveTextBounds,
  buildRulerGroup
} from './geometry.js';

const DEFAULT_PROXY_URL = 'https://3d-text-generator.alan-rosenthal.workers.dev';
const DRAFT_STORAGE_KEY = 'stlStudioDraftV1';
const THEME_STORAGE_KEY = 'stlStudioTheme';

// Cloudflare Worker API URL for zero-cors font package downloads
if (typeof window !== 'undefined' && !window.CUSTOM_PROXY_URL) {
  window.CUSTOM_PROXY_URL = DEFAULT_PROXY_URL;
}

export const APP_DEFAULT_PARAMS = {
  text: 'Your Text Here',
  textAlign: 'center',
  lineSpacing: 1.2,
  font: 'dafont',
  dafontUrl: 'https://www.dafont.com/agile-sloth.font',
  unit: 'mm',
  extrudeDepth: 5.0,
  fontSize: 25.0,
  textStretchY: 100,
  textBevelAngle: 0.0,
  textTopFillet: 0.0,
  letterSpacing: 0.0,
  textThickness: 0.0,
  textFrame: 'none',
  textFrameThick: 2.0,
  textFramePad: 3.0,
  fillMode: 'embossed',
  mirrorText: false,
  baseplateEnabled: true,
  baseplateProfile: 'fillet',
  baseplateThickness: 2.0,
  baseplatePadding: 4.0,
  baseplateRadius: 4.0,
  mountHoleEnabled: false,
  threadStandard: '1/4-20',
  screwMajorDia: 6.35,
  screwPitch: 1.27,
  screwPitchUnit: 'tpi',
  mountHoleOffset: 3.0,
  mountHoleDepthRatio: 0.80,
  screwCount: 1,
  screwSpacingMode: 'auto',
  screwSpacing: 40.0,
  textColor: '#818cf8',
  baseColor: '#475569'
};

const VALID_ENUMS = {
  textAlign: new Set(['left', 'center', 'right']),
  fillMode: new Set(['embossed', 'engraved']),
  textFrame: new Set(['none', 'rectangle', 'circle']),
  baseplateProfile: new Set(['fillet', 'chamfer', 'square']),
  threadStandard: new Set(Object.keys(DEFAULT_THREAD_STANDARDS)),
  screwPitchUnit: new Set(['tpi', 'mm']),
  screwSpacingMode: new Set(['auto', 'custom'])
};

const URL_PARAM_SPECS = [
  { key: 'text', param: 'text', kind: 'string' },
  { key: 'textAlign', param: 'align', kind: 'enum', allowed: VALID_ENUMS.textAlign },
  { key: 'lineSpacing', param: 'lineSpacing', kind: 'float', min: 0.8, max: 3.0 },
  { key: 'fillMode', param: 'style', kind: 'enum', allowed: VALID_ENUMS.fillMode },
  { key: 'unit', param: 'unit', kind: 'unit' },
  { key: 'extrudeDepth', param: 'extrudeDepth', kind: 'float', min: 0.1, max: 200 },
  { key: 'fontSize', param: 'fontHeight', kind: 'float', min: 1, max: 500 },
  { key: 'textStretchY', param: 'stretchY', kind: 'float', min: 25, max: 500 },
  { key: 'textBevelAngle', param: 'textBevel', kind: 'float', min: -35, max: 45 },
  { key: 'textTopFillet', param: 'textFillet', kind: 'float', min: 0, max: 20 },
  { key: 'letterSpacing', param: 'letterSpacing', kind: 'float', min: -20, max: 100 },
  { key: 'textThickness', param: 'textThickness', kind: 'float', min: -5, max: 10 },
  { key: 'textFrame', param: 'textFrame', kind: 'enum', allowed: VALID_ENUMS.textFrame },
  { key: 'textFrameThick', param: 'textFrameThick', kind: 'float', min: 0.2, max: 50 },
  { key: 'textFramePad', param: 'textFramePad', kind: 'float', min: 0, max: 100 },
  { key: 'mirrorText', param: 'mirrorText', kind: 'bool' },
  { key: 'baseplateEnabled', param: 'baseplate', kind: 'bool' },
  { key: 'baseplateProfile', param: 'baseProfile', kind: 'enum', allowed: VALID_ENUMS.baseplateProfile },
  { key: 'baseplateThickness', param: 'baseThickness', kind: 'float', min: 0.2, max: 100 },
  { key: 'baseplatePadding', param: 'basePadding', kind: 'float', min: 0, max: 100 },
  { key: 'baseplateRadius', param: 'baseRadius', kind: 'float', min: 0, max: 100 },
  { key: 'mountHoleEnabled', param: 'mountHole', kind: 'bool' },
  { key: 'threadStandard', param: 'threadStandard', kind: 'threadStandard' },
  { key: 'screwMajorDia', param: 'screwDia', kind: 'float', min: 1.5, max: 50 },
  { key: 'screwPitch', param: 'screwPitch', kind: 'float', min: 0.25, max: 10 },
  { key: 'screwPitchUnit', param: 'screwPitchUnit', kind: 'enum', allowed: VALID_ENUMS.screwPitchUnit },
  { key: 'mountHoleOffset', param: 'screwOffset', kind: 'float', min: -10, max: 25 },
  { key: 'mountHoleDepthRatio', param: 'screwDepth', kind: 'float', min: 0.25, max: 1.0 },
  { key: 'screwCount', param: 'screwCount', kind: 'int', min: 1, max: 6 },
  { key: 'screwSpacingMode', param: 'screwSpacingMode', kind: 'enum', allowed: VALID_ENUMS.screwSpacingMode },
  { key: 'screwSpacing', param: 'screwSpacing', kind: 'float', min: 4, max: 500 },
  { key: 'textColor', param: 'textColor', kind: 'color' },
  { key: 'baseColor', param: 'baseColor', kind: 'color' }
];

const NON_FONT_SLUGS = new Set([
  'dl', 'search', 'theme', 'alpha', 'new', 'top', 'bitmap', 'faq', 'forum', 'authors', 'tools', 'donate'
]);

/** Convert percentage screw fit tolerance to mm diameter clearance from nominal majorDia. */
export function computeScrewOffsetMm(majorDia, offsetPercent) {
  const safeDia = Number.isFinite(Number(majorDia)) ? Math.max(0, Number(majorDia)) : 0;
  const safePct = Number.isFinite(Number(offsetPercent)) ? Number(offsetPercent) : 0;
  return safeDia * (safePct / 100);
}

/**
 * Parse and validate a user-entered daFont URL using standard URL/URLSearchParams APIs.
 * Supports www.dafont.com/<slug>.font, localized /fr/<slug>.font, and dl.dafont.com/dl/?f=<slug>.
 */
export function parseDafontUrl(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const isAllowedHost = (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    !parsed.username &&
    !parsed.password &&
    (parsed.port === '' || parsed.port === '80' || parsed.port === '443') &&
    (host === 'dafont.com' || host.endsWith('.dafont.com'));
  if (!isAllowedHost) return null;

  let slug = '';
  const querySlug = parsed.searchParams.get('f');
  if (querySlug && /^[a-zA-Z0-9_-]+$/.test(querySlug)) {
    slug = querySlug;
  } else {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const fontSeg = segments.find(seg => /\.font$/i.test(seg));
    const rawSeg = fontSeg ? fontSeg.replace(/\.font$/i, '') : (segments[segments.length - 1] || '');
    const cleanedSeg = rawSeg.replace(/\.php$/i, '');
    if (cleanedSeg && /^[a-zA-Z0-9_-]+$/.test(cleanedSeg) && !NON_FONT_SLUGS.has(cleanedSeg.toLowerCase())) {
      slug = cleanedSeg;
    }
  }

  if (!slug) return null;

  const displayName = slug.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const underscoreSlug = slug.replace(/-/g, '_');
  const hyphenSlug = slug.replace(/_/g, '-');
  const normalizedUrl = parsed.toString();

  const candidateList = [
    `https://dl.dafont.com/dl/?f=${encodeURIComponent(underscoreSlug)}`,
    `https://dl.dafont.com/dl/?f=${encodeURIComponent(hyphenSlug)}`
  ];
  if (host === 'dl.dafont.com' || /\.(ttf|otf|woff|zip)$/i.test(parsed.pathname)) {
    candidateList.push(normalizedUrl);
  }

  return {
    slug,
    displayName,
    normalizedUrl,
    targetUrls: Array.from(new Set(candidateList))
  };
}

/** Identify whether an ArrayBuffer begins with a valid font (TTF/OTF/WOFF) or ZIP signature. */
export function detectPackageMagic(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength <= 100) return null;
  const magic = new DataView(arrayBuffer).getUint32(0, false);
  if (
    magic === 0x4F54544F || // OTTO (CFF OpenType)
    magic === 0x00010000 || // TrueType
    magic === 0x74727565 || // 'true' (Apple TrueType)
    magic === 0x774F4646    // 'wOFF'
  ) {
    return 'font';
  }
  if (magic === 0x504B0304 || magic === 0x504B0506) {
    return 'zip';
  }
  return null;
}

/** Select usable font files inside a JSZip archive, preferring Regular TTF/OTF entries. */
export function selectFontFilesFromZip(zip) {
  if (!zip || typeof zip.file !== 'function') return [];
  const files = zip.file(/^(?!.*(?:^|\/)(?:__MACOSX|\._)).*\.(ttf|otf|woff)$/i) || [];
  return files.slice().sort((a, b) => {
    const score = (name) => {
      const lower = name.toLowerCase();
      let s = 0;
      if (/regular/.test(lower)) s -= 4;
      if (/\.(ttf|otf)$/.test(lower)) s -= 2;
      if (/italic|oblique|light|thin/.test(lower)) s += 2;
      return s;
    };
    return score(a.name) - score(b.name) || a.name.length - b.name.length;
  });
}

/** Format a slider badge value according to its unit ('mm', '°', 'x', or integer count ''). */
export function formatBadgeText(value, unit = '', showSign = false, unitMode = 'mm') {
  const num = Number(value) || 0;
  if (unit === 'mm') {
    return formatUnitValue(num, unitMode, showSign);
  }
  if (unit === '') {
    const rounded = Math.round(num);
    const sign = (showSign && rounded > 0) ? '+' : '';
    return `${sign}${rounded}`;
  }
  if (unit === 'x') {
    return `${num.toFixed(2)}x`;
  }
  const cleanNum = Object.is(num, -0) ? 0 : num;
  const sign = (showSign && cleanNum > 0) ? '+' : '';
  if (unit === '%') {
    return showSign
      ? `${sign}${cleanNum.toFixed(1)}%`
      : `${Math.round(cleanNum)}%`;
  }
  if (unit === '°') {
    return `${sign}${cleanNum.toFixed(1)}°`;
  }
  return `${sign}${cleanNum.toFixed(1)} ${unit}`.trim();
}

export function sanitizeFilenamePart(raw, fallback = 'text', maxLen = 40) {
  const cleaned = String(raw ?? '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen)
    .replace(/_+$/g, '');
  return cleaned || fallback;
}

export function buildSignSTLFilename(fontLabel, text, fillMode = 'embossed', mirrorText = false) {
  const safeFont = sanitizeFilenamePart(fontLabel, 'font', 40);
  const safeText = sanitizeFilenamePart(text, 'text', 40);
  const modeTag = String(fillMode || 'embossed').toUpperCase();
  const mirrorTag = mirrorText ? '_MIRRORED' : '';
  return `${safeFont}_3D_${safeText}_${modeTag}${mirrorTag}.stl`;
}

/** Parse and clamp URL query parameters against defaults and validation constraints. */
export function parseParamsFromURL(searchString, defaultParams = APP_DEFAULT_PARAMS) {
  const searchParams = new URLSearchParams(searchString || '');
  const next = Object.assign({}, defaultParams);
  if (Array.from(searchParams.keys()).length === 0) {
    return { hasParams: false, params: next };
  }

  if (searchParams.has('font')) {
    const rawFont = String(searchParams.get('font') || '').trim();
    if (rawFont && rawFont !== 'builtin' && rawFont !== 'builtin-sans' && rawFont !== 'local') {
      next.font = rawFont;
    } else {
      next.font = 'dafont';
    }
  }
  if (searchParams.has('dafont')) {
    const parsedDafont = parseDafontUrl(searchParams.get('dafont') || '');
    if (parsedDafont) {
      next.dafontUrl = parsedDafont.normalizedUrl;
    }
  }

  URL_PARAM_SPECS.forEach(({ key, param, kind, min, max, allowed }) => {
    if (!searchParams.has(param)) return;
    const raw = searchParams.get(param);
    switch (kind) {
      case 'float': {
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed)) {
          next[key] = THREE.MathUtils.clamp(parsed, min ?? -Infinity, max ?? Infinity);
        }
        break;
      }
      case 'int': {
        const parsed = parseInt(raw, 10);
        if (Number.isFinite(parsed)) {
          next[key] = Math.round(THREE.MathUtils.clamp(parsed, min ?? -Infinity, max ?? Infinity));
        }
        break;
      }
      case 'bool':
        next[key] = raw === 'true';
        break;
      case 'unit':
        next[key] = raw === 'in' ? 'in' : 'mm';
        break;
      case 'enum':
        if (allowed && allowed.has(raw)) next[key] = raw;
        break;
      case 'threadStandard': {
        const norm = normalizeThreadStandard(raw);
        if (VALID_ENUMS.threadStandard.has(norm)) next[key] = norm;
        break;
      }
      case 'color': {
        const normalizedHex = /^#[0-9a-fA-F]{6}$/.test(raw)
          ? raw.toLowerCase()
          : (/^[0-9a-fA-F]{6}$/.test(raw) ? `#${raw.toLowerCase()}` : null);
        if (normalizedHex) next[key] = normalizedHex;
        break;
      }
      default:
        next[key] = raw;
        break;
    }
  });

  // Hydrate screw thread preset dimensions when omitted in URL
  if (searchParams.has('threadStandard') && next.threadStandard !== 'custom' && DEFAULT_THREAD_STANDARDS[next.threadStandard]) {
    const threadSpec = DEFAULT_THREAD_STANDARDS[next.threadStandard];
    if (!searchParams.has('screwDia')) next.screwMajorDia = threadSpec.majorDia;
    if (!searchParams.has('screwPitch')) next.screwPitch = threadSpec.pitch;
    if (!searchParams.has('screwPitchUnit')) {
      next.screwPitchUnit = /^m\d/.test(next.threadStandard) ? 'mm' : 'tpi';
    }
  }

  // Backward-compatibility fallbacks for legacy screw-hole query params
  if (!searchParams.has('screwDepth') && searchParams.has('holeDepthRatio')) {
    const legacyDepth = parseFloat(searchParams.get('holeDepthRatio'));
    if (Number.isFinite(legacyDepth)) {
      next.mountHoleDepthRatio = THREE.MathUtils.clamp(legacyDepth, 0.25, 1.0);
    }
  }
  if (!searchParams.has('screwOffset') && searchParams.has('tolerance')) {
    const legacyTolMm = parseFloat(searchParams.get('tolerance'));
    if (Number.isFinite(legacyTolMm) && next.screwMajorDia > 0) {
      const pct = (legacyTolMm / next.screwMajorDia) * 100;
      next.mountHoleOffset = THREE.MathUtils.clamp(Number(pct.toFixed(2)), -10, 25);
    }
  }

  if (next.fillMode === 'engraved') {
    next.baseplateEnabled = true;
  } else if (!next.baseplateEnabled) {
    next.mountHoleEnabled = false;
  }

  return { hasParams: true, params: next };
}

/** Build a shareable URL containing only non-default parameters. */
export function buildShareableURL(baseHref, currentParams, fontKey = 'dafont', defaultParams = APP_DEFAULT_PARAMS) {
  const activeFont = (currentParams.font && currentParams.font !== 'builtin-sans' && currentParams.font !== 'local')
    ? currentParams.font
    : ((fontKey && fontKey !== 'builtin-sans' && fontKey !== 'local') ? fontKey : 'dafont');
  const url = new URL(baseHref);
  url.search = '';
  url.hash = '';

  URL_PARAM_SPECS.forEach(({ key, param, kind }) => {
    const val = currentParams[key];
    const def = defaultParams[key];
    if (kind === 'color') {
      if (String(val).toLowerCase() !== String(def).toLowerCase()) url.searchParams.set(param, val);
    } else if (kind === 'bool') {
      if (val !== def) url.searchParams.set(param, val ? 'true' : 'false');
    } else if (val !== def) {
      url.searchParams.set(param, val);
    }
  });

  const isDefaultDafont = activeFont === defaultParams.font &&
    (!currentParams.dafontUrl || currentParams.dafontUrl === defaultParams.dafontUrl);
  if (!isDefaultDafont) {
    if (activeFont === 'dafont' || (currentParams.dafontUrl && currentParams.dafontUrl.includes('dafont.com')) || (activeFont && activeFont.includes('dafont.com'))) {
      url.searchParams.set('font', 'dafont');
      const dUrl = currentParams.dafontUrl || (activeFont.includes('dafont.com') ? activeFont : '');
      if (dUrl) url.searchParams.set('dafont', dUrl);
    } else if (activeFont.toLowerCase() !== defaultParams.font) {
      url.searchParams.set('font', activeFont);
    }
  }

  return url.toString();
}

/**
 * Compute the next relative address bar URL (pathname + search + hash) from current params,
 * or null if the address bar already matches.
 */
export function computeAddressBarUpdate(currentHref, currentParams, fontKey = 'dafont', defaultParams = APP_DEFAULT_PARAMS) {
  try {
    const currentUrl = new URL(currentHref);
    const nextUrl = new URL(buildShareableURL(currentHref, currentParams, fontKey, defaultParams));
    const currentPathAndQuery = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
    const nextPathAndQuery = `${nextUrl.pathname}${nextUrl.search}${currentUrl.hash}`;
    if (nextPathAndQuery === currentPathAndQuery) return null;
    return nextPathAndQuery;
  } catch {
    return null;
  }
}

/** Dispose all geometries, materials, and attached textures inside an Object3D subtree safely. */
export function disposeObject3D(root) {
  if (!root || typeof root.traverse !== 'function') return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const texProps = [
    'map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap',
    'emissiveMap', 'envMap', 'lightMap', 'metalnessMap',
    'normalMap', 'roughnessMap', 'specularMap'
  ];

  root.traverse(child => {
    if (child.geometry && !child.isSprite) geometries.add(child.geometry);
    if (child.material) {
      const matList = Array.isArray(child.material) ? child.material : [child.material];
      matList.forEach(mat => {
        if (!mat) return;
        materials.add(mat);
        texProps.forEach(prop => {
          if (mat[prop] && typeof mat[prop].dispose === 'function') {
            textures.add(mat[prop]);
          }
        });
      });
    }
  });

  textures.forEach(t => t.dispose());
  materials.forEach(m => m.dispose());
  geometries.forEach(g => g.dispose());
}

/** Normalize a BufferGeometry into non-indexed world space with position & normal attributes for merging/export. */
function toNormalizedWorldGeometry(mesh, matrixOverride = null) {
  if (!mesh || !mesh.geometry) return null;
  const src = mesh.geometry;
  const nonIndexed = src.index ? src.toNonIndexed() : src.clone();
  // Remove auxiliary attributes like uv that may differ across ExtrudeGeometry vs custom BufferGeometry
  Object.keys(nonIndexed.attributes).forEach(attrName => {
    if (attrName !== 'position' && attrName !== 'normal') {
      nonIndexed.deleteAttribute(attrName);
    }
  });
  const mat = matrixOverride || mesh.matrixWorld;
  if (mat) {
    nonIndexed.applyMatrix4(mat);
  }
  nonIndexed.computeVertexNormals();
  pruneDegenerateTriangles(nonIndexed);
  const pos = nonIndexed.getAttribute('position');
  if (!pos || pos.count < 3) {
    nonIndexed.dispose();
    return null;
  }
  return nonIndexed;
}

/**
 * Collect merged world-space export parts grouped by semantic part role
 * (`Baseplate`, `Text`, `Frame`, `Threads`, `Magnets`).
 */
export function getExportPartsFromGroup(rootGroup, curParams, options = {}) {
  if (!rootGroup) return [];
  const { flipFaceDown = false, centerAtOrigin = false } = options;

  rootGroup.updateMatrixWorld(true);
  const roleOrder = ['base', 'text', 'frame', 'thread', 'magnet'];
  const roleInfo = {
    base: { name: 'Baseplate', color: curParams.baseColor || '#475569' },
    text: { name: 'Text', color: curParams.textColor || '#818cf8' },
    frame: { name: 'Frame', color: curParams.textColor || '#818cf8' },
    thread: { name: 'Threads', color: curParams.threadColor || '#f59e0b' },
    magnet: { name: 'Magnets', color: curParams.magnetColor || '#10b981' }
  };

  const buckets = new Map();
  roleOrder.forEach(r => buckets.set(r, []));

  const invRoot = new THREE.Matrix4();
  if (centerAtOrigin) {
    invRoot.copy(rootGroup.matrixWorld).invert();
  }

  rootGroup.traverse(child => {
    if (!child.isMesh || !child.geometry) return;
    if (child.userData?.isAlignmentHardware || child.userData?.isSeamOverlay) return;
    // Skip descendants inside alignment group
    let p = child.parent;
    while (p) {
      if (p.userData?.isAlignmentHardware) return;
      p = p.parent;
    }

    const role = roleInfo[child.userData?.partRole] ? child.userData.partRole : 'text';
    let worldMat = child.matrixWorld;
    if (centerAtOrigin) {
      worldMat = new THREE.Matrix4().multiplyMatrices(invRoot, child.matrixWorld);
    }
    const geom = toNormalizedWorldGeometry(child, worldMat);
    if (geom) {
      buckets.get(role).push(geom);
    }
  });

  if (flipFaceDown) {
    const overallBox = new THREE.Box3();
    buckets.forEach(geoms => {
      geoms.forEach(g => {
        g.computeBoundingBox();
        if (g.boundingBox) overallBox.union(g.boundingBox);
      });
    });
    const maxZ = Number.isFinite(overallBox.max.z) ? overallBox.max.z : 0;
    const isMirrored = Boolean(curParams?.mirrorText);

    buckets.forEach((geoms, role) => {
      geoms.forEach(g => {
        if (isMirrored) {
          if (role === 'thread') {
            // Threads are not X-mirrored; rotate around own Y center to preserve right-handed pitch
            g.computeBoundingBox();
            const cy = g.boundingBox ? (g.boundingBox.min.y + g.boundingBox.max.y) * 0.5 : 0;
            g.translate(0, -cy, 0);
            g.rotateX(Math.PI);
            g.translate(0, cy, maxZ);
            g.computeVertexNormals();
          } else {
            // Mirrored text/base/frame/magnet flip Z only: (-x, +y, maxZ - z) with reversed triangle winding
            g.scale(1, 1, -1);
            g.translate(0, 0, maxZ);
            const pos = g.getAttribute('position');
            if (pos) {
              for (let i = 0; i + 2 < pos.count; i += 3) {
                const x1 = pos.getX(i + 1);
                const y1 = pos.getY(i + 1);
                const z1 = pos.getZ(i + 1);
                pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
                pos.setXYZ(i + 2, x1, y1, z1);
              }
              pos.needsUpdate = true;
            }
            g.computeVertexNormals();
          }
        } else {
          g.rotateX(Math.PI);
          g.translate(0, 0, maxZ);
          g.computeVertexNormals();
        }
        g.computeBoundingBox();
      });
    });
  }

  const parts = [];
  roleOrder.forEach(role => {
    const geoms = buckets.get(role);
    if (!geoms || geoms.length === 0) return;
    let merged = null;
    if (geoms.length === 1) {
      merged = geoms[0];
    } else {
      merged = mergeGeometries(geoms, false);
      geoms.forEach(g => g.dispose());
    }
    if (!merged) return;
    merged.computeBoundingBox();
    parts.push({
      role,
      name: roleInfo[role].name,
      color: roleInfo[role].color,
      geometry: merged
    });
  });

  return parts;
}

/**
 * Compute carved top baseplate shapes via 2D polygon boolean difference so nested islands
 * (e.g. boxed fonts) and letters crossing slice seams carve cleanly without touching holes.
 */
export function buildCarvedBaseplateShapes(topBaseShape, mergedCarvedShapes, baseCurveSegments = 12) {
  if (!topBaseShape) return [];
  if (!Array.isArray(mergedCarvedShapes) || mergedCarvedShapes.length === 0) {
    return [topBaseShape];
  }

  const ringToCoords = (pts, quant = 1e5) => {
    if (!pts || pts.length < 3) return null;
    const coords = [];
    for (let i = 0; i < pts.length; i++) {
      const x = Math.round(pts[i].x * quant) / quant;
      const y = Math.round(pts[i].y * quant) / quant;
      if (coords.length === 0 || Math.hypot(x - coords[coords.length - 1][0], y - coords[coords.length - 1][1]) > 1e-5) {
        coords.push([x, y]);
      }
    }
    if (coords.length < 3) return null;
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 1e-5) {
      coords.push([first[0], first[1]]);
    }
    return coords.length >= 4 ? coords : null;
  };

  try {
    const { shape: baseOuterPts, holes: baseHolePts } = topBaseShape.extractPoints(baseCurveSegments);
    const baseOuterRing = ringToCoords(baseOuterPts);
    if (baseOuterRing) {
      const basePoly = [baseOuterRing];
      if (Array.isArray(baseHolePts)) {
        baseHolePts.forEach(hp => {
          const hr = ringToCoords(hp);
          if (hr) basePoly.push(hr);
        });
      }

      const textPolys = [];
      mergedCarvedShapes.forEach(s => {
        if (!s || typeof s.extractPoints !== 'function') return;
        const { shape: sOuter, holes: sHoles } = s.extractPoints(12);
        const outerRing = ringToCoords(sOuter);
        if (!outerRing) return;
        const poly = [outerRing];
        if (Array.isArray(sHoles)) {
          sHoles.forEach(hp => {
            const hr = ringToCoords(hp);
            if (hr) poly.push(hr);
          });
        }
        textPolys.push(poly);
      });

      if (textPolys.length > 0) {
        const diff = polygonClipping.difference(basePoly, ...textPolys);
        const carvedShapes = polyCoordsToShapes(diff);
        if (carvedShapes.length > 0) {
          return carvedShapes;
        }
      }
    }
  } catch (err) {
    console.warn('Carved baseplate boolean difference fallback:', err);
  }

  // Fallback to direct hole injection on topBaseShape
  const fallbackShape = new THREE.Shape();
  fallbackShape.curves = topBaseShape.curves.slice();
  fallbackShape.holes = topBaseShape.holes.slice();
  const islands = [];
  mergedCarvedShapes.forEach(s => {
    const letterHole = new THREE.Path();
    const area = getCurvesArea(s.curves);
    letterHole.curves = area > 0 ? reverseCurves(s.curves) : s.curves;
    fallbackShape.holes.push(letterHole);
    s.holes.forEach(h => {
      const islandShape = new THREE.Shape();
      const holeArea = getCurvesArea(h.curves);
      islandShape.curves = holeArea < 0 ? reverseCurves(h.curves) : h.curves;
      islands.push(islandShape);
    });
  });
  return [fallbackShape, ...islands];
}

/** Extract single line of opentype glyphs at baselineY into letter groups. */
function extractLineLetterGroups(font, lineText, size, letterSpacing, textThickness, kerning, baselineY, lineIndex, scaleY = 1.0) {
  const lineGroups = [];
  if (!font || !lineText) return lineGroups;
  const safeScaleY = Number.isFinite(Number(scaleY)) ? Math.max(0.1, Number(scaleY)) : 1.0;
  const chars = Array.from(lineText);
  let charIdx = 0;
  let pendingWordSpace = false;
  let lastGlyphGroup = null;

  font.forEachGlyph(
    lineText,
    0,
    baselineY,
    size,
    { kerning: Boolean(kerning), letterSpacing: size ? letterSpacing / size : 0 },
    (glyph, gX, gY, gSize) => {
      const fallbackChar = chars[charIdx++] ?? '';
      const char = (glyph.unicode ? String.fromCodePoint(glyph.unicode) : '') || fallbackChar;
      const path = glyph.getPath(gX, gY, gSize);
      const shapePath = new THREE.ShapePath();

      path.commands.forEach(cmd => {
        const mx = cmd.x;
        const mx1 = cmd.x1;
        const mx2 = cmd.x2;
        const my = -cmd.y * safeScaleY;
        const my1 = -cmd.y1 * safeScaleY;
        const my2 = -cmd.y2 * safeScaleY;

        switch (cmd.type) {
          case 'M': shapePath.moveTo(mx, my); break;
          case 'L': shapePath.lineTo(mx, my); break;
          case 'Q': shapePath.quadraticCurveTo(mx1, my1, mx, my); break;
          case 'C': shapePath.bezierCurveTo(mx1, my1, mx2, my2, mx, my); break;
          case 'Z': if (shapePath.currentPath) shapePath.currentPath.closePath(); break;
        }
      });

      let charShapes = shapePath.toShapes()
        .map(s => cleanCollinearShape(s))
        .filter(s => s && s.curves.length >= 3 && Math.abs(getCurvesArea(s.curves)) > 1e-3);

      if (textThickness !== 0 && charShapes.length > 0) {
        const thickened = [];
        charShapes.forEach(s => {
          const origOuterArea = getCurvesArea(s.curves);
          const newOuterCurves = offsetPathCurves(s.curves, textThickness);
          const newOuterArea = getCurvesArea(newOuterCurves);
          if (!newOuterCurves || newOuterCurves.length < 3 || Math.abs(newOuterArea) <= 1e-3) return;
          if (Math.sign(newOuterArea) !== Math.sign(origOuterArea)) return;

          s.curves = newOuterCurves;
          s.holes = s.holes.filter(h => {
            const origHoleArea = getCurvesArea(h.curves);
            const newHoleCurves = offsetPathCurves(h.curves, -textThickness);
            const newHoleArea = getCurvesArea(newHoleCurves);
            if (!newHoleCurves || newHoleCurves.length < 3 || Math.abs(newHoleArea) <= 1e-3) return false;
            if (Math.sign(newHoleArea) !== Math.sign(origHoleArea)) return false;
            if (textThickness > 0 && Math.abs(newHoleArea) > Math.abs(origHoleArea) * 1.05) return false;
            h.curves = newHoleCurves;
            return true;
          });
          thickened.push(s);
        });
        charShapes = thickened;
        if (charShapes.length > 1) {
          charShapes = mergeOverlappingShapes(charShapes);
        }
        charShapes = charShapes
          .map(s => cleanCollinearShape(s, 0.015))
          .filter(s => s && s.curves.length >= 3 && Math.abs(getCurvesArea(s.curves)) > 1e-3);
      }

      if (charShapes.length > 0) {
        const rawBBox = textThickness === 0 ? path.getBoundingBox() : null;
        const bbox = (rawBBox && rawBBox.x2 > rawBBox.x1 && rawBBox.y2 > rawBBox.y1)
          ? { minX: rawBBox.x1, maxX: rawBBox.x2, minY: -rawBBox.y2 * safeScaleY, maxY: -rawBBox.y1 * safeScaleY }
          : null;
        if (pendingWordSpace && lastGlyphGroup) {
          lastGlyphGroup.spaceAfter = true;
        }
        const entry = {
          char,
          shapes: charShapes,
          bbox,
          spaceBefore: pendingWordSpace,
          spaceAfter: false,
          lineIndex
        };
        lineGroups.push(entry);
        lastGlyphGroup = entry;
        pendingWordSpace = false;
      } else if (/\s/.test(char)) {
        pendingWordSpace = true;
      }
    }
  );

  return lineGroups;
}

/** Extract base lines at baselineY = 0 once so alignment & lineSpacing can update without re-parsing glyphs. */
function extractRawLinesFromFont(font, text, size, letterSpacing = 0, textThickness = 0, kerning = false, scaleY = 1.0) {
  if (!font || !text) {
    return { isSingleLine: true, singleGroups: [], lines: [] };
  }
  const strText = String(text);
  const rawLines = strText.split(/\r?\n/);
  if (rawLines.length <= 1) {
    return {
      isSingleLine: true,
      singleGroups: extractLineLetterGroups(font, strText, size, letterSpacing, textThickness, kerning, 0, 0, scaleY),
      lines: []
    };
  }

  const lines = [];
  const tmpBox = new THREE.Box2();
  rawLines.forEach((lineStr, lineIdx) => {
    if (!lineStr.trim()) return;
    const lineGroups = extractLineLetterGroups(
      font,
      lineStr,
      size,
      letterSpacing,
      textThickness,
      kerning,
      0,
      lineIdx,
      scaleY
    );
    if (lineGroups.length === 0) return;

    const lineBox = new THREE.Box2();
    lineGroups.forEach(g => {
      g.shapes.forEach(s => {
        tmpBox.setFromPoints(s.getPoints(12));
        lineBox.union(tmpBox);
      });
    });
    lines.push({ lineIdx, groups: lineGroups, lineBox });
  });

  return { isSingleLine: false, singleGroups: [], lines };
}

/** Position extracted lines using horizontal align and vertical lineSpacing without mutating cached inputs. */
function layoutRawLinesToGroups(rawData, size, align = 'center', lineSpacing = 1.2, scaleY = 1.0) {
  if (!rawData) return [];
  if (rawData.isSingleLine) return rawData.singleGroups;

  const safeLineSpacing = Number.isFinite(Number(lineSpacing)) ? Math.max(0.5, Number(lineSpacing)) : 1.2;
  const safeScaleY = Number.isFinite(Number(scaleY)) ? Math.max(0.1, Number(scaleY)) : 1.0;
  const groups = [];

  rawData.lines.forEach(({ lineIdx, groups: lineGroups, lineBox }) => {
    let shiftX = 0;
    if (lineBox && !lineBox.isEmpty()) {
      if (align === 'left') {
        shiftX = -lineBox.min.x;
      } else if (align === 'right') {
        shiftX = -lineBox.max.x;
      } else {
        shiftX = -(lineBox.min.x + lineBox.max.x) / 2;
      }
    }
    const shiftY = -lineIdx * size * safeScaleY * safeLineSpacing;

    if (Math.abs(shiftX) > 1e-6 || Math.abs(shiftY) > 1e-6) {
      lineGroups.forEach(g => {
        groups.push({
          ...g,
          shapes: g.shapes.map(s => translateShape2D(s, shiftX, shiftY)),
          bbox: g.bbox ? {
            minX: g.bbox.minX + shiftX,
            maxX: g.bbox.maxX + shiftX,
            minY: g.bbox.minY + shiftY,
            maxY: g.bbox.maxY + shiftY
          } : null
        });
      });
    } else {
      groups.push(...lineGroups);
    }
  });

  return groups;
}

/**
 * Convert opentype glyphs (single or multi-line) to per-character groups of Three.js Shapes.
 * Preserves byte-compatible single-line behavior when options are omitted.
 */
export function opentypeToLetterGroups(font, text, size, letterSpacing = 0, textThickness = 0, options = {}) {
  if (!font || !text) return [];

  const {
    align = 'center',
    lineSpacing = 1.2,
    kerning = false,
    scaleY = 1.0
  } = options || {};

  const rawData = extractRawLinesFromFont(font, text, size, letterSpacing, textThickness, kerning, scaleY);
  return layoutRawLinesToGroups(rawData, size, align, lineSpacing, scaleY);
}

/** Return true when text contains at least two non-empty lines. */
export function isMultilineText(text) {
  return String(text || '').split(/\r?\n/).filter(line => line.trim().length > 0).length > 1;
}

/** Convert opentype path to flat array of Three.js Shapes. */
export function opentypeToThreeShapes(font, text, size, letterSpacing = 0, textThickness = 0, options = {}) {
  return opentypeToLetterGroups(font, text, size, letterSpacing, textThickness, options)
    .flatMap(group => group.shapes);
}

if (typeof document !== 'undefined') (function () {
  'use strict';

  // Global Scene & State
  let scene, camera, renderer, controls, currentGroup;
  let rulerGroup = null;
  let ambientLight, dirLight1, dirLight2;
  let parsedFont = null;
  let parsedFontId = 0;
  let fontName = 'Agile Sloth';
  let currentFontKey = 'dafont';
  let isRulerVisible = true;
  let isLightingMode = true;
  let isXrayBaseplate = false;
  let isWireframe = false;
  let renderFrameId = null;
  let activeFontAbortController = null;
  let activeFontRequestId = 0;
  let currentTheme = 'dark';
  let rawLinesCache = { key: '', data: null };
  let lastMeshUpdateMs = 0;
  let rulerThrottleTimer = null;
  let lastRulerRebuildTime = 0;

  const stlExporter = new STLExporter();
  const DEFAULT_PARAMS = APP_DEFAULT_PARAMS;
  const params = Object.assign({}, DEFAULT_PARAMS);

  const activeMaterials = {
    text: null,
    inlayText: null,
    base: null,
    thread: null
  };

  let lastScrewLayout = {
    positions: [],
    effectiveSpacing: 0,
    minSpacing: 9.4,
    maxSpacing: 0,
    warning: ''
  };

  // Undo / Redo History
  const undoStack = [];
  const redoStack = [];
  let committedSnapshot = null;
  let isRestoringHistory = false;
  let addressBarSyncTimer = null;
  const ADDRESS_BAR_SYNC_DEBOUNCE_MS = 150;

  function cancelPendingAddressBarSync() {
    if (addressBarSyncTimer !== null) {
      clearTimeout(addressBarSyncTimer);
      addressBarSyncTimer = null;
    }
  }

  function syncAddressBarNow() {
    cancelPendingAddressBarSync();
    if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
      return;
    }
    const nextUrl = computeAddressBarUpdate(window.location.href, params, currentFontKey, DEFAULT_PARAMS);
    if (nextUrl === null) return;
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Ignore history restrictions (e.g. sandboxed or file:// origins)
    }
  }

  function scheduleAddressBarSync() {
    cancelPendingAddressBarSync();
    addressBarSyncTimer = setTimeout(() => {
      addressBarSyncTimer = null;
      syncAddressBarNow();
    }, ADDRESS_BAR_SYNC_DEBOUNCE_MS);
  }

  // Slider canonical mm registry
  const sliderRegistry = new Map();

  function cloneParamsForSnapshot(src = params) {
    return JSON.parse(JSON.stringify(src));
  }

  function snapshotEquals(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function updateHistoryButtons() {
    const btnUndo = document.getElementById('btn-undo');
    const btnRedo = document.getElementById('btn-redo');
    if (btnUndo) btnUndo.disabled = undoStack.length === 0;
    if (btnRedo) btnRedo.disabled = redoStack.length === 0;
  }

  function commitUndoCheckpoint() {
    if (isRestoringHistory) return;
    const snap = cloneParamsForSnapshot();
    if (!committedSnapshot) {
      committedSnapshot = snap;
      updateHistoryButtons();
      return;
    }
    if (!snapshotEquals(committedSnapshot, snap)) {
      undoStack.push(committedSnapshot);
      if (undoStack.length > 40) undoStack.shift();
      redoStack.length = 0;
      committedSnapshot = snap;
      updateHistoryButtons();
    }
    syncAddressBarNow();
  }

  function performUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack.pop();
    redoStack.push(cloneParamsForSnapshot());
    const prevDafontUrl = params.dafontUrl;
    isRestoringHistory = true;
    try {
      Object.assign(params, prev);
      committedSnapshot = cloneParamsForSnapshot();
      syncUIFromParams();
      syncAddressBarNow();
      if (params.dafontUrl && params.dafontUrl !== prevDafontUrl) {
        importFromDafontURL(params.dafontUrl, { autoFit: false, syncUrl: false, commitHistory: false });
      } else {
        update3DMesh();
      }
      updateHistoryButtons();
      showToast('Undid last change.', 'info', 2200);
    } finally {
      isRestoringHistory = false;
    }
  }

  function performRedo() {
    if (redoStack.length === 0) return;
    const next = redoStack.pop();
    undoStack.push(cloneParamsForSnapshot());
    const prevDafontUrl = params.dafontUrl;
    isRestoringHistory = true;
    try {
      Object.assign(params, next);
      committedSnapshot = cloneParamsForSnapshot();
      syncUIFromParams();
      syncAddressBarNow();
      if (params.dafontUrl && params.dafontUrl !== prevDafontUrl) {
        importFromDafontURL(params.dafontUrl, { autoFit: false, syncUrl: false, commitHistory: false });
      } else {
        update3DMesh();
      }
      updateHistoryButtons();
      showToast('Redid change.', 'info', 2200);
    } finally {
      isRestoringHistory = false;
    }
  }

  function applyTheme(theme) {
    currentTheme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', currentTheme);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
      }
    } catch {
      // Ignore storage restrictions
    }
    const btn = document.getElementById('btn-theme-toggle');
    const lbl = document.getElementById('theme-toggle-label');
    if (btn) {
      btn.setAttribute('aria-pressed', String(currentTheme === 'light'));
      btn.setAttribute('aria-label', currentTheme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
    }
    if (lbl) {
      lbl.textContent = currentTheme === 'light' ? 'Dark' : 'Light';
    }
    if (scene) {
      scene.background = new THREE.Color(currentTheme === 'light' ? 0xe2e8f0 : 0x0f172a);
      if (isRulerVisible && currentGroup) {
        updateRuler();
      } else {
        requestRender();
      }
    }
  }

  function loadSavedTheme() {
    let saved = 'dark';
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem(THEME_STORAGE_KEY);
        if (stored === 'light' || stored === 'dark') saved = stored;
      }
    } catch {
      // Ignore
    }
    applyTheme(saved);
  }

  function updateEmptyStateOverlay(msg = '') {
    const emptyEl = document.getElementById('viewport-empty-state');
    const msgEl = document.getElementById('empty-state-msg');
    if (!emptyEl) return;
    if (parsedFont) {
      emptyEl.hidden = true;
      return;
    }
    emptyEl.hidden = false;
    if (msgEl) {
      msgEl.textContent = msg || 'Import a daFont URL to render your 3D text.';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadSavedTheme();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
    initThreeJS();
    setupControlListeners();

    const hasSharedParams = loadParamsFromURL();

    syncUIFromParams();
    committedSnapshot = cloneParamsForSnapshot();
    updateHistoryButtons();

    if (hasSharedParams) {
      setStatus('Shared config loaded', 'ok');
    }

    const targetUrl = params.dafontUrl || DEFAULT_PARAMS.dafontUrl;
    importFromDafontURL(targetUrl, { autoFit: true, syncUrl: false, commitHistory: false });

    requestAnimationFrame(() => {
      onWindowResize();
    });
  });

  // Setup WebGL Three.js Viewport (Z-up turntable + on-demand rendering)
  function initThreeJS() {
    const container = document.getElementById('3d-viewport-container');
    const canvas = document.getElementById('webgl-canvas');

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 500;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(currentTheme === 'light' ? 0xe2e8f0 : 0x0f172a);

    camera = new THREE.PerspectiveCamera(45, width / height, 1.0, 3000);
    camera.up.set(0, 0, 1);
    camera.position.set(60, -100, 80);
    camera.lookAt(0, 0, 0);

    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (renderFrameId !== null) {
        cancelAnimationFrame(renderFrameId);
        renderFrameId = null;
      }
      setStatus('WebGL context lost', 'warn');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      setStatus('Ready', 'ok');
      requestRender();
    });

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 10;
    controls.maxDistance = 2000;
    if (typeof controls.listenToKeyEvents === 'function') {
      controls.listenToKeyEvents(renderer.domElement);
    }
    canvas.addEventListener('pointerdown', () => {
      canvas.focus({ preventScroll: true });
    });
    controls.addEventListener('change', () => {
      updateCameraOrientationHUD();
      requestRender();
    });

    rulerGroup = new THREE.Group();
    rulerGroup.name = 'viewport-ruler-group';
    scene.add(rulerGroup);

    ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
    scene.add(ambientLight);

    dirLight1 = new THREE.DirectionalLight(0xffffff, 0.85);
    dirLight1.position.set(50, 50, 100);
    scene.add(dirLight1);

    dirLight2 = new THREE.DirectionalLight(0x818cf8, 0.45);
    dirLight2.position.set(-50, -50, -80);
    scene.add(dirLight2);

    window.addEventListener('resize', onWindowResize);
    if (typeof ResizeObserver !== 'undefined' && container) {
      const resizeObserver = new ResizeObserver(() => onWindowResize());
      resizeObserver.observe(container);
    }

    updateCameraOrientationHUD();
    requestRender();
  }

  function requestRender() {
    if (renderFrameId !== null) return;
    renderFrameId = requestAnimationFrame(renderFrame);
  }

  function updateRulerSpriteScales() {
    if (!rulerGroup || !isRulerVisible || !camera) return;
    const worldPos = new THREE.Vector3();
    rulerGroup.traverse(obj => {
      if (!obj.isSprite || !obj.userData?.baseScale) return;
      const [bw, bh] = obj.userData.baseScale;
      obj.getWorldPosition(worldPos);
      const dist = camera.position.distanceTo(worldPos);
      const minScale = obj.userData.isTickLabel ? 0.5 : 0.55;
      const maxScale = obj.userData.isTickLabel ? 3.2 : 4.5;
      const scaleFactor = THREE.MathUtils.clamp(dist / 135, minScale, maxScale);
      obj.scale.set(bw * scaleFactor, bh * scaleFactor, 1);
    });
  }

  function renderFrame() {
    renderFrameId = null;
    let needsMore = false;

    if (controls && controls.update()) {
      needsMore = true;
    }

    updateRulerSpriteScales();
    updateCameraOrientationHUD();

    if (renderer && scene && camera) {
      renderer.render(scene, camera);
    }

    if (needsMore) {
      requestRender();
    }
  }

  function onWindowResize() {
    const container = document.getElementById('3d-viewport-container');
    if (!container || !renderer || !camera) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= 0 || height <= 0) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    requestRender();
  }

  function updateCameraOrientationHUD() {
    const hud = document.getElementById('viewport-orientation-badge');
    const dirVec = new THREE.Vector3();
    if (camera && controls) {
      dirVec.copy(camera.position).sub(controls.target).normalize();
    } else {
      dirVec.set(0, 0, 1);
    }

    if (hud) {
      let label = 'Iso (3/4)';
      if (dirVec.z > 0.92) label = 'Front (+Z)';
      else if (dirVec.z < -0.92) label = 'Back (-Z)';
      else if (dirVec.y > 0.85) label = 'Top (+Y)';
      else if (dirVec.x > 0.85) label = 'Side (+X)';
      else if (dirVec.z < -0.25) label = 'Underside (-Z)';
      hud.textContent = label;
    }
  }

  function setupControlListeners() {
    // Non-destructive Brand Link (clears URL query params without discarding live edits)
    const brandHomeLink = document.getElementById('brand-home-link');
    if (brandHomeLink) {
      const goHome = () => {
        cancelPendingAddressBarSync();
        if (window.history && typeof window.history.replaceState === 'function') {
          try {
            const cleanUrl = new URL(window.location.href);
            window.history.replaceState(null, '', cleanUrl.pathname || '/');
          } catch {
            // Ignore history restrictions (e.g. sandboxed or file:// origins)
          }
        }
        showToast('Cleared shared URL query parameters (live edits preserved).', 'info', 3000);
        setStatus('Ready', 'ok');
      };
      brandHomeLink.addEventListener('click', goHome);
      brandHomeLink.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          goHome();
        }
      });
    }

    // Prevent interactive controls inside <summary> from toggling <details> accidentally
    document.querySelectorAll('.studio-card > summary .card-header-actions').forEach(actionsEl => {
      actionsEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest('button')) {
          e.preventDefault();
        }
      });
    });

    // Undo / Redo buttons & keyboard shortcuts
    const btnUndo = document.getElementById('btn-undo');
    const btnRedo = document.getElementById('btn-redo');
    if (btnUndo) btnUndo.addEventListener('click', performUndo);
    if (btnRedo) btnRedo.addEventListener('click', performRedo);

    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.metaKey || e.ctrlKey) && !inField) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          performUndo();
          return;
        }
        if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
          e.preventDefault();
          performRedo();
          return;
        }
      }
      if (!inField && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        fitCameraToModel();
      }
    });

    // Theme Toggle
    const btnTheme = document.getElementById('btn-theme-toggle');
    if (btnTheme) {
      btnTheme.addEventListener('click', () => {
        applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
      });
    }

    // Mobile View Switcher
    const studioLayout = document.getElementById('studio-layout');
    const btnMobile3D = document.getElementById('btn-mobile-view-3d');
    const btnMobileControls = document.getElementById('btn-mobile-view-controls');
    const setMobileTab = (view) => {
      if (!studioLayout) return;
      const show3D = view === '3d';
      studioLayout.classList.toggle('mobile-view-3d', show3D);
      studioLayout.classList.toggle('mobile-view-controls', !show3D);
      if (btnMobile3D) {
        btnMobile3D.classList.toggle('active', show3D);
        btnMobile3D.setAttribute('aria-selected', String(show3D));
      }
      if (btnMobileControls) {
        btnMobileControls.classList.toggle('active', !show3D);
        btnMobileControls.setAttribute('aria-selected', String(!show3D));
      }
      if (show3D) {
        requestAnimationFrame(() => onWindowResize());
      }
    };
    if (btnMobile3D) btnMobile3D.addEventListener('click', () => setMobileTab('3d'));
    if (btnMobileControls) btnMobileControls.addEventListener('click', () => setMobileTab('controls'));

    // Empty-state CTA & Loader Cancel
    const btnCancelLoad = document.getElementById('btn-cancel-font-load');
    if (btnCancelLoad) {
      btnCancelLoad.addEventListener('click', () => {
        activeFontRequestId++;
        if (activeFontAbortController) {
          const abortErr = typeof DOMException !== 'undefined'
            ? new DOMException('Cancelled by user', 'AbortError')
            : Object.assign(new Error('Cancelled by user'), { name: 'AbortError' });
          activeFontAbortController.abort(abortErr);
          activeFontAbortController = null;
        }
        hideLoader();
        setStatus('Import cancelled', 'warn');
        showToast('Font import cancelled.', 'warn', 2800);
        updateEmptyStateOverlay();
      });
    }
    const btnEmptyRetry = document.getElementById('btn-empty-retry');
    if (btnEmptyRetry) {
      btnEmptyRetry.addEventListener('click', () => {
        importFromDafontURL(params.dafontUrl || DEFAULT_PARAMS.dafontUrl, { autoFit: true });
      });
    }

    // daFont Custom URL Importer
    const dafontUrlInput = document.getElementById('dafont-url-input');
    const btnImportUrl = document.getElementById('btn-import-url');
    const triggerImport = () => {
      const urlInput = dafontUrlInput ? dafontUrlInput.value.trim() : '';
      if (!urlInput) {
        showToast('Please paste a valid daFont URL link (e.g. https://www.dafont.com/agile-sloth.font).', 'warn');
        setStatus('Invalid URL', 'warn');
        return;
      }
      importFromDafontURL(urlInput, { autoFit: true });
    };
    if (btnImportUrl) btnImportUrl.addEventListener('click', triggerImport);
    if (dafontUrlInput) {
      dafontUrlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          triggerImport();
        }
      });
      dafontUrlInput.addEventListener('paste', (e) => {
        const pasted = e.clipboardData?.getData('text') || '';
        if (pasted.toLowerCase().includes('dafont.com')) {
          setTimeout(() => triggerImport(), 0);
        }
      });
    }

    // --- PER-SECTION RESET HANDLERS (btn-reset-card-1..9) ---
    const btnResetCard1 = document.getElementById('btn-reset-card-1');
    if (btnResetCard1) {
      btnResetCard1.addEventListener('click', () => {
        const urlChanged = params.dafontUrl !== DEFAULT_PARAMS.dafontUrl || currentFontKey !== 'dafont';
        params.font = DEFAULT_PARAMS.font;
        params.dafontUrl = DEFAULT_PARAMS.dafontUrl;
        if (dafontUrlInput) dafontUrlInput.value = DEFAULT_PARAMS.dafontUrl;
        syncUIFromParams();
        if (urlChanged || !parsedFont) {
          importFromDafontURL(DEFAULT_PARAMS.dafontUrl, { autoFit: true, commitHistory: false });
        } else {
          update3DMesh();
        }
        commitUndoCheckpoint();
      });
    }

    const btnResetCard2 = document.getElementById('btn-reset-card-2');
    if (btnResetCard2) {
      btnResetCard2.addEventListener('click', () => {
        params.unit = DEFAULT_PARAMS.unit;
        syncUIFromParams();
        updateMeshStats(currentGroup);
        updateRuler();
        commitUndoCheckpoint();
      });
    }

    const bindCardReset = (btnId, keys, onReset = null, opts = {}) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.addEventListener('click', () => {
        keys.forEach(k => { params[k] = DEFAULT_PARAMS[k]; });
        if (onReset) onReset();
        syncUIFromParams();
        update3DMesh({ autoFit: Boolean(opts.autoFit) });
        commitUndoCheckpoint();
      });
    };

    bindCardReset('btn-reset-card-3', [
      'text', 'textAlign', 'lineSpacing',
      'fillMode',
      'textFrame', 'textFrameThick', 'textFramePad',
      'mirrorText'
    ]);

    bindCardReset('btn-reset-card-4', [
      'extrudeDepth', 'fontSize', 'textStretchY', 'letterSpacing', 'textThickness', 'textBevelAngle', 'textTopFillet'
    ], null, { autoFit: true });

    const forceEnableBaseplate = () => {
      if (params.baseplateEnabled) return;
      params.baseplateEnabled = true;
      const checkBase = document.getElementById('check-baseplate');
      if (checkBase) checkBase.checked = true;
      const baseBody = document.getElementById('baseplate-controls-body');
      if (baseBody) baseBody.hidden = false;
    };

    bindCardReset('btn-reset-card-5', [
      'baseplateEnabled', 'baseplateProfile', 'baseplateThickness', 'baseplatePadding', 'baseplateRadius'
    ]);

    bindCardReset('btn-reset-card-6', [
      'mountHoleEnabled', 'threadStandard', 'screwMajorDia', 'screwPitch', 'screwPitchUnit',
      'mountHoleOffset', 'mountHoleDepthRatio', 'screwCount', 'screwSpacingMode', 'screwSpacing'
    ]);

    bindCardReset('btn-reset-card-7', [
      'textColor', 'baseColor'
    ]);

    // Footer Reset All button (confirm if modified)
    const btnResetAll = document.getElementById('btn-reset-all');
    if (btnResetAll) {
      btnResetAll.addEventListener('click', () => {
        const isModified = !snapshotEquals(params, DEFAULT_PARAMS);
        if (isModified && typeof window.confirm === 'function') {
          if (!window.confirm('Reset all studio settings back to defaults?')) return;
        }
        const needFontReload = params.dafontUrl !== DEFAULT_PARAMS.dafontUrl || currentFontKey !== 'dafont';
        Object.assign(params, DEFAULT_PARAMS);
        syncUIFromParams();
        if (needFontReload || !parsedFont) {
          importFromDafontURL(DEFAULT_PARAMS.dafontUrl, { autoFit: true, commitHistory: false });
        } else {
          update3DMesh({ autoFit: true });
        }
        commitUndoCheckpoint();
        showToast('All settings reset to defaults.', 'info', 2500);
      });
    }

    // Text Input Listener (routed through requestMeshUpdate)
    const inputCustomText = document.getElementById('input-custom-text');
    if (inputCustomText) {
      inputCustomText.addEventListener('input', (e) => {
        params.text = e.target.value;
        syncDependentControlStates();
        updateCardSummaries();
        scheduleAddressBarSync();
        requestMeshUpdate();
      });
      inputCustomText.addEventListener('change', () => {
        update3DMesh();
        commitUndoCheckpoint();
      });
    }

    // Text Alignment Segmented Control
    const alignBtns = document.querySelectorAll('.align-seg-btn[data-align]');
    alignBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const targetBtn = e.currentTarget;
        alignBtns.forEach(b => {
          const isActive = b === targetBtn;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-pressed', String(isActive));
        });
        params.textAlign = targetBtn.getAttribute('data-align') || 'center';
        requestMeshUpdate({ fast: true });
        commitUndoCheckpoint();
      });
    });

    // Segmented Control (Embossed vs Engraved)
    const segBtns = document.querySelectorAll('.seg-btn[data-mode]');
    segBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const targetBtn = e.currentTarget;
        segBtns.forEach(b => {
          const isActive = b === targetBtn;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-pressed', String(isActive));
        });
        params.fillMode = targetBtn.getAttribute('data-mode') || 'embossed';

        if (params.fillMode === 'engraved') {
          forceEnableBaseplate();
        }
        syncDependentControlStates();
        updateCardSummaries();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    });

    // Measurement Unit Toggle (mm vs in)
    const unitBtns = document.querySelectorAll('.unit-seg-btn[data-unit]');
    unitBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const targetBtn = e.currentTarget;
        unitBtns.forEach(b => {
          const isActive = b === targetBtn;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-pressed', String(isActive));
        });
        params.unit = targetBtn.getAttribute('data-unit') || 'mm';
        syncUIFromParams();
        updateMeshStats(currentGroup);
        updateRuler();
        commitUndoCheckpoint();
      });
    });

    // Mirror Text Toggle
    const checkMirrorText = document.getElementById('check-mirror-text');
    if (checkMirrorText) {
      checkMirrorText.addEventListener('change', (e) => {
        params.mirrorText = e.target.checked;
        syncDependentControlStates();
        updateCardSummaries();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    }

    // Baseplate Corner Profile Dropdown & Toggle
    const selectBaseProfile = document.getElementById('select-baseplate-profile');
    if (selectBaseProfile) {
      selectBaseProfile.addEventListener('change', (e) => {
        params.baseplateProfile = e.target.value || 'fillet';
        syncDependentControlStates();
        updateCardSummaries();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    }

    const checkBaseplate = document.getElementById('check-baseplate');
    if (checkBaseplate) {
      checkBaseplate.addEventListener('change', (e) => {
        if (params.fillMode === 'engraved') {
          params.baseplateEnabled = true;
          checkBaseplate.checked = true;
          return;
        }
        params.baseplateEnabled = e.target.checked;
        if (!params.baseplateEnabled) {
          params.mountHoleEnabled = false;
          syncUIFromParams();
        } else {
          openCard('card-5');
          syncDependentControlStates();
        }
        updateCardSummaries();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    }

    // Screw Hole Controls
    const checkMounthole = document.getElementById('check-mounthole');
    if (checkMounthole) {
      checkMounthole.addEventListener('change', (e) => {
        params.mountHoleEnabled = e.target.checked;
        if (params.mountHoleEnabled) {
          forceEnableBaseplate();
          openCard('card-6');
        }
        syncDependentControlStates();
        updateCardSummaries();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    }

    const selectThreadStd = document.getElementById('select-thread-standard');
    if (selectThreadStd) {
      selectThreadStd.addEventListener('change', (e) => {
        const key = normalizeThreadStandard(e.target.value || '1/4-20');
        params.threadStandard = key;
        const spec = DEFAULT_THREAD_STANDARDS[key];
        if (spec && key !== 'custom') {
          params.screwMajorDia = spec.majorDia;
          params.screwPitch = spec.pitch;
          params.screwPitchUnit = /^m\d/.test(key) ? 'mm' : 'tpi';
          bindSliderValue('range-screw-dia', params.screwMajorDia, 'val-screw-dia', 'mm');
          syncScrewPitchControl();
        }
        updateScrewInfoHints();
        updateCardSummaries();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    }

    const pitchModeBtns = document.querySelectorAll('.pitch-mode-seg-btn[data-pitch-mode]');
    pitchModeBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const mode = e.currentTarget.getAttribute('data-pitch-mode') === 'mm' ? 'mm' : 'tpi';
        params.screwPitchUnit = mode;
        syncScrewPitchControl();
        updateCardSummaries();
        commitUndoCheckpoint();
      });
    });

    const pitchSlider = document.getElementById('range-screw-pitch');
    const pitchBadge = document.getElementById('val-screw-pitch');
    const switchThreadToCustom = () => {
      if (params.threadStandard !== 'custom') {
        params.threadStandard = 'custom';
        if (selectThreadStd) selectThreadStd.value = 'custom';
      }
    };
    if (pitchSlider) {
      pitchSlider.addEventListener('input', (e) => {
        const raw = parseFloat(e.target.value);
        if (!Number.isFinite(raw) || raw <= 0) return;
        params.screwPitch = params.screwPitchUnit === 'tpi'
          ? THREE.MathUtils.clamp(MM_PER_INCH / raw, 0.25, 10.0)
          : THREE.MathUtils.clamp(raw, 0.25, 10.0);
        switchThreadToCustom();
        syncScrewPitchControl();
        updateCardSummaries();
        scheduleAddressBarSync();
        requestMeshUpdate();
      });
      pitchSlider.addEventListener('change', () => {
        update3DMesh();
        commitUndoCheckpoint();
      });
    }
    if (pitchBadge) {
      attachInlineBadgeEditor(pitchBadge, {
        labelText: 'Thread Pitch / TPI',
        getUnitSuffix: () => (params.screwPitchUnit === 'tpi' ? 'TPI' : 'mm'),
        getDisplayValue: (rawVal) => Number(rawVal.toFixed(params.screwPitchUnit === 'tpi' ? 1 : 2)),
        parseCommit: (text) => {
          const parsed = parseFloat(String(text).trim());
          if (!Number.isFinite(parsed) || parsed <= 0) return { value: null, clamped: false };
          const isTpi = params.screwPitchUnit === 'tpi';
          const minVal = isTpi ? 2.54 : 0.25;
          const maxVal = isTpi ? 101.6 : 10.0;
          const clampedVal = THREE.MathUtils.clamp(parsed, minVal, maxVal);
          return {
            value: clampedVal,
            clamped: Math.abs(clampedVal - parsed) > 0.01,
            minLabel: isTpi ? `${minVal.toFixed(1)} TPI` : `${minVal.toFixed(2)} mm`,
            maxLabel: isTpi ? `${maxVal.toFixed(1)} TPI` : `${maxVal.toFixed(2)} mm`
          };
        },
        restoreDisplay: () => syncScrewPitchControl(),
        applyCommittedValue: (newVal) => {
          params.screwPitch = params.screwPitchUnit === 'tpi'
            ? THREE.MathUtils.clamp(MM_PER_INCH / Math.max(0.1, newVal), 0.25, 10.0)
            : THREE.MathUtils.clamp(newVal, 0.25, 10.0);
          switchThreadToCustom();
          syncScrewPitchControl();
          updateCardSummaries();
          update3DMesh();
          commitUndoCheckpoint();
        }
      });
    }

    const spacingModeBtns = document.querySelectorAll('.spacing-mode-seg-btn[data-spacing-mode]');
    spacingModeBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const mode = e.currentTarget.getAttribute('data-spacing-mode') === 'custom' ? 'custom' : 'auto';
        if (mode === 'custom' && params.screwSpacingMode !== 'custom' && lastScrewLayout.effectiveSpacing > 0) {
          params.screwSpacing = THREE.MathUtils.clamp(Number(lastScrewLayout.effectiveSpacing.toFixed(1)), 4, 500);
          bindSliderValue('range-screw-spacing', params.screwSpacing, 'val-screw-spacing', 'mm');
        }
        params.screwSpacingMode = mode;
        syncDependentControlStates();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    });

    const btnScrewViewBack = document.getElementById('btn-screw-view-back');
    if (btnScrewViewBack) {
      btnScrewViewBack.addEventListener('click', () => setCameraView('back'));
    }

    // Text Frame Dropdown
    const selectTextFrame = document.getElementById('select-text-frame');
    if (selectTextFrame) {
      selectTextFrame.addEventListener('change', (e) => {
        params.textFrame = e.target.value || 'none';
        syncDependentControlStates();
        requestMeshUpdate();
        commitUndoCheckpoint();
      });
    }

    // Slider Bindings (canonical mm bounds & dynamic in steps)
    bindSlider('range-line-spacing', 'val-line-spacing', (val) => { params.lineSpacing = val; }, 'x', false, { min: 0.8, max: 3.0, stepMm: 0.01, fastUpdate: true });
    bindSlider('range-extrude-depth', 'val-extrude-depth', (val) => {
      params.extrudeDepth = val;
      syncDependentControlStates();
      updateCardSummaries();
    }, 'mm', false, { min: 0.1, max: 200, minMm: 1, maxMm: 50, stepMm: 0.5, inStep: 0.05 });
    bindSlider('range-font-size', 'val-font-size', (val) => {
      params.fontSize = val;
      updateCardSummaries();
    }, 'mm', false, { min: 1, max: 500, minMm: 5, maxMm: 200, stepMm: 1, inStep: 0.1, autoFit: true });
    bindSlider('range-text-stretch-y', 'val-text-stretch-y', (val) => {
      params.textStretchY = val;
      updateCardSummaries();
    }, '%', false, { integer: true, min: 25, max: 500, minMm: 50, maxMm: 250, stepMm: 5, autoFit: true });
    bindSlider('range-text-bevel', 'val-text-bevel', (val) => { params.textBevelAngle = val; }, '°', true, { min: -35, max: 45, minMm: -15, maxMm: 30, stepMm: 0.5 });
    bindSlider('range-text-fillet', 'val-text-fillet', (val) => { params.textTopFillet = val; }, 'mm', false, { min: 0, max: 20, minMm: 0, maxMm: 5, stepMm: 0.2, inStep: 0.01 });
    bindSlider('range-letter-spacing', 'val-letter-spacing', (val) => { params.letterSpacing = val; }, 'mm', true, { min: -20, max: 100, minMm: -5, maxMm: 15, stepMm: 0.5, inStep: 0.02 });
    bindSlider('range-text-thickness', 'val-text-thickness', (val) => { params.textThickness = val; }, 'mm', true, { min: -5, max: 10, minMm: -1, maxMm: 3, stepMm: 0.02, inStep: 0.001 });
    bindSlider('range-frame-thick', 'val-frame-thick', (val) => { params.textFrameThick = val; }, 'mm', false, { min: 0.2, max: 50, minMm: 0.5, maxMm: 8, stepMm: 0.5, inStep: 0.02 });
    bindSlider('range-frame-pad', 'val-frame-pad', (val) => { params.textFramePad = val; }, 'mm', false, { min: 0, max: 100, minMm: 1, maxMm: 15, stepMm: 0.5, inStep: 0.05 });
    bindSlider('range-base-thick', 'val-base-thick', (val) => {
      params.baseplateThickness = val;
      syncDependentControlStates();
      updateCardSummaries();
      return params.baseplateThickness;
    }, 'mm', false, { min: 0.2, max: 100, minMm: 0.5, maxMm: 25, stepMm: 0.5, inStep: 0.02 });
    bindSlider('range-base-pad', 'val-base-pad', (val) => { params.baseplatePadding = val; }, 'mm', false, { min: 0, max: 100, minMm: 1, maxMm: 30, stepMm: 0.5, inStep: 0.05 });
    bindSlider('range-base-radius', 'val-base-radius', (val) => { params.baseplateRadius = val; }, 'mm', false, { min: 0, max: 100, minMm: 0, maxMm: 40, stepMm: 0.5, inStep: 0.05 });
    bindSlider('range-screw-dia', 'val-screw-dia', (val) => {
      params.screwMajorDia = val;
      switchThreadToCustom();
      updateScrewInfoHints();
      updateCardSummaries();
    }, 'mm', false, { min: 1.5, max: 50, minMm: 1.5, maxMm: 25.0, stepMm: 0.05, inStep: 0.005 });
    bindSlider('range-screw-offset', 'val-screw-offset', (val) => {
      params.mountHoleOffset = val;
      updateScrewInfoHints();
    }, '%', true, { min: -10, max: 25, minMm: -5, maxMm: 15, stepMm: 0.5 });
    bindSlider('range-screw-depth-ratio', 'val-screw-depth-ratio', (val) => {
      params.mountHoleDepthRatio = THREE.MathUtils.clamp(val / 100, 0.25, 1.0);
      updateScrewInfoHints();
    }, '%', false, { integer: true, min: 25, max: 100, stepMm: 5 });
    bindSlider('range-screw-count', 'val-screw-count', (val) => {
      params.screwCount = THREE.MathUtils.clamp(Math.round(val), 1, 6);
      syncDependentControlStates();
      updateCardSummaries();
    }, '', false, { integer: true, min: 1, max: 6, stepMm: 1 });
    bindSlider('range-screw-spacing', 'val-screw-spacing', (val) => {
      params.screwSpacing = val;
      params.screwSpacingMode = 'custom';
      syncDependentControlStates();
    }, 'mm', false, { min: 4, max: 500, minMm: 8, maxMm: 200, stepMm: 1, inStep: 0.05 });

    // Color Pickers
    function updateSceneMaterialColor(type, hexColor) {
      if (activeMaterials[type]) {
        activeMaterials[type].color.set(hexColor);
      }
      if (type === 'text' && activeMaterials.inlayText) {
        activeMaterials.inlayText.color.set(hexColor);
      }
      updateCardSummaries();
      requestRender();
    }

    const bindColorInput = (id, paramKey, matKey) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', (e) => {
        params[paramKey] = e.target.value;
        updateSceneMaterialColor(matKey, params[paramKey]);
        scheduleAddressBarSync();
      });
      el.addEventListener('change', () => commitUndoCheckpoint());
    };
    bindColorInput('color-text', 'textColor', 'text');
    bindColorInput('color-base', 'baseColor', 'base');

    // Toolbar Camera & Display Controls
    const camBindings = [
      ['tool-cam-front', 'front'],
      ['tool-cam-back', 'back'],
      ['tool-cam-top', 'top'],
      ['tool-cam-side', 'side'],
      ['tool-reset-cam', 'iso']
    ];
    camBindings.forEach(([id, mode]) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', () => setCameraView(mode));
    });

    const btnCamFit = document.getElementById('tool-cam-fit');
    if (btnCamFit) btnCamFit.addEventListener('click', fitCameraToModel);

    const btnToggleRuler = document.getElementById('tool-toggle-ruler');
    if (btnToggleRuler) {
      btnToggleRuler.setAttribute('aria-pressed', String(isRulerVisible));
      btnToggleRuler.addEventListener('click', () => {
        isRulerVisible = !isRulerVisible;
        if (rulerGroup) rulerGroup.visible = isRulerVisible;
        btnToggleRuler.classList.toggle('active', isRulerVisible);
        btnToggleRuler.setAttribute('aria-pressed', String(isRulerVisible));
        if (isRulerVisible) updateRuler();
        requestRender();
      });
    }

    const btnToggleXray = document.getElementById('tool-toggle-xray');
    if (btnToggleXray) {
      btnToggleXray.setAttribute('aria-pressed', String(isXrayBaseplate));
      btnToggleXray.addEventListener('click', () => {
        isXrayBaseplate = !isXrayBaseplate;
        btnToggleXray.classList.toggle('active', isXrayBaseplate);
        btnToggleXray.setAttribute('aria-pressed', String(isXrayBaseplate));
        applyViewportMaterialModes();
        requestRender();
      });
    }

    const btnToggleWire = document.getElementById('tool-toggle-wireframe');
    if (btnToggleWire) {
      btnToggleWire.setAttribute('aria-pressed', String(isWireframe));
      btnToggleWire.addEventListener('click', () => {
        isWireframe = !isWireframe;
        btnToggleWire.classList.toggle('active', isWireframe);
        btnToggleWire.setAttribute('aria-pressed', String(isWireframe));
        applyViewportMaterialModes();
        requestRender();
      });
    }

    const btnToggleShadow = document.getElementById('tool-toggle-shadow');
    if (btnToggleShadow) {
      btnToggleShadow.setAttribute('aria-pressed', String(isLightingMode));
      btnToggleShadow.addEventListener('click', () => {
        isLightingMode = !isLightingMode;
        if (dirLight1) dirLight1.intensity = isLightingMode ? 0.85 : 0.22;
        if (ambientLight) ambientLight.intensity = isLightingMode ? 0.72 : 1.2;
        btnToggleShadow.classList.toggle('active', isLightingMode);
        btnToggleShadow.setAttribute('aria-pressed', String(isLightingMode));
        requestRender();
      });
    }

    // Footer Share Link Button
    const btnShare = document.getElementById('btn-share-link');
    const handleShare = () => {
      syncAddressBarNow();
      const shareUrl = generateShareableURL();

      const setCopySuccess = () => {
        setStatus('Link copied!', 'ok');
        showToast('Shareable link copied to clipboard.', 'ok');
        if (btnShare) {
          const spanEl = btnShare.querySelector('span') || btnShare;
          if (!btnShare.dataset.origLabel) {
            btnShare.dataset.origLabel = spanEl.textContent;
          }
          if (btnShare._copyTimer) clearTimeout(btnShare._copyTimer);
          spanEl.textContent = 'Copied!';
          btnShare._copyTimer = setTimeout(() => {
            spanEl.textContent = btnShare.dataset.origLabel;
            btnShare._copyTimer = null;
          }, 2000);
        }
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareUrl).then(setCopySuccess).catch(() => {
          fallbackCopyTextToClipboard(shareUrl);
          setCopySuccess();
        });
      } else {
        fallbackCopyTextToClipboard(shareUrl);
        setCopySuccess();
      }
    };

    function fallbackCopyTextToClipboard(text) {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.className = 'sr-clipboard-helper';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand('copy');
      } catch {
        // Ignore
      }
      document.body.removeChild(textArea);
    }

    if (btnShare) btnShare.addEventListener('click', handleShare);

    // Export Action Button
    const btnExport = document.getElementById('btn-export-stl');
    if (btnExport) btnExport.addEventListener('click', exportSTL);
  }

  function openCard(cardId) {
    const el = document.getElementById(cardId);
    if (el && el.tagName === 'DETAILS') {
      el.open = true;
    }
  }

  function applyViewportMaterialModes() {
    if (activeMaterials.base) {
      activeMaterials.base.transparent = isXrayBaseplate;
      activeMaterials.base.opacity = isXrayBaseplate ? 0.35 : 1.0;
      activeMaterials.base.depthWrite = !isXrayBaseplate;
      activeMaterials.base.wireframe = isWireframe;
      activeMaterials.base.needsUpdate = true;
    }
    ['text', 'inlayText', 'thread'].forEach(key => {
      if (activeMaterials[key]) {
        activeMaterials[key].wireframe = isWireframe;
        activeMaterials[key].needsUpdate = true;
      }
    });
  }

  let updateMeshFrameId = null;
  let updateMeshDebounceTimer = null;
  let pendingMeshAutoFit = false;

  function isHeavyRenderMode() {
    return Math.abs(params.textThickness) > 0.001 ||
      params.textTopFillet > 0.001 ||
      params.fillMode === 'engraved' ||
      (params.text || '').length > 16;
  }

  function requestMeshUpdate(options = {}) {
    if (options.autoFit) {
      pendingMeshAutoFit = true;
    }
    const fast = Boolean(options.fast);
    const elapsed = performance.now() - lastMeshUpdateMs;

    if (fast || !isHeavyRenderMode() || elapsed >= 32) {
      if (updateMeshDebounceTimer !== null) {
        clearTimeout(updateMeshDebounceTimer);
        updateMeshDebounceTimer = null;
      }
      if (updateMeshFrameId === null) {
        updateMeshFrameId = requestAnimationFrame(() => {
          updateMeshFrameId = null;
          const shouldAutoFit = pendingMeshAutoFit;
          pendingMeshAutoFit = false;
          update3DMesh({ autoFit: shouldAutoFit });
        });
      }
      return;
    }

    // Keep one non-resetting trailing timer (~30 fps smooth updates while dragging)
    if (updateMeshFrameId === null && updateMeshDebounceTimer === null) {
      const waitMs = Math.max(1, 32 - elapsed);
      updateMeshDebounceTimer = setTimeout(() => {
        updateMeshDebounceTimer = null;
        if (updateMeshFrameId === null) {
          updateMeshFrameId = requestAnimationFrame(() => {
            updateMeshFrameId = null;
            const shouldAutoFit = pendingMeshAutoFit;
            pendingMeshAutoFit = false;
            update3DMesh({ autoFit: shouldAutoFit });
          });
        }
      }, waitMs);
    }
  }

  function formatCurrentBadgeText(value, unit = '', showSign = false) {
    return formatBadgeText(value, unit, showSign, params.unit);
  }

  /**
   * Non-nested accessible inline badge editor: hides badge trigger <button>,
   * inserts sibling input + unit suffix, restores focus on Enter/Escape, and toasts on clamp.
   */
  function attachInlineBadgeEditor(badge, { labelText = '', unitSuffix = '', getUnitSuffix, getDisplayValue, parseCommit, restoreDisplay, applyCommittedValue }) {
    if (!badge) return;
    badge.title = 'Click or press Enter to enter custom value';
    if (labelText) {
      badge.setAttribute('aria-label', `Edit ${labelText} value`);
    }

    const openEditor = () => {
      const parent = badge.parentNode;
      if (!parent || parent.querySelector('.badge-editor-wrap')) return;

      const currentRaw = parseFloat(badge.dataset.rawValue ?? '0');
      const wrap = document.createElement('span');
      wrap.className = 'badge-editor-wrap';

      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.className = 'badge-inline-input';
      input.value = String(getDisplayValue(currentRaw));
      if (labelText) input.setAttribute('aria-label', labelText);

      const suffixText = typeof getUnitSuffix === 'function' ? getUnitSuffix() : unitSuffix;
      const suffixSpan = document.createElement('span');
      suffixSpan.className = 'badge-unit-suffix';
      suffixSpan.textContent = suffixText;

      wrap.appendChild(input);
      if (suffixText) wrap.appendChild(suffixSpan);

      badge.hidden = true;
      parent.insertBefore(wrap, badge.nextSibling);
      input.focus();
      input.select();

      let finished = false;
      const finishEdit = (apply, restoreFocus = false) => {
        if (finished) return;
        finished = true;
        wrap.remove();
        badge.hidden = false;

        if (!apply) {
          restoreDisplay(currentRaw);
          if (restoreFocus) badge.focus();
          return;
        }
        const res = parseCommit(input.value);
        if (!res || res.value === null) {
          restoreDisplay(currentRaw);
          if (restoreFocus) badge.focus();
          return;
        }
        if (res.clamped) {
          showToast(
            `${labelText || 'Value'} clamped to valid range (${res.minLabel} to ${res.maxLabel}).`,
            'warn',
            3200
          );
        }
        applyCommittedValue(res.value);
        if (restoreFocus) badge.focus();
      };

      input.addEventListener('click', (ev) => ev.stopPropagation());
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          finishEdit(true, true);
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          finishEdit(false, true);
        }
      });
      input.addEventListener('blur', () => finishEdit(true, false));
    };

    badge.addEventListener('click', openEditor);
  }

  function syncSliderRangeForUnit(slider, cfg, rawValue) {
    if (!slider || !cfg) return;
    if (cfg.unit === 'mm' && params.unit === 'in') {
      const stepIn = cfg.inStep || 0.05;
      const minInRaw = cfg.minMm / MM_PER_INCH;
      const maxInRaw = cfg.maxMm / MM_PER_INCH;
      const minAligned = cfg.minMm === 0
        ? 0
        : (cfg.minMm < 0
          ? Math.floor(minInRaw / stepIn) * stepIn
          : Math.ceil((minInRaw - 1e-9) / stepIn) * stepIn);
      const maxAligned = Math.max(minAligned + stepIn, Math.ceil((maxInRaw - 1e-9) / stepIn) * stepIn);
      const valIn = rawValue / MM_PER_INCH;
      slider.min = String(Number(Math.min(minAligned, valIn).toFixed(4)));
      slider.max = String(Number(Math.max(maxAligned, valIn).toFixed(4)));
      slider.step = String(stepIn);
      slider.value = String(Number(valIn.toFixed(4)));
    } else {
      slider.min = String(Math.min(cfg.minMm, rawValue));
      slider.max = String(Math.max(cfg.maxMm, rawValue));
      slider.step = String(cfg.stepMm);
      slider.value = String(rawValue);
    }
  }

  function bindSlider(id, badgeId, updateParam, unit = '', showSign = false, opts = {}) {
    const slider = document.getElementById(id);
    const badge = document.getElementById(badgeId);
    const isInteger = Boolean(opts.integer);

    let cfg = null;
    if (slider) {
      const htmlMin = slider.min !== '' ? parseFloat(slider.min) : 0;
      const htmlMax = slider.max !== '' ? parseFloat(slider.max) : 100;
      const htmlStep = slider.step !== '' ? parseFloat(slider.step) : 1;
      cfg = {
        unit,
        showSign,
        integer: isInteger,
        min: opts.min,
        max: opts.max,
        minMm: opts.minMm !== undefined ? opts.minMm : htmlMin,
        maxMm: opts.maxMm !== undefined ? opts.maxMm : htmlMax,
        stepMm: opts.stepMm !== undefined ? opts.stepMm : htmlStep,
        inStep: opts.inStep || (htmlStep <= 0.1 ? 0.005 : (htmlStep <= 0.5 ? 0.02 : 0.05))
      };
      sliderRegistry.set(id, cfg);
    }

    if (slider && badge) {
      if (!badge.dataset.rawValue) {
        badge.dataset.rawValue = slider.value;
      }
      const labelEl = document.querySelector(`label[for="${id}"]`);
      const labelText = labelEl ? labelEl.textContent.trim() : '';

      attachInlineBadgeEditor(badge, {
        labelText,
        getUnitSuffix: () => {
          if (unit === 'mm') return params.unit === 'in' ? 'in' : 'mm';
          return unit;
        },
        getDisplayValue: (rawVal) => {
          if (isInteger) return Math.round(rawVal);
          if (unit === 'mm' && params.unit === 'in') {
            const inVal = rawVal / MM_PER_INCH;
            const decimals = (Math.abs(inVal) > 0 && Math.abs(inVal) < 1.0) ? 3 : 2;
            return Number(inVal.toFixed(decimals));
          }
          return Number(rawVal.toFixed(2));
        },
        parseCommit: (text) => {
          const effUnit = (unit === 'mm') ? params.unit : 'mm';
          const minVal = opts.min !== undefined ? opts.min : cfg.minMm;
          const maxVal = opts.max !== undefined ? opts.max : cfg.maxMm;
          const rawNum = parseFloat(String(text).trim());
          if (!Number.isFinite(rawNum)) return { value: null, clamped: false };
          const rawMm = effUnit === 'in' ? rawNum * MM_PER_INCH : rawNum;
          const parsed = parseUnitInputValue(text, effUnit, minVal, maxVal);
          if (parsed === null) return { value: null, clamped: false };
          const finalVal = isInteger ? Math.round(parsed) : parsed;
          const clamped = Math.abs(finalVal - rawMm) > 0.01;
          return {
            value: finalVal,
            clamped,
            minLabel: formatCurrentBadgeText(minVal, unit, showSign),
            maxLabel: formatCurrentBadgeText(maxVal, unit, showSign)
          };
        },
        restoreDisplay: (rawVal) => {
          badge.dataset.rawValue = String(rawVal);
          badge.textContent = formatCurrentBadgeText(rawVal, unit, showSign);
        },
        applyCommittedValue: (newVal) => {
          const val = isInteger ? Math.round(newVal) : newVal;
          const maybeAdjusted = updateParam(val);
          const finalVal = (typeof maybeAdjusted === 'number' && Number.isFinite(maybeAdjusted)) ? maybeAdjusted : val;
          syncSliderRangeForUnit(slider, cfg, finalVal);
          badge.dataset.rawValue = String(finalVal);
          badge.textContent = formatCurrentBadgeText(finalVal, unit, showSign);
          update3DMesh({ autoFit: Boolean(opts.autoFit) });
          commitUndoCheckpoint();
        }
      });
    }

    if (slider) {
      slider.addEventListener('input', (e) => {
        const raw = parseFloat(e.target.value);
        const valMm = (unit === 'mm' && params.unit === 'in')
          ? Number((raw * MM_PER_INCH).toFixed(4))
          : (isInteger ? Math.round(raw) : raw);
        const maybeAdjusted = updateParam(valMm);
        const finalVal = (typeof maybeAdjusted === 'number' && Number.isFinite(maybeAdjusted)) ? maybeAdjusted : valMm;
        if (finalVal !== valMm) {
          syncSliderRangeForUnit(slider, cfg, finalVal);
        }
        if (badge) {
          badge.dataset.rawValue = String(finalVal);
          badge.textContent = formatCurrentBadgeText(finalVal, unit, showSign);
        }
        scheduleAddressBarSync();
        requestMeshUpdate({ fast: Boolean(opts.fastUpdate), autoFit: Boolean(opts.autoFit) });
      });
      slider.addEventListener('change', () => {
        update3DMesh({ autoFit: Boolean(opts.autoFit) });
        commitUndoCheckpoint();
      });
    }
  }

  function bindSliderValue(sliderId, value, badgeId, unit = '', showSign = false) {
    const slider = document.getElementById(sliderId);
    const badge = document.getElementById(badgeId);
    const cfg = sliderRegistry.get(sliderId);
    if (slider && cfg) {
      syncSliderRangeForUnit(slider, cfg, value);
    } else if (slider) {
      slider.value = value;
    }
    if (badge) {
      badge.dataset.rawValue = String(value);
      badge.title = 'Click or press Enter to enter custom value';
      badge.textContent = formatCurrentBadgeText(value, unit, showSign);
    }
  }

  // Import font via Cloudflare Worker API with rich error context
  async function importFromDafontURL(userInput, options = {}) {
    const { autoFit = false, syncUrl = true, commitHistory = true } = options;
    const parsed = parseDafontUrl(userInput);
    if (!parsed) {
      showToast('Please paste a valid daFont URL link (e.g. https://www.dafont.com/agile-sloth.font).', 'error');
      setStatus('Invalid URL', 'error');
      return;
    }

    if (activeFontAbortController) {
      activeFontAbortController.abort();
    }
    const controller = new AbortController();
    activeFontAbortController = controller;
    const requestId = ++activeFontRequestId;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('Request timed out after 20s'));
    }, 20000);

    const { displayName, normalizedUrl, targetUrls } = parsed;
    showLoader(`Fetching ${displayName}...`);

    try {
      const cleanWorker = (window.CUSTOM_PROXY_URL || DEFAULT_PROXY_URL).trim().replace(/\/+$/, '');
      const candidates = targetUrls.map(target => `${cleanWorker}?url=${encodeURIComponent(target)}`);

      let arrayBuffer = null;
      let pkgKind = null;
      let lastError = null;

      for (const workerUrl of candidates) {
        if (controller.signal.aborted) break;
        try {
          const res = await fetch(workerUrl, { signal: controller.signal });
          if (!res) {
            lastError = new Error('Empty response from font proxy.');
            continue;
          }
          if (!res.ok) {
            let bodySnippet = '';
            try {
              const txt = await res.text();
              bodySnippet = txt ? ` (${txt.replace(/\s+/g, ' ').trim().slice(0, 100)})` : '';
            } catch {
              // Ignore body read error
            }
            lastError = new Error(`HTTP ${res.status} ${res.statusText || ''}${bodySnippet}`.trim());
            continue;
          }
          const buf = await res.arrayBuffer();
          if (timedOut) throw new Error('Request timed out after 20s');
          if (requestId !== activeFontRequestId || controller.signal.aborted) return;
          const detected = detectPackageMagic(buf);
          if (detected) {
            arrayBuffer = buf;
            pkgKind = detected;
            break;
          }
          let previewText = '';
          try {
            previewText = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 120)).trim();
          } catch {
            previewText = '';
          }
          const isHtml = /<!doctype|<html/i.test(previewText);
          lastError = new Error(
            isHtml
              ? 'Proxy returned an HTML page instead of a font file.'
              : 'Downloaded payload did not match TTF, OTF, WOFF, or ZIP font headers.'
          );
        } catch (err) {
          if (controller.signal.aborted || err?.name === 'AbortError') {
            throw timedOut ? new Error('Request timed out after 20s') : err;
          }
          lastError = err;
        }
      }

      if (timedOut) throw new Error('Request timed out after 20s');
      if (requestId !== activeFontRequestId || controller.signal.aborted) return;

      if (!arrayBuffer || !pkgKind) {
        throw lastError || new Error('Cloudflare Worker proxy could not retrieve font package.');
      }

      showLoader('Parsing font glyphs...');

      let nextFont = null;
      if (pkgKind === 'font') {
        nextFont = opentype.parse(arrayBuffer);
      } else {
        const zip = await JSZip.loadAsync(arrayBuffer);
        const fontZipFiles = selectFontFilesFromZip(zip);
        if (fontZipFiles.length === 0) {
          throw new Error('No .ttf, .otf, or .woff file found inside ZIP package.');
        }

        let parseErr = null;
        for (const fontZipFile of fontZipFiles) {
          try {
            const fontBuffer = await fontZipFile.async('arraybuffer');
            const candidateFont = opentype.parse(fontBuffer);
            if (candidateFont && typeof candidateFont.forEachGlyph === 'function') {
              nextFont = candidateFont;
              break;
            }
          } catch (err) {
            parseErr = err;
          }
        }
        if (!nextFont) {
          throw parseErr || new Error('Could not parse font file inside ZIP package.');
        }
      }

      if (timedOut) throw new Error('Request timed out after 20s');
      if (requestId !== activeFontRequestId || controller.signal.aborted) return;

      parsedFont = nextFont;
      parsedFontId++;
      rawLinesCache = { key: '', data: null };
      fontName = displayName;
      currentFontKey = 'dafont';
      params.font = 'dafont';
      params.dafontUrl = normalizedUrl;

      const dafontUrlInput = document.getElementById('dafont-url-input');
      if (dafontUrlInput) dafontUrlInput.value = normalizedUrl;

      hideLoader();
      updateEmptyStateOverlay();
      syncDependentControlStates();
      updateCardSummaries();
      if (commitHistory) {
        commitUndoCheckpoint();
      } else if (syncUrl) {
        syncAddressBarNow();
      }
      setStatus(`Imported: ${displayName}`, 'ok');
      update3DMesh({ autoFit });
    } catch (err) {
      if (!timedOut && (requestId !== activeFontRequestId || controller.signal.aborted || err?.name === 'AbortError')) return;
      if (requestId !== activeFontRequestId) return;
      const errorMsg = timedOut ? 'Request timed out after 20s' : (err?.message || String(err));
      console.error('daFont import error via Worker API:', err);
      hideLoader();
      setStatus('Import failed', 'error');
      showToast(`Could not import "${displayName}": ${errorMsg}`, 'error', 6500);
      updateEmptyStateOverlay(`Could not import "${displayName}": ${errorMsg}`);
    } finally {
      clearTimeout(timeoutId);
      if (activeFontAbortController === controller) {
        activeFontAbortController = null;
      }
    }
  }

  function computeFitDistance(size, aspect, fovDeg) {
    const vFov = THREE.MathUtils.degToRad(fovDeg);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.3, aspect));
    const maxW = Math.max(10, size.x);
    const maxH = Math.max(10, size.y);
    const maxD = Math.max(2, size.z);
    const distV = (maxH * 0.5) / Math.tan(vFov * 0.5);
    const distH = (maxW * 0.5) / Math.tan(hFov * 0.5);
    return Math.max(20, Math.max(distV, distH) * 1.42 + maxD * 1.2);
  }

  function getModelBoundingBox() {
    if (!currentGroup || currentGroup.children.length === 0) return null;
    const box = new THREE.Box3();
    currentGroup.traverse(ch => {
      if (ch.isMesh && !ch.userData?.isSeamOverlay) {
        let inAlign = false;
        let p = ch;
        while (p) {
          if (p.userData?.isAlignmentHardware) { inAlign = true; break; }
          p = p.parent;
        }
        if (!inAlign) {
          box.expandByObject(ch);
        }
      }
    });
    return box.isEmpty() ? null : box;
  }

  function setCameraView(viewMode = 'iso') {
    if (!camera || !controls) return;
    const box = getModelBoundingBox();
    const size = box ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(100, 40, 10);
    const center = box ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0, 0);
    const dist = computeFitDistance(size, camera.aspect || 1.6, camera.fov || 45);
    const radius = Math.max(10, size.length() * 0.5);

    camera.up.set(0, 0, 1);
    camera.far = Math.max(2500, dist * 12);
    camera.updateProjectionMatrix();
    controls.minDistance = Math.max(5, radius * 0.18);
    controls.maxDistance = Math.max(1800, dist * 6);

    if (viewMode === 'front') {
      camera.position.set(center.x, center.y - dist * 0.04, center.z + dist);
    } else if (viewMode === 'back') {
      camera.position.set(center.x, center.y - dist * 0.04, center.z - dist);
    } else if (viewMode === 'top') {
      camera.position.set(center.x, center.y + dist * 0.92, center.z + dist * 0.32);
    } else if (viewMode === 'side') {
      camera.position.set(center.x + dist * 0.95, center.y - dist * 0.05, center.z + dist * 0.25);
    } else {
      // True 3/4 isometric perspective (X != 0)
      camera.position.set(center.x + dist * 0.46, center.y - dist * 0.72, center.z + dist * 0.56);
    }
    controls.target.copy(center);
    camera.lookAt(center);
    controls.update();
    updateCameraOrientationHUD();
    requestRender();
  }

  function fitCameraToModel() {
    if (!camera || !controls) return;
    const box = getModelBoundingBox();
    if (!box) {
      setCameraView('iso');
      return;
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const dist = computeFitDistance(size, camera.aspect || 1.6, camera.fov || 45);
    const radius = Math.max(10, size.length() * 0.5);

    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-4) {
      dir.set(0.46, -0.72, 0.56);
    }
    dir.normalize();

    camera.far = Math.max(2500, dist * 12);
    camera.updateProjectionMatrix();
    controls.minDistance = Math.max(5, radius * 0.18);
    controls.maxDistance = Math.max(1800, dist * 6);
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    controls.update();
    updateCameraOrientationHUD();
    requestRender();
  }

  function clearActiveMaterials() {
    Object.keys(activeMaterials).forEach(key => {
      if (activeMaterials[key]) {
        activeMaterials[key].dispose();
        activeMaterials[key] = null;
      }
    });
  }

  function handleEmptyMesh() {
    if (currentGroup) {
      scene.remove(currentGroup);
      disposeGroup(currentGroup);
      currentGroup = null;
    }
    clearActiveMaterials();
    updateMeshStats(null);
    updatePieceExportUI();
    requestRender();
  }

  function getCachedLetterGroups() {
    const scaleY = Math.max(0.1, (Number(params.textStretchY) || 100) / 100);
    const rawKey = [
      parsedFontId,
      params.text,
      params.fontSize,
      params.textStretchY,
      params.letterSpacing,
      params.textThickness
    ].join('|');

    if (rawLinesCache.key !== rawKey || !rawLinesCache.data) {
      rawLinesCache = {
        key: rawKey,
        data: extractRawLinesFromFont(
          parsedFont,
          params.text,
          params.fontSize,
          params.letterSpacing,
          params.textThickness,
          false,
          scaleY
        )
      };
    }

    return layoutRawLinesToGroups(
      rawLinesCache.data,
      params.fontSize,
      params.textAlign,
      params.lineSpacing,
      scaleY
    );
  }

  // Update 3D Text Geometry
  function update3DMesh(options = {}) {
    lastMeshUpdateMs = performance.now();
    const autoFit = Boolean(options.autoFit || pendingMeshAutoFit);
    pendingMeshAutoFit = false;
    if (updateMeshFrameId !== null) {
      cancelAnimationFrame(updateMeshFrameId);
      updateMeshFrameId = null;
    }
    if (updateMeshDebounceTimer !== null) {
      clearTimeout(updateMeshDebounceTimer);
      updateMeshDebounceTimer = null;
    }
    if (!scene || !parsedFont) return;

    if (!params.text || !params.text.trim()) {
      handleEmptyMesh();
      return;
    }

    if (currentGroup) {
      scene.remove(currentGroup);
      disposeGroup(currentGroup);
      currentGroup = null;
    }
    clearActiveMaterials();

    const isEngraved = (params.fillMode === 'engraved');
    if (isEngraved) {
      params.baseplateEnabled = true;
    }

    const cachedLetterGroups = getCachedLetterGroups();
    if (!cachedLetterGroups || cachedLetterGroups.length === 0) {
      handleEmptyMesh();
      return;
    }

    const rawShapes = cachedLetterGroups.flatMap(g => g.shapes);
    const box = new THREE.Box2();
    rawShapes.forEach(s => {
      box.union(new THREE.Box2().setFromPoints(s.getPoints(12)));
    });
    const { x: centerX, y: centerY } = box.getCenter(new THREE.Vector2());
    const { x: textWidth, y: textHeight } = box.getSize(new THREE.Vector2());
    let shapes = rawShapes.map(s => translateShape2D(s, -centerX, -centerY));
    if (params.mirrorText) {
      shapes = shapes.map(s => mirrorShape2DX(s));
    }

    currentGroup = new THREE.Group();
    lastScrewLayout = { positions: [], effectiveSpacing: 0, minSpacing: 9.4, maxSpacing: 0, warning: '' };

    const totalBaseDepth = params.baseplateThickness;
    const baseCurveSegments = params.mountHoleEnabled ? 32 : 12;

    const baseMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(params.baseColor),
      roughness: 0.4,
      metalness: 0.1
    });

    const textMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(params.textColor),
      roughness: 0.3,
      metalness: 0.2
    });

    const inlayTextMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(params.textColor),
      roughness: 0.3,
      metalness: 0.2,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });

    const threadMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f59e0b'),
      roughness: 0.35,
      metalness: 0.45
    });

    activeMaterials.text = textMaterial;
    activeMaterials.inlayText = inlayTextMaterial;
    activeMaterials.base = baseMaterial;
    activeMaterials.thread = threadMaterial;
    applyViewportMaterialModes();

    const activeThreadStandards = buildThreadStandardsMap();
    const activeThreadSpec = resolveThreadSpec(params.threadStandard, activeThreadStandards);
    const activeScrewOffsetMm = computeScrewOffsetMm(activeThreadSpec.majorDia, params.mountHoleOffset);
    const activeScrewMajorDia = Math.max(1.0, activeThreadSpec.majorDia + activeScrewOffsetMm);
    const screwOuterR = (activeScrewMajorDia / 2) + 1.0;
    const effectiveScrewDepthRatio = getEffectiveScrewDepthRatio(params.fillMode, params.mountHoleDepthRatio);

    const { effectiveWidth, effectiveHeight } = getEffectiveTextBounds(textWidth, textHeight, params.textFrame, params.textFrameThick, params.textFramePad);
    const pad = params.baseplatePadding;
    const innerBaseWidth = effectiveWidth + (pad * 2);
    const innerBaseHeight = effectiveHeight + (pad * 2);
    const hw = innerBaseWidth / 2;
    const hh = innerBaseHeight / 2;
    const rad = Math.min(params.baseplateRadius, Math.min(hw, hh));
    const recessDepth = isEngraved ? Math.min(params.extrudeDepth, totalBaseDepth * 0.7) : 0;
    const floorThickness = isEngraved ? Math.max(0.2, totalBaseDepth - recessDepth) : totalBaseDepth;
    const textExtrudeSteps = params.textTopFillet > 0 ? 10 : 1;

    const screwLayout = (params.baseplateEnabled && params.mountHoleEnabled)
      ? getScrewHolePositions(
          innerBaseWidth,
          innerBaseHeight,
          params.screwCount,
          screwOuterR,
          params.screwSpacingMode,
          params.screwSpacing,
          {},
          params.unit
        )
      : { positions: [], effectiveSpacing: 0, minSpacing: 0, maxSpacing: 0, warning: '' };
    if (params.baseplateEnabled && params.mountHoleEnabled) {
      lastScrewLayout = screwLayout;
    }

    const applyScrewHoles = (targetShape, targetGroup, screwPositions, maxSolidThickness) => {
      if (!params.mountHoleEnabled || screwPositions.length === 0) return;

      const { isThroughHole, plugTopZ, capDepth } = getScrewHoleDimensions(maxSolidThickness, effectiveScrewDepthRatio);

      screwPositions.forEach(pos => {
        const px = pos.x;
        const py = pos.y;

        const holePath = new THREE.Path();
        holePath.absarc(px, py, screwOuterR, 0, Math.PI * 2, true);
        targetShape.holes.push(holePath);

        if (!isThroughHole && capDepth > 0.001) {
          const capShape = new THREE.Shape();
          capShape.absarc(px, py, screwOuterR, 0, Math.PI * 2, false);
          const capGeometry = new THREE.ExtrudeGeometry(capShape, { depth: capDepth, curveSegments: baseCurveSegments, bevelEnabled: false });
          const capMesh = new THREE.Mesh(capGeometry, baseMaterial);
          capMesh.position.z = plugTopZ;
          capMesh.userData.partRole = 'base';
          targetGroup.add(capMesh);
        }

        const screwPlugMesh = generateScrewThreadPlug(
          params.threadStandard,
          activeScrewOffsetMm,
          maxSolidThickness,
          effectiveScrewDepthRatio,
          activeThreadStandards,
          threadMaterial
        );
        screwPlugMesh.position.set(px, py, 0);
        screwPlugMesh.userData.partRole = 'thread';
        targetGroup.add(screwPlugMesh);
      });
    };

    const buildBaseplateMesh = (solidHeight) => {
      const baseShape = createBaseplateShape(hw, hh, rad, params.baseplateProfile);
      applyScrewHoles(baseShape, currentGroup, screwLayout.positions, solidHeight);
      const baseGeom = new THREE.ExtrudeGeometry(baseShape, { depth: solidHeight, curveSegments: baseCurveSegments, bevelEnabled: false });
      const baseMesh = new THREE.Mesh(baseGeom, baseMaterial);
      baseMesh.position.z = 0;
      baseMesh.userData.partRole = 'base';
      currentGroup.add(baseMesh);
    };

    if (isEngraved) {
      // --- ENGRAVED (CARVED) MODE ---
      const mergedCarvedShapes = mergeOverlappingShapes(shapes);

      if (mergedCarvedShapes.length > 0) {
        const inlayDepth = Math.min(0.12, Math.max(0.05, recessDepth * 0.1));
        const floorGeometry = new THREE.ExtrudeGeometry(mergedCarvedShapes, { depth: inlayDepth, bevelEnabled: false });
        const textMesh = new THREE.Mesh(floorGeometry, inlayTextMaterial);
        textMesh.position.z = floorThickness;
        textMesh.userData.partRole = 'text';
        currentGroup.add(textMesh);
      }

      if (params.baseplateEnabled) {
        buildBaseplateMesh(floorThickness);

        const topBaseShape = createBaseplateShape(hw, hh, rad, params.baseplateProfile);
        const carvedTopShapes = buildCarvedBaseplateShapes(topBaseShape, mergedCarvedShapes, baseCurveSegments);
        if (carvedTopShapes.length > 0) {
          const topGeometry = new THREE.ExtrudeGeometry(carvedTopShapes, { depth: recessDepth, curveSegments: baseCurveSegments, bevelEnabled: false });
          if (mergedCarvedShapes.length > 0) {
            applyTextZTaper(topGeometry, mergedCarvedShapes, recessDepth, -params.textBevelAngle, baseCurveSegments, 0, { retriangulateTopCap: false });
          }
          const topMesh = new THREE.Mesh(topGeometry, baseMaterial);
          topMesh.position.z = floorThickness;
          topMesh.userData.partRole = 'base';
          currentGroup.add(topMesh);
        }
      }
    } else {
      // --- EMBOSSED (RAISED) MODE ---
      const embossedShapes = (params.letterSpacing < 0 || params.textThickness > 0)
        ? mergeOverlappingShapes(shapes)
        : shapes;
      if (embossedShapes.length > 0) {
        const textGeometry = new THREE.ExtrudeGeometry(embossedShapes, { depth: params.extrudeDepth, steps: textExtrudeSteps, bevelEnabled: false });
        applyTextZTaper(textGeometry, embossedShapes, params.extrudeDepth, params.textBevelAngle, 12, params.textTopFillet);
        const textMesh = new THREE.Mesh(textGeometry, textMaterial);
        textMesh.position.z = params.baseplateEnabled ? totalBaseDepth : 0;
        textMesh.userData.partRole = 'text';
        currentGroup.add(textMesh);
      }

      if (params.baseplateEnabled) {
        buildBaseplateMesh(totalBaseDepth);
      }
    }

    // Render 3D Text Frame Enclosure (Circle or Rectangle Frame around text)
    if (params.textFrame && params.textFrame !== 'none') {
      const frameShape = createTextFrameShape(textWidth, textHeight, params.textFrame, params.textFrameThick, params.textFramePad);
      if (frameShape) {
        const frameDepth = params.extrudeDepth;
        const frameGeometry = new THREE.ExtrudeGeometry(frameShape, { depth: frameDepth, steps: textExtrudeSteps, curveSegments: 32, bevelEnabled: false });
        applyTextZTaper(frameGeometry, frameShape, frameDepth, params.textBevelAngle, 32, params.textTopFillet);
        const frameMesh = new THREE.Mesh(frameGeometry, textMaterial);
        frameMesh.position.z = (isEngraved || params.baseplateEnabled) ? totalBaseDepth : 0;
        frameMesh.userData.partRole = 'frame';
        currentGroup.add(frameMesh);
      }
    }

    currentGroup.updateMatrixWorld(true);
    scene.add(currentGroup);
    updateScrewInfoHints();
    updateMeshStats(currentGroup);
    updatePieceExportUI();

    if (autoFit) {
      fitCameraToModel();
    } else {
      requestRender();
    }
  }

  // Calculate & Update Stats Bar
  function updateMeshStats(group) {
    let assembledSize = new THREE.Vector3();
    if (group && group.children.length > 0) {
      const box = new THREE.Box3();
      group.traverse(ch => {
        if (ch.isMesh) {
          box.expandByObject(ch);
        }
      });
      if (!box.isEmpty()) {
        assembledSize = box.getSize(new THREE.Vector3());
      }
    }

    const isIn = params.unit === 'in';
    const divisor = isIn ? MM_PER_INCH : 1;
    const decimals = isIn ? 2 : 1;
    const unitTag = isIn ? 'in' : 'mm';

    const elDim = document.getElementById('stat-dim');
    if (elDim) {
      const dimX = (assembledSize.x / divisor).toFixed(decimals);
      const dimY = (assembledSize.y / divisor).toFixed(decimals);
      const dimZ = (assembledSize.z / divisor).toFixed(decimals);
      elDim.textContent = `W ${dimX} × H ${dimY} × D ${dimZ} ${unitTag}`;
    }

    let triangles = 0;
    if (group) {
      group.traverse(child => {
        if (!child.isMesh || !child.geometry) return;
        const geom = child.geometry;
        if (geom.index) {
          triangles += geom.index.count / 3;
        } else if (geom.attributes.position) {
          triangles += geom.attributes.position.count / 3;
        }
      });
    }
    const elTris = document.getElementById('stat-tris');
    if (elTris) elTris.textContent = Math.round(triangles).toLocaleString();

    const statMirrorItem = document.getElementById('stat-mirror-item');
    if (statMirrorItem) {
      statMirrorItem.hidden = !params.mirrorText;
    }

    if (group === currentGroup) {
      scheduleRulerUpdate();
    }
  }

  function scheduleRulerUpdate() {
    if (!isRulerVisible) return;
    const now = performance.now();
    if (now - lastRulerRebuildTime >= 80) {
      lastRulerRebuildTime = now;
      updateRuler();
      return;
    }
    if (rulerThrottleTimer === null) {
      rulerThrottleTimer = setTimeout(() => {
        rulerThrottleTimer = null;
        lastRulerRebuildTime = performance.now();
        updateRuler();
        requestRender();
      }, 80);
    }
  }

  function updateRuler() {
    if (rulerThrottleTimer !== null) {
      clearTimeout(rulerThrottleTimer);
      rulerThrottleTimer = null;
    }
    if (!rulerGroup) return;
    while (rulerGroup.children.length > 0) {
      const child = rulerGroup.children.pop();
      disposeObject3D(child);
    }
    rulerGroup.visible = isRulerVisible;
    if (!isRulerVisible || !currentGroup || currentGroup.children.length === 0) {
      requestRender();
      return;
    }

    const box = getModelBoundingBox();
    if (!box) {
      requestRender();
      return;
    }

    const built = buildRulerGroup(box, params.unit, { theme: currentTheme });
    while (built.children.length > 0) {
      rulerGroup.add(built.children[0]);
    }
    updateRulerSpriteScales();
    requestRender();
  }

  function generateShareableURL() {
    return buildShareableURL(window.location.href, params, currentFontKey, DEFAULT_PARAMS);
  }

  function loadParamsFromURL() {
    const { hasParams, params: parsedParams } = parseParamsFromURL(window.location.search, DEFAULT_PARAMS);
    if (!hasParams) return false;
    Object.assign(params, parsedParams);
    return true;
  }

  function updateCardSummaries() {
    const s1 = document.getElementById('summary-card-1');
    if (s1) s1.textContent = fontName || 'daFont';

    const s2 = document.getElementById('summary-card-2');
    if (s2) s2.textContent = params.unit === 'in' ? 'Inches' : 'Millimeters';

    const s3 = document.getElementById('summary-card-3');
    if (s3) {
      const lineCount = String(params.text || '').split(/\r?\n/).filter(line => line.trim().length > 0).length || 1;
      const parts = [params.fillMode === 'engraved' ? 'Engraved' : 'Embossed'];
      if (lineCount > 1) parts.push(`${lineCount} lines`);
      if (params.mirrorText) parts.push('Mirrored');
      s3.textContent = parts.join(' · ');
    }

    const s4 = document.getElementById('summary-card-4');
    if (s4) {
      const stretchSuffix = Math.round(params.textStretchY) !== 100 ? ` · ${Math.round(params.textStretchY)}% Y` : '';
      s4.textContent = `${formatUnitValue(params.extrudeDepth, params.unit)} × ${formatUnitValue(params.fontSize, params.unit)}${stretchSuffix}`;
    }

    const s5 = document.getElementById('summary-card-5');
    if (s5) {
      s5.textContent = params.baseplateEnabled
        ? `${formatUnitValue(params.baseplateThickness, params.unit)} ${params.baseplateProfile}`
        : 'Off';
    }

    const s6 = document.getElementById('summary-card-6');
    if (s6) {
      if (!params.mountHoleEnabled) {
        s6.textContent = 'Off';
      } else {
        const countPrefix = `${params.screwCount}× `;
        if (params.threadStandard === 'custom') {
          const pitchText = params.screwPitchUnit === 'tpi'
            ? `${Number((MM_PER_INCH / Math.max(0.25, params.screwPitch)).toFixed(1))} TPI`
            : `${params.screwPitch.toFixed(2)}p`;
          s6.textContent = `${countPrefix}${formatUnitValue(params.screwMajorDia, params.unit)} · ${pitchText}`;
        } else {
          s6.textContent = `${countPrefix}${params.threadStandard.toUpperCase()}`;
        }
      }
    }

    const s7 = document.getElementById('summary-card-7');
    if (s7) {
      const isDefaultColors = params.textColor === DEFAULT_PARAMS.textColor &&
        params.baseColor === DEFAULT_PARAMS.baseColor;
      s7.textContent = isDefaultColors ? 'Default' : 'Custom';
    }
  }

  function buildThreadStandardsMap() {
    return {
      ...DEFAULT_THREAD_STANDARDS,
      custom: {
        name: 'Custom Diameter & Pitch',
        majorDia: params.screwMajorDia,
        pitch: params.screwPitch
      }
    };
  }

  function syncScrewPitchControl() {
    const isTpi = params.screwPitchUnit === 'tpi';
    document.querySelectorAll('.pitch-mode-seg-btn[data-pitch-mode]').forEach(btn => {
      const active = btn.getAttribute('data-pitch-mode') === params.screwPitchUnit;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const lbl = document.getElementById('label-screw-pitch');
    if (lbl) lbl.textContent = isTpi ? 'Threads Per Inch (TPI)' : 'Thread Pitch (mm)';

    const slider = document.getElementById('range-screw-pitch');
    const badge = document.getElementById('val-screw-pitch');
    const equivEl = document.getElementById('screw-pitch-equiv');
    const pitchMm = THREE.MathUtils.clamp(Number(params.screwPitch) || 1.27, 0.25, 10.0);

    if (isTpi) {
      const tpi = THREE.MathUtils.clamp(MM_PER_INCH / pitchMm, 2.54, 101.6);
      if (slider) {
        slider.min = '3';
        slider.max = '80';
        slider.step = '0.5';
        slider.value = String(THREE.MathUtils.clamp(tpi, 3, 80));
      }
      if (badge) {
        badge.dataset.rawValue = String(tpi);
        badge.title = 'Click or press Enter to enter custom TPI';
        badge.textContent = `${Number(tpi.toFixed(1))} TPI`;
      }
      if (equivEl) equivEl.textContent = `= ${pitchMm.toFixed(2)} mm pitch`;
    } else {
      if (slider) {
        slider.min = '0.25';
        slider.max = '10';
        slider.step = '0.05';
        slider.value = String(pitchMm);
      }
      if (badge) {
        badge.dataset.rawValue = String(pitchMm);
        badge.title = 'Click or press Enter to enter custom pitch (mm)';
        badge.textContent = `${pitchMm.toFixed(2)} mm`;
      }
      if (equivEl) equivEl.textContent = `= ${(MM_PER_INCH / pitchMm).toFixed(1)} TPI`;
    }
  }

  function updateScrewInfoHints() {
    const offsetEquiv = document.getElementById('screw-offset-equiv');
    if (offsetEquiv) {
      const activeSpec = resolveThreadSpec(params.threadStandard, buildThreadStandardsMap());
      const offsetMm = computeScrewOffsetMm(activeSpec.majorDia, params.mountHoleOffset);
      offsetEquiv.textContent = `= ${formatUnitValue(offsetMm, params.unit, true)} diameter clearance`;
    }

    const depthHint = document.getElementById('screw-depth-hint');
    if (depthHint) {
      const isEngraved = params.fillMode === 'engraved';
      const solidThick = isEngraved
        ? Math.max(0.2, params.baseplateThickness - Math.min(params.extrudeDepth, params.baseplateThickness * 0.7))
        : params.baseplateThickness;
      const effectiveRatio = getEffectiveScrewDepthRatio(params.fillMode, params.mountHoleDepthRatio);
      const dims = getScrewHoleDimensions(solidThick, effectiveRatio);
      if (dims.isThroughHole) {
        depthHint.textContent = `${formatUnitValue(dims.holeDepth, params.unit)} through-hole (open both sides)`;
      } else if (isEngraved && params.mountHoleDepthRatio >= 0.999) {
        depthHint.textContent = `${formatUnitValue(dims.holeDepth, params.unit)} blind pocket (capped under engraved floor)`;
      } else {
        depthHint.textContent = `${formatUnitValue(dims.holeDepth, params.unit)} blind pocket (solid front)`;
      }
    }

    const spacingHint = document.getElementById('screw-spacing-hint');
    if (spacingHint && params.screwCount >= 2) {
      if (lastScrewLayout.effectiveSpacing > 0) {
        spacingHint.textContent = params.screwSpacingMode === 'auto'
          ? `Auto spacing: ${formatUnitValue(lastScrewLayout.effectiveSpacing, params.unit)} center-to-center (${lastScrewLayout.positions.length} holes)`
          : `Range: ${formatUnitValue(lastScrewLayout.minSpacing, params.unit)} – ${formatUnitValue(lastScrewLayout.maxSpacing, params.unit)} center-to-center`;
      } else {
        spacingHint.textContent = 'Auto-distributed across baseplate width';
      }
    }

    const warnEl = document.getElementById('mounthole-warning');
    if (warnEl) {
      const showWarn = Boolean(params.mountHoleEnabled && lastScrewLayout.warning);
      warnEl.hidden = !showWarn;
      if (showWarn) warnEl.textContent = lastScrewLayout.warning;
    }
  }

  function syncDependentControlStates() {
    const isEngraved = params.fillMode === 'engraved';
    const isSquareBase = params.baseplateProfile === 'square';
    const recessDepth = isEngraved ? Math.min(params.extrudeDepth, params.baseplateThickness * 0.7) : 0;

    const multilineControls = document.getElementById('multiline-text-controls');
    if (multilineControls) multilineControls.hidden = !isMultilineText(params.text);

    const frameBody = document.getElementById('frame-controls-body');
    if (frameBody) frameBody.hidden = params.textFrame === 'none';

    const checkBaseplate = document.getElementById('check-baseplate');
    const baseBody = document.getElementById('baseplate-controls-body');
    const baseLockedNotice = document.getElementById('baseplate-locked-notice');
    if (checkBaseplate) {
      checkBaseplate.checked = params.baseplateEnabled;
      checkBaseplate.disabled = isEngraved;
    }
    if (baseBody) baseBody.hidden = !params.baseplateEnabled;
    if (baseLockedNotice) baseLockedNotice.hidden = !isEngraved;

    const engravedNotice = document.getElementById('engraved-notice');
    if (engravedNotice) engravedNotice.hidden = !isEngraved;

    const rangeFillet = document.getElementById('range-text-fillet');
    const valFillet = document.getElementById('val-text-fillet');
    const filletHint = document.getElementById('fillet-disabled-hint');
    if (rangeFillet) rangeFillet.disabled = isEngraved;
    if (valFillet) valFillet.disabled = isEngraved;
    if (filletHint) filletHint.hidden = !isEngraved;

    const recessNotice = document.getElementById('recess-cap-notice');
    if (recessNotice) {
      const capped = isEngraved && params.extrudeDepth > params.baseplateThickness * 0.7 + 1e-4;
      recessNotice.hidden = !capped;
      if (capped) {
        recessNotice.textContent = `Engraved carve depth is capped at 70% of base thickness (${formatUnitValue(recessDepth, params.unit)}) to keep a solid floor.`;
      }
    }

    const rangeBaseRad = document.getElementById('range-base-radius');
    const valBaseRad = document.getElementById('val-base-radius');
    const baseRadHint = document.getElementById('base-radius-disabled-hint');
    if (rangeBaseRad) rangeBaseRad.disabled = isSquareBase;
    if (valBaseRad) valBaseRad.disabled = isSquareBase;
    if (baseRadHint) baseRadHint.hidden = !isSquareBase;

    const mountBody = document.getElementById('mounthole-controls-body');
    if (mountBody) mountBody.hidden = !params.mountHoleEnabled;

    const spacingWrap = document.getElementById('screw-spacing-controls');
    if (spacingWrap) spacingWrap.hidden = params.screwCount < 2;

    document.querySelectorAll('.spacing-mode-seg-btn[data-spacing-mode]').forEach(btn => {
      const active = btn.getAttribute('data-spacing-mode') === params.screwSpacingMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const isCustomSpacing = params.screwSpacingMode === 'custom';
    const rangeScrewSpacing = document.getElementById('range-screw-spacing');
    const valScrewSpacing = document.getElementById('val-screw-spacing');
    if (rangeScrewSpacing) rangeScrewSpacing.disabled = !isCustomSpacing;
    if (valScrewSpacing) valScrewSpacing.disabled = !isCustomSpacing;

    updateScrewInfoHints();

    const colorBaseItem = document.getElementById('color-base-item');
    if (colorBaseItem) colorBaseItem.hidden = !params.baseplateEnabled;
  }

  function syncUIFromParams() {
    const inputCustomText = document.getElementById('input-custom-text');
    if (inputCustomText) inputCustomText.value = params.text;

    const dafontUrlInput = document.getElementById('dafont-url-input');
    if (dafontUrlInput && params.dafontUrl) dafontUrlInput.value = params.dafontUrl;

    document.querySelectorAll('.align-seg-btn[data-align]').forEach(btn => {
      const isActive = btn.getAttribute('data-align') === params.textAlign;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    document.querySelectorAll('.seg-btn[data-mode]').forEach(btn => {
      const isActive = btn.getAttribute('data-mode') === params.fillMode;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    document.querySelectorAll('.unit-seg-btn[data-unit]').forEach(btn => {
      const isActive = btn.getAttribute('data-unit') === params.unit;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    const checkMirrorText = document.getElementById('check-mirror-text');
    if (checkMirrorText) checkMirrorText.checked = params.mirrorText;

    const selectBaseProfile = document.getElementById('select-baseplate-profile');
    if (selectBaseProfile) selectBaseProfile.value = params.baseplateProfile;

    const selectTextFrame = document.getElementById('select-text-frame');
    if (selectTextFrame) selectTextFrame.value = params.textFrame;

    const checkMounthole = document.getElementById('check-mounthole');
    if (checkMounthole) checkMounthole.checked = params.mountHoleEnabled;

    const selectThreadStd = document.getElementById('select-thread-standard');
    if (selectThreadStd) selectThreadStd.value = params.threadStandard;

    bindSliderValue('range-line-spacing', params.lineSpacing, 'val-line-spacing', 'x');
    bindSliderValue('range-extrude-depth', params.extrudeDepth, 'val-extrude-depth', 'mm');
    bindSliderValue('range-font-size', params.fontSize, 'val-font-size', 'mm');
    bindSliderValue('range-text-stretch-y', params.textStretchY, 'val-text-stretch-y', '%');
    bindSliderValue('range-text-bevel', params.textBevelAngle, 'val-text-bevel', '°', true);
    bindSliderValue('range-text-fillet', params.textTopFillet, 'val-text-fillet', 'mm');
    bindSliderValue('range-letter-spacing', params.letterSpacing, 'val-letter-spacing', 'mm', true);
    bindSliderValue('range-text-thickness', params.textThickness, 'val-text-thickness', 'mm', true);
    bindSliderValue('range-frame-thick', params.textFrameThick, 'val-frame-thick', 'mm');
    bindSliderValue('range-frame-pad', params.textFramePad, 'val-frame-pad', 'mm');
    bindSliderValue('range-base-thick', params.baseplateThickness, 'val-base-thick', 'mm');
    bindSliderValue('range-base-pad', params.baseplatePadding, 'val-base-pad', 'mm');
    bindSliderValue('range-base-radius', params.baseplateRadius, 'val-base-radius', 'mm');
    bindSliderValue('range-screw-dia', params.screwMajorDia, 'val-screw-dia', 'mm');
    bindSliderValue('range-screw-offset', params.mountHoleOffset, 'val-screw-offset', '%', true);
    bindSliderValue('range-screw-depth-ratio', Math.round(params.mountHoleDepthRatio * 100), 'val-screw-depth-ratio', '%');
    bindSliderValue('range-screw-count', params.screwCount, 'val-screw-count', '');
    bindSliderValue('range-screw-spacing', params.screwSpacing, 'val-screw-spacing', 'mm');
    syncScrewPitchControl();

    const colorText = document.getElementById('color-text');
    if (colorText) colorText.value = params.textColor;
    const colorBase = document.getElementById('color-base');
    if (colorBase) colorBase.value = params.baseColor;

    syncDependentControlStates();
    updatePieceExportUI();
    updateCardSummaries();
  }

  function updatePieceExportUI() {
    const btnExportLabel = document.getElementById('btn-export-label');
    if (btnExportLabel) {
      btnExportLabel.textContent = 'Download .STL';
    }

    const elFormat = document.getElementById('stat-format');
    if (elFormat) {
      elFormat.textContent = 'Binary STL (.stl)';
    }
  }

  function serializeGroupToBinarySTL(group, centerAtOrigin = false, flipFaceDown = false) {
    const parts = getExportPartsFromGroup(group, params, { flipFaceDown, centerAtOrigin });
    if (parts.length === 0) {
      return stlExporter.parse(group, { binary: true });
    }
    const exportGrp = new THREE.Group();
    const dummyMat = new THREE.MeshBasicMaterial();
    parts.forEach(part => {
      exportGrp.add(new THREE.Mesh(part.geometry, dummyMat));
    });
    try {
      return stlExporter.parse(exportGrp, { binary: true });
    } finally {
      disposeObject3D(exportGrp);
      dummyMat.dispose();
    }
  }

  function triggerBlobDownload(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
  }

  // Export 3D Mesh (.STL)
  async function exportSTL() {
    if (!currentGroup) {
      showToast('No 3D text model available to export.', 'warn');
      return;
    }

    if (!STLExporter) {
      showToast('STLExporter library not available.', 'error');
      return;
    }

    const btnExport = document.getElementById('btn-export-stl');
    const btnExportLabel = document.getElementById('btn-export-label');
    const prevLabel = btnExportLabel ? btnExportLabel.textContent : '';
    if (btnExport) btnExport.disabled = true;
    if (btnExportLabel) btnExportLabel.textContent = 'Exporting...';
    setStatus('Exporting...', 'info');

    // Allow busy UI state to paint before heavy serialization
    await new Promise(resolve => requestAnimationFrame(resolve));

    try {
      const result = serializeGroupToBinarySTL(currentGroup, false, false);
      const filename = buildSignSTLFilename(fontName, params.text, params.fillMode, params.mirrorText, false);
      const blob = new Blob([result], { type: 'application/octet-stream' });
      triggerBlobDownload(blob, filename);
      setStatus('Export complete', 'ok');
      showToast(`Downloaded ${filename}`, 'ok', 3500);
    } catch (err) {
      console.error('Export failed:', err);
      showToast(`Export failed: ${err.message}`, 'error');
      setStatus('Export failed', 'error');
    } finally {
      if (btnExport) btnExport.disabled = false;
      if (btnExportLabel) btnExportLabel.textContent = prevLabel;
    }
  }

  function disposeGroup(group) {
    disposeObject3D(group);
  }

  function showLoader(text) {
    const loader = document.getElementById('viewport-loader');
    const msg = document.getElementById('loader-msg');
    if (loader && msg) {
      msg.textContent = text;
      loader.hidden = false;
    }
  }

  function hideLoader() {
    const loader = document.getElementById('viewport-loader');
    if (loader) loader.hidden = true;
  }

  let toastTimer = null;
  function showToast(message, type = 'info', durationMs = 4000) {
    const toast = document.getElementById('viewport-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = 'viewport-toast';
    if (type === 'error') toast.classList.add('toast-error');
    else if (type === 'warn') toast.classList.add('toast-warn');
    else if (type === 'ok') toast.classList.add('toast-ok');
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, durationMs);
  }

  let statusTimer = null;
  function setStatus(text, type = 'info') {
    const badge = document.getElementById('app-status');
    if (!badge) return;
    badge.textContent = text;
    badge.className = 'status-badge';
    if (type === 'ok') badge.classList.add('status-ok');
    else if (type === 'warn') badge.classList.add('status-warn');
    else if (type === 'error') badge.classList.add('status-error');
    if (statusTimer) clearTimeout(statusTimer);
    if (text !== 'Ready') {
      statusTimer = setTimeout(() => {
        badge.textContent = 'Ready';
        badge.className = 'status-badge';
      }, 4000);
    }
  }
})();
