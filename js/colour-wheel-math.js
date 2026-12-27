/**
 * Colour Wheel maths — painter's (RYB) colour wheel.
 *
 * Harmonies are rotations on the painter's wheel (RYB), not the RGB/screen wheel.
 * Hue conversion uses the "artist-hue-v1" piecewise mapping between HSL hue and RYB hue;
 * saturation and lightness are kept. OKLab/OKLCH and CIEDE2000 come from Culori
 * (global `culori`, loaded from CDN). CIEDE2000 is always computed on `lab65` (D65),
 * because the D50 `lab` mode gives wrong values for sRGB input.
 *
 * @namespace ColourWheelMath
 */
const ColourWheelMath = (function () {
  'use strict';

  const NEUTRAL_CHROMA = 0.02;
  const NEAR_NEUTRAL_CHROMA = 0.04;
  const MIN_CANDIDATE_CHROMA = 0.03;
  const SIMILAR_VALUE_DELTA = 0.08;
  const CLOSE_MATCH_MAX_HUE_DIFF = 30;
  const CLOSE_MATCH_MAX_DELTA_E = 10;
  // Hue mode: degrees of penalty per OKLCH chroma unit a paint is duller than the target.
  // A paint can be dulled but not made brighter, and near-neutral paints have unreliable hue angles.
  const CHROMA_SHORTFALL_WEIGHT = 100;

  // artist-hue-v1: [HSL hue, RYB hue]
  const HUE_ANCHORS = Object.freeze([[0, 0], [30, 60], [60, 120], [120, 180], [240, 240], [270, 300], [360, 360]]);

  const HARMONIES = Object.freeze([
    { id: 'complementary', label: 'Complementary', offsets: [0, 180], roles: ['Base', 'Complement'] },
    { id: 'split', label: 'Split complementary', offsets: [0, 150, 210], roles: ['Base', 'Split (+150°)', 'Split (+210°)'] },
    { id: 'analogous', label: 'Analogous', offsets: [-30, 0, 30], roles: ['Neighbour (−30°)', 'Base', 'Neighbour (+30°)'] },
    { id: 'triadic', label: 'Triadic', offsets: [0, 120, 240], roles: ['Base', 'Triad (+120°)', 'Triad (+240°)'] },
    { id: 'square', label: 'Square', offsets: [0, 90, 180, 270], roles: ['Base', '+90°', 'Complement (+180°)', '+270°'] },
    { id: 'rectangle', label: 'Rectangle', offsets: [0, 60, 180, 240], roles: ['Base', '+60°', 'Complement (+180°)', '+240°'] },
    { id: 'monochromatic', label: 'Monochromatic', offsets: [0], roles: ['Tint (lightest)', 'Tint', 'Base', 'Shade', 'Shade (darkest)'] }
  ].map(h => Object.freeze({ ...h, offsets: Object.freeze(h.offsets), roles: Object.freeze(h.roles) })));

  // Monochromatic scale: OKLab blends towards white (tints) and black (shades), light → dark.
  const MONO_STEPS = Object.freeze([
    Object.freeze({ towards: '#FFFFFF', amount: 0.6 }),
    Object.freeze({ towards: '#FFFFFF', amount: 0.3 }),
    Object.freeze({ towards: null, amount: 0 }),
    Object.freeze({ towards: '#000000', amount: 0.25 }),
    Object.freeze({ towards: '#000000', amount: 0.5 })
  ]);

  const SECTOR_NAMES = ['Red', 'Red-orange', 'Orange', 'Yellow-orange', 'Yellow', 'Yellow-green',
    'Green', 'Blue-green', 'Blue', 'Blue-violet', 'Violet', 'Red-violet'];

  // Index 0 at the top, clockwise, 30° apart. Primaries at 0/4/8, secondaries at 2/6/10.
  const SECTORS = Object.freeze(SECTOR_NAMES.map((name, index) => Object.freeze({
    index,
    name,
    angle: index * 30,
    type: index % 4 === 0 ? 'primary' : index % 2 === 0 ? 'secondary' : 'tertiary'
  })));

  // ---------- plain colour helpers (no dependency) ----------

  function normaliseHex(value) {
    if (typeof value !== 'string') return null;
    let v = value.trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(v)) v = v.split('').map(c => c + c).join('');
    return /^[0-9a-f]{6}$/i.test(v) ? '#' + v.toUpperCase() : null;
  }

  function requireHex(value) {
    const hex = normaliseHex(value);
    if (!hex) throw new TypeError(`Invalid HEX colour: ${value}`);
    return hex;
  }

  function hexToRgb(hex) {
    const h = requireHex(hex).slice(1);
    return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) / 255);
  }

  function rgbToHex(rgb) {
    return '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  /** @returns {number[]} [h (NaN when achromatic), s, l] */
  function rgbToHsl([r, g, b]) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (d === 0) return [NaN, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [((h * 60) + 360) % 360, s, l];
  }

  function hslToRgb([h, s, l]) {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r + m, g + m, b + m];
  }

  const wrap = h => ((h % 360) + 360) % 360;

  /** HSL hue → RYB hue (or RYB → HSL when `inverse`). */
  function mapHue(h, inverse = false) {
    const pts = inverse ? HUE_ANCHORS.map(([a, b]) => [b, a]) : HUE_ANCHORS;
    const hue = wrap(h);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      if (hue <= x1) return y0 + (y1 - y0) * (hue - x0) / (x1 - x0);
    }
    return hue;
  }

  /** RYB hue in degrees, or null for achromatic input. */
  function rybHue(hex) {
    const [h] = rgbToHsl(hexToRgb(hex));
    return Number.isNaN(h) ? null : mapHue(h);
  }

  /** Rotates a colour on the painter's wheel, keeping HSL saturation and lightness. */
  function rotateRyb(hex, offset) {
    const base = requireHex(hex);
    const [h, s, l] = rgbToHsl(hexToRgb(base));
    if (Number.isNaN(h)) return base;
    return rgbToHex(hslToRgb([mapHue(mapHue(h) + offset, true), s, l]));
  }

  function hueDiff(h1, h2) {
    if (h1 === null || h2 === null || h1 === undefined || h2 === undefined) return null;
    const r = Math.PI / 180;
    return Math.abs(Math.atan2(Math.sin((h1 - h2) * r), Math.cos((h1 - h2) * r))) / r;
  }

  // ---------- Culori-backed helpers ----------

  let engine = null;

  function isReady() {
    const c = globalThis.culori;
    return !!c && typeof c.converter === 'function' && typeof c.differenceCiede2000 === 'function' &&
      typeof c.formatHex === 'function' && typeof c.interpolate === 'function';
  }

  function getEngine() {
    if (engine) return engine;
    if (!isReady()) throw new Error('Colour engine unavailable');
    const c = globalThis.culori;
    engine = {
      toOklch: c.converter('oklch'),
      toOklab: c.converter('oklab'),
      toLab65: c.converter('lab65'),
      deltaE: c.differenceCiede2000(),
      formatHex: c.formatHex,
      interpolate: c.interpolate
    };
    return engine;
  }

  function formatHex(colour) {
    return getEngine().formatHex(colour).toUpperCase();
  }

  /** @returns {{l:number,c:number,h:(number|null)}} */
  function oklch(hex) {
    const o = getEngine().toOklch(requireHex(hex));
    const h = typeof o.h === 'number' && !Number.isNaN(o.h) ? o.h : null;
    return { l: o.l, c: o.c || 0, h };
  }

  function chromaOf(hex) {
    return oklch(hex).c;
  }

  function isNeutral(hex) {
    const [h] = rgbToHsl(hexToRgb(hex));
    return Number.isNaN(h) || chromaOf(hex) < NEUTRAL_CHROMA;
  }

  function isNearNeutral(hex) {
    return !isNeutral(hex) && chromaOf(hex) < NEAR_NEUTRAL_CHROMA;
  }

  /** Perceived value (OKLab L, 0 = black, 1 = white). */
  function valueOf(hex) {
    return getEngine().toOklab(requireHex(hex)).l;
  }

  /** Grey with the same OKLab value — what the colour looks like in black and white. */
  function greyOf(hex) {
    return formatHex({ mode: 'oklab', l: valueOf(hex), a: 0, b: 0 });
  }

  function mixOklab(hexA, hexB, amount) {
    return formatHex(getEngine().interpolate([requireHex(hexA), requireHex(hexB)], 'oklab')(amount));
  }

  function deltaE2000(hexA, hexB) {
    const e = getEngine();
    return e.deltaE(e.toLab65(requireHex(hexA)), e.toLab65(requireHex(hexB)));
  }

  // ---------- harmonies ----------

  function getHarmony(id) {
    return HARMONIES.find(h => h.id === id) || null;
  }

  /**
   * Harmony colours for a base colour, in display order.
   * Neutral colours have no hue harmony: only the base is returned (monochromatic still works).
   * @returns {string[]} HEX list (#RRGGBB)
   */
  function harmony(hex, type) {
    const base = requireHex(hex);
    const def = getHarmony(type);
    if (!def) throw new RangeError(`Unknown harmony: ${type}`);
    if (def.id === 'monochromatic') {
      return MONO_STEPS.map(step => (step.towards ? mixOklab(base, step.towards, step.amount) : base));
    }
    if (isNeutral(base)) return [base];
    return def.offsets.map(offset => (offset === 0 ? base : rotateRyb(base, offset)));
  }

  /** RYB complement, or null for neutral colours. */
  function complement(hex) {
    const colours = harmony(hex, 'complementary');
    return colours.length > 1 ? colours[1] : null;
  }

  /** RYB angles (degrees) of the harmony members, or [] for neutral colours. */
  function harmonyAngles(hex, type) {
    const def = getHarmony(type);
    if (!def) throw new RangeError(`Unknown harmony: ${type}`);
    const base = rybHue(hex);
    if (base === null || isNeutral(hex)) return [];
    return def.offsets.map(offset => wrap(base + offset));
  }

  // ---------- paints ----------

  /** @returns {'metal'|'fluor'|'wash'|'solid'} */
  function classifyPaint(paint) {
    const phase = String((paint && paint.Phase) || '');
    const name = String((paint && paint['Base Colour']) || '');
    if (/TMM|Metal/i.test(phase) || /GOLD|SILVER|LEADBELCHER|RETRIBUTOR/i.test(name)) return 'metal';
    if (/Fluorescent/i.test(phase) || /FLUORESCENT/i.test(name)) return 'fluor';
    if (/Shade|Wash/i.test(phase) || /WASH|NULN|AGRAX|GRIME/i.test(name)) return 'wash';
    return 'solid';
  }

  function isOwned(paint) {
    const owned = paint && paint.Owned;
    return owned === true || owned === 'True' || owned === 'true';
  }

  /**
   * Ranks catalogue paints against a target colour. Metals, fluorescents and washes are never candidates.
   * - by 'hue' (hue harmonies): only chromatic paints; close = OKLCH hue within CLOSE_MATCH_MAX_HUE_DIFF.
   *   Ranked by hue difference plus CHROMA_SHORTFALL_WEIGHT × how much duller the paint is than the target.
   * - by 'deltaE' (value scales): close = ΔE2000 ≤ CLOSE_MATCH_MAX_DELTA_E (and hue close for chromatic
   *   targets); neutral targets also accept neutral paints.
   * @param {string} targetHex
   * @param {Object[]} paints
   * @param {{ownedOnly?: boolean, by?: 'hue'|'deltaE', exclude?: Object, limit?: number}} [options]
   */
  function rankMatches(targetHex, paints, options = {}) {
    const { ownedOnly = true, by = 'hue', exclude = null, limit = 5 } = options;
    const target = requireHex(targetHex);
    const t = oklch(target);
    const valueMode = by === 'deltaE';
    const neutralTarget = t.c < NEUTRAL_CHROMA || t.h === null;
    const ranked = [];

    for (const paint of Array.isArray(paints) ? paints : []) {
      if (!paint || paint === exclude) continue;
      if (ownedOnly && !isOwned(paint)) continue;
      if (classifyPaint(paint) !== 'solid') continue;
      const hex = normaliseHex(paint.Hex);
      if (!hex) continue;
      const p = oklch(hex);
      const chromatic = p.c >= MIN_CANDIDATE_CHROMA && p.h !== null;
      if (!chromatic && !(valueMode && neutralTarget)) continue;
      const diff = chromatic && !neutralTarget ? hueDiff(p.h, t.h) : null;
      const deltaE = deltaE2000(hex, target);
      const deltaL = p.l - t.l;
      const hueClose = diff !== null && diff <= CLOSE_MATCH_MAX_HUE_DIFF;
      ranked.push({
        paint,
        hex,
        hueDiff: diff,
        score: diff === null ? Infinity : diff + CHROMA_SHORTFALL_WEIGHT * Math.max(0, t.c - p.c),
        deltaE,
        deltaL,
        value: Math.abs(deltaL) < SIMILAR_VALUE_DELTA ? 'similar' : deltaL > 0 ? 'lighter' : 'darker',
        isClose: valueMode ? deltaE <= CLOSE_MATCH_MAX_DELTA_E && (neutralTarget || hueClose) : hueClose
      });
    }

    ranked.sort(by === 'deltaE'
      ? (a, b) => a.deltaE - b.deltaE
      : (a, b) => (a.score - b.score) || (a.deltaE - b.deltaE));
    return limit > 0 ? ranked.slice(0, limit) : ranked;
  }

  // ---------- wheel ----------

  /** Fill colour of a wheel sector, generated so that it maps back to the sector centre. */
  function sectorHex(index) {
    return rgbToHex(hslToRgb([mapHue(wrap(index * 30), true), 0.85, 0.5]));
  }

  function sectorIndexOf(rybDegrees) {
    return Math.round(wrap(rybDegrees) / 30) % 12;
  }

  /** Wheel sector of a colour, or null for neutral colours. */
  function sectorOf(hex) {
    const h = rybHue(hex);
    return h === null || isNeutral(hex) ? null : SECTORS[sectorIndexOf(h)];
  }

  // ---------- underpainting table ----------

  function inRange(value, range) {
    if (!Array.isArray(range)) return true;
    return value >= range[0] && value <= range[1];
  }

  function inHueRange(hue, range) {
    if (!Array.isArray(range)) return true;
    if (hue === null) return false;
    const [min, max] = range;
    return min <= max ? hue >= min && hue <= max : hue >= min || hue <= max;
  }

  /**
   * Finds the curated underpainting entry for a colour: first by paint code, then by
   * paint kind plus OKLCH hue/chroma/lightness ranges (first match wins).
   */
  function findUnderpainting(entries, { hex, paint = null } = {}) {
    if (!Array.isArray(entries)) return null;
    const code = paint && paint.Code ? String(paint.Code).trim().toUpperCase() : null;
    if (code) {
      const byCode = entries.find(e => e && e.match && Array.isArray(e.match.paintCodes) &&
        e.match.paintCodes.some(c => String(c).toUpperCase() === code));
      if (byCode) return byCode;
    }
    const colour = normaliseHex(hex);
    if (!colour) return null;
    const kind = paint ? classifyPaint(paint) : 'solid';
    const c = oklch(colour);
    return entries.find(e => {
      const m = (e && e.match) || {};
      const kinds = Array.isArray(m.kinds) ? m.kinds : ['solid'];
      if (!kinds.includes(kind)) return false;
      if (!m.hue && !m.chroma && !m.lightness) return false;
      return inHueRange(c.h, m.hue) && inRange(c.c, m.chroma) && inRange(c.l, m.lightness);
    }) || null;
  }

  return Object.freeze({
    NEUTRAL_CHROMA,
    NEAR_NEUTRAL_CHROMA,
    MIN_CANDIDATE_CHROMA,
    SIMILAR_VALUE_DELTA,
    CLOSE_MATCH_MAX_HUE_DIFF,
    CLOSE_MATCH_MAX_DELTA_E,
    CHROMA_SHORTFALL_WEIGHT,
    HUE_ANCHORS,
    HARMONIES,
    SECTORS,
    isReady,
    normaliseHex,
    hexToRgb,
    rgbToHex,
    rgbToHsl,
    hslToRgb,
    mapHue,
    rybHue,
    rotateRyb,
    hueDiff,
    oklch,
    chromaOf,
    isNeutral,
    isNearNeutral,
    valueOf,
    greyOf,
    mixOklab,
    deltaE2000,
    getHarmony,
    harmony,
    complement,
    harmonyAngles,
    classifyPaint,
    isOwned,
    rankMatches,
    sectorHex,
    sectorIndexOf,
    sectorOf,
    findUnderpainting
  });
})();
