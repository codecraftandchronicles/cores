/**
 * COLOUR WHEEL tab — painter's (RYB) colour wheel.
 *
 * Pick a catalogue paint (or a HEX / picker / wheel hue) to see its RYB complement and
 * other harmonies, each matched to the closest catalogue paint (a close paint from the
 * author's kit — `Owned` in colours.json — wins), plus a value (B&W) check and
 * an underpainting suggestion from data/underpainting.json.
 *
 * Depends on ColourWheelMath, Culori (CDN) and app.js globals (DataService, escapeHtml, isValidUrl).
 * @namespace ColourWheel
 */
const ColourWheel = (function () {
  'use strict';

  const M = ColourWheelMath;
  const UNDERPAINTING_URL = './data/underpainting.json?v=1.0.0';
  const DEFAULT_PAINT_CODE = 'AK11085';
  const DEFAULT_HEX = '#E34234';
  const MAX_OPTIONS = 10;
  const MAX_NICKNAME = 60;
  const OWNED_LABEL = 'Author\u2019s kit';
  const OWNED_TITLE = 'The author of this guide owns this paint';

  // SVG wheel geometry
  const VIEW_W = 400, VIEW_H = 300, CX = 200, CY = 150, R_OUT = 112, R_IN = 54, R_LABEL = 124;
  const R_MID = (R_OUT + R_IN) / 2;

  const HARMONY_INFO = Object.freeze({
    complementary: Object.freeze({
      what: 'Two hues opposite each other on the painter\u2019s wheel.',
      effect: 'Maximum contrast: each colour makes the other look more intense.',
      use: 'A thin glaze of the complement in the shadows mutes and deepens the main colour (complementary underpainting). A small spot of it as an accent draws the eye.',
      tip: 'Let one colour dominate \u2014 equal amounts fight for attention.'
    }),
    split: Object.freeze({
      what: 'A hue plus the two neighbours of its complement.',
      effect: 'Contrast with more nuance and less clash; easier to balance than a straight complement.',
      use: 'A red cloak with a base in two greens (yellow-green and blue-green).',
      tip: 'A safe first scheme for beginners.'
    }),
    analogous: Object.freeze({
      what: 'Three neighbouring hues on the wheel.',
      effect: 'Unity and calm: it reads as one light or one mood.',
      use: 'Fire, sunsets, warm skin, autumn bases and dioramas.',
      tip: 'Add a tiny complementary accent (\u201Cmood and accent\u201D, James Gurney) to avoid monotony.'
    }),
    triadic: Object.freeze({
      what: 'Three hues evenly spaced around the wheel (120\u00B0 apart). It is a harmony, not a mixing recipe: ' +
        'to mix this colour from red, yellow and blue, see \u201CMix it from the primaries\u201D.',
      effect: 'Lively and varied.',
      use: 'Heraldry, stylised or cartoon figures.',
      tip: 'One colour must dominate (about 60%); mute the other two.'
    }),
    square: Object.freeze({
      what: 'Four hues evenly spaced around the wheel (90\u00B0 apart).',
      effect: 'Maximum variety \u2014 and the hardest scheme to control.',
      use: 'Fantasy scenes and busy dioramas.',
      tip: 'Pick one dominant colour and lower the chroma of the rest. Canva calls this scheme \u201Ctetradic\u201D.'
    }),
    rectangle: Object.freeze({
      what: 'Two complementary pairs (double complementary).',
      effect: 'Rich but demanding.',
      use: 'Dioramas with many materials \u2014 for example vegetation, rust and blue cloth.',
      tip: 'Let one pair lead and keep the other pair small.'
    }),
    monochromatic: Object.freeze({
      what: 'One hue in several values and saturations.',
      effect: 'Cohesion: all the work is done by value.',
      use: 'Statues, night scenes, and practising volumes on miniatures and busts.',
      tip: 'Check the black-and-white preview: without value contrast the piece looks flat.'
    })
  });

  const GENERAL_TIP = '60-30-10 (dominant, secondary, accent) is a starting point, not a rule. ' +
    'Emotions linked to colours are possible impressions, not guarantees.';

  const EVIDENCE_LABELS = Object.freeze({
    documented: 'Documented recipe',
    'partly-documented': 'Documented + test it',
    test: 'Test it'
  });

  const MIX_ROLES = Object.freeze({
    complement: 'Complement side: it dulls and darkens. Goes first, thin, in the shadows (complementary underpainting).',
    hue: 'Builds the hue.',
    neutral: 'Equal share: the three primaries cancel out into a dark neutral.'
  });

  const state = {
    hex: null,
    paint: null,
    harmony: 'complementary',
    initialised: false,
    userTouched: false
  };

  let root = null;
  let focusIndex = 0;
  let refCombo = null;
  let references = null;
  let referencesStatus = 'idle';
  let referencesRequest = null;
  let underpaintingPromise = null;
  let underpaintingData = null;
  let underpaintingFailed = false;

  // ---------- helpers ----------

  function esc(value) {
    const text = value === null || value === undefined ? '' : String(value);
    if (typeof escapeHtml === 'function') return escapeHtml(text);
    return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[ch]));
  }

  function safeUrl(url) {
    return typeof isValidUrl === 'function' ? isValidUrl(url) : /^https?:\/\//i.test(String(url || ''));
  }

  function $(selector) {
    return root ? root.querySelector(selector) : null;
  }

  function getPaints() {
    try {
      const paints = typeof DataService !== 'undefined' ? DataService.getColours() : [];
      return Array.isArray(paints) ? paints : [];
    } catch (err) {
      return [];
    }
  }

  function titleCase(text) {
    return String(text || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  }

  function displayName(paint) {
    return `${paint.Manufacturer || ''} ${titleCase(paint['Base Colour'])}`.trim();
  }

  function paintByCode(code) {
    const wanted = String(code).toUpperCase();
    return getPaints().find(p => String(p.Code || '').toUpperCase() === wanted) || null;
  }

  function sectorLabel(sector) {
    return sector ? `${sector.name} (${sector.type})` : 'Neutral';
  }

  function value100(hex) {
    return Math.round(M.valueOf(hex) * 100);
  }

  function chip(hex, extraClass = '') {
    const colour = M.normaliseHex(hex);
    return colour ? `<span class="wheel-chip ${extraClass}" style="background:${colour}" aria-hidden="true"></span>` : '';
  }

  // Visitors don't own the catalogue, so only the author's own paints get a tag.
  function ownedTag(paint) {
    return M.isOwned(paint)
      ? `<span class="wheel-tag wheel-tag-owned" title="${OWNED_TITLE}">${OWNED_LABEL}</span>`
      : '';
  }

  // ---------- state ----------

  function initState() {
    if (state.initialised) return;
    const paints = getPaints();
    if (!state.userTouched) {
      const def = paints.find(p => p.Code === DEFAULT_PAINT_CODE && M.normaliseHex(p.Hex));
      if (def) {
        state.paint = def;
        state.hex = M.normaliseHex(def.Hex);
      }
    }
    if (!state.hex) state.hex = DEFAULT_HEX;
    if (paints.length) state.initialised = true;
  }

  function setColour(hex, paint, source) {
    state.hex = hex;
    state.paint = paint;
    state.userTouched = true;
    update(source);
  }

  function analyse() {
    const hex = state.hex;
    const kind = state.paint ? M.classifyPaint(state.paint) : 'solid';
    const neutral = M.isNeutral(hex);
    return {
      hex,
      kind,
      neutral,
      nearNeutral: M.isNearNeutral(hex),
      noHue: neutral || kind === 'metal',
      sector: M.sectorOf(hex)
    };
  }

  /**
   * Best paint for a target: the whole catalogue is searched, but a close paint the user owns always wins.
   * `alt` is the closest catalogue paint when it is a different one.
   */
  function bestPaint(target, by, exclude) {
    const paints = getPaints();
    const owned = M.rankMatches(target, paints, { ownedOnly: true, by, exclude, limit: 1 })[0];
    const any = M.rankMatches(target, paints, { ownedOnly: false, by, exclude, limit: 1 })[0];
    const ownedClose = owned && owned.isClose ? owned : null;
    const anyClose = any && any.isClose ? any : null;
    return {
      match: ownedClose || anyClose,
      alt: ownedClose && anyClose && anyClose.paint !== ownedClose.paint ? anyClose : null
    };
  }

  function computePlan(a) {
    const def = M.getHarmony(state.harmony) || M.HARMONIES[0];
    if (a.kind === 'metal') return { def, items: [], reason: 'metal' };
    if (a.neutral && def.id !== 'monochromatic') return { def, items: [], reason: 'neutral' };

    const colours = M.harmony(a.hex, def.id);
    const baseIndex = def.id === 'monochromatic' ? 2 : def.offsets.indexOf(0);
    const by = def.id === 'monochromatic' ? 'deltaE' : 'hue';

    const items = colours.map((target, i) => {
      const item = { role: def.roles[i] || '', target, index: i, isBase: i === baseIndex, sector: M.sectorOf(target) };
      if (item.isBase && state.paint) {
        item.selected = true;
        item.shown = target;
        return item;
      }
      const { match, alt } = bestPaint(target, by, state.paint);
      item.match = match;
      item.alt = alt;
      item.shown = match ? match.hex : target;
      return item;
    });
    return { def, items, reason: null, baseIndex };
  }

  // ---------- markup ----------

  function polar(radius, degrees) {
    const a = (degrees - 90) * Math.PI / 180;
    return [CX + radius * Math.cos(a), CY + radius * Math.sin(a)];
  }

  const fmt = n => Math.round(n * 100) / 100;

  function sectorPath(index) {
    const a0 = index * 30 - 15, a1 = index * 30 + 15;
    const [x0, y0] = polar(R_OUT, a0), [x1, y1] = polar(R_OUT, a1);
    const [x2, y2] = polar(R_IN, a1), [x3, y3] = polar(R_IN, a0);
    return `M${fmt(x0)} ${fmt(y0)} A${R_OUT} ${R_OUT} 0 0 1 ${fmt(x1)} ${fmt(y1)} ` +
      `L${fmt(x2)} ${fmt(y2)} A${R_IN} ${R_IN} 0 0 0 ${fmt(x3)} ${fmt(y3)} Z`;
  }

  function wheelSvg() {
    const sectors = M.SECTORS.map(s => `
        <path class="wheel-sector" data-index="${s.index}" d="${sectorPath(s.index)}" fill="${M.sectorHex(s.index)}"
          role="radio" aria-checked="false" tabindex="-1" aria-label="${s.name} (${s.type})"><title>${s.name} (${s.type})</title></path>`).join('');
    const labels = M.SECTORS.map(s => {
      const [x, y] = polar(R_LABEL, s.angle);
      const anchor = Math.abs(x - CX) < 4 ? 'middle' : x > CX ? 'start' : 'end';
      return `<text class="wheel-label wheel-label-${s.type}" x="${fmt(x)}" y="${fmt(y)}" text-anchor="${anchor}" dominant-baseline="middle">${s.name}</text>`;
    }).join('');
    return `
      <svg class="wheel-svg" viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="radiogroup"
        aria-label="Painter's colour wheel (RYB). Use the arrow keys to change hue.">
        <g class="wheel-sectors">${sectors}</g>
        <g class="wheel-labels" aria-hidden="true">${labels}</g>
        <circle class="wheel-centre" cx="${CX}" cy="${CY}" r="${R_IN - 8}" aria-hidden="true"></circle>
        <polygon class="wheel-polygon" points="" aria-hidden="true"></polygon>
        <g class="wheel-markers" aria-hidden="true"></g>
      </svg>`;
  }

  function shellHtml() {
    const radios = M.HARMONIES.map(h => `
          <label class="wheel-radio">
            <input type="radio" name="wheel-harmony" value="${h.id}"${h.id === state.harmony ? ' checked' : ''}>
            <span>${h.label}</span>
          </label>`).join('');

    return `
<section class="wheel-tab" aria-labelledby="wheel-title">
  <header class="wheel-header">
    <h2 id="wheel-title" class="wheel-title">Colour Wheel</h2>
    <p class="wheel-intro">Painter's colour wheel (RYB: red, yellow, blue). Choose a paint to find its
      complement and other harmonies, matched against the whole catalogue &mdash; ideal for planning a complementary
      underpainting before the final colours.</p>
  </header>
  <section class="wheel-card wheel-refs" aria-labelledby="wheel-refs-title">
    <div class="wheel-refs-bar">
      <h3 id="wheel-refs-title" class="wheel-card-title">Saved references</h3>
      <div class="wheel-refs-actions">
        <button type="button" id="wheel-save-btn" class="wheel-btn wheel-btn-primary" aria-haspopup="dialog">Save</button>
        <button type="button" id="wheel-load-btn" class="wheel-btn" aria-expanded="false" aria-controls="wheel-load-panel">Load</button>
      </div>
    </div>
    <p class="wheel-muted wheel-refs-hint">Save the current colour and harmony under a nickname, then load it again later.</p>
    <div id="wheel-load-panel" class="wheel-field wheel-combobox" hidden>
      <label for="wheel-ref-input">Saved reference nickname</label>
      <input id="wheel-ref-input" class="wheel-input" type="text" role="combobox" aria-autocomplete="list"
        aria-expanded="false" aria-controls="wheel-ref-listbox" autocomplete="off" spellcheck="false"
        placeholder="Type to search saved references">
      <ul id="wheel-ref-listbox" class="wheel-listbox" role="listbox" aria-label="Saved references" hidden></ul>
    </div>
    <p id="wheel-refs-status" class="wheel-refs-status" role="status" aria-live="polite"></p>
  </section>
  <dialog id="wheel-save-dialog" class="wheel-dialog" aria-labelledby="wheel-save-title">
    <form id="wheel-save-form" novalidate>
      <h3 id="wheel-save-title" class="wheel-card-title">Save reference</h3>
      <p id="wheel-save-summary" class="wheel-save-summary"></p>
      <div class="wheel-field">
        <label for="wheel-save-name">Nickname</label>
        <input id="wheel-save-name" class="wheel-input" type="text" maxlength="${MAX_NICKNAME}" autocomplete="off"
          spellcheck="false" placeholder="e.g. Blue knight cloak" aria-describedby="wheel-save-error">
        <p id="wheel-save-error" class="wheel-error" role="alert" hidden></p>
      </div>
      <div class="wheel-dialog-actions">
        <button type="button" id="wheel-save-cancel" class="wheel-btn">Cancel</button>
        <button type="submit" id="wheel-save-confirm" class="wheel-btn wheel-btn-primary">Save</button>
      </div>
    </form>
  </dialog>
  <div class="wheel-layout">
    <div class="wheel-col">
      <section class="wheel-card" aria-labelledby="wheel-step-colour">
        <h3 id="wheel-step-colour" class="wheel-card-title">1. Choose a colour</h3>
        <div class="wheel-field wheel-combobox">
          <label for="wheel-paint-input">Paint name, code or brand</label>
          <input id="wheel-paint-input" class="wheel-input" type="text" role="combobox" aria-autocomplete="list"
            aria-expanded="false" aria-controls="wheel-paint-listbox" autocomplete="off" spellcheck="false"
            placeholder="e.g. burnt red ak">
          <ul id="wheel-paint-listbox" class="wheel-listbox" role="listbox" aria-label="Matching paints" hidden></ul>
        </div>
        <div class="wheel-field-row">
          <div class="wheel-field">
            <label for="wheel-hex-input">HEX colour</label>
            <input id="wheel-hex-input" class="wheel-input" type="text" maxlength="7" spellcheck="false"
              autocomplete="off" placeholder="#RRGGBB" aria-describedby="wheel-hex-error">
            <p id="wheel-hex-error" class="wheel-error" hidden>Use a HEX colour like #7E3517.</p>
          </div>
          <div class="wheel-field wheel-field-picker">
            <label for="wheel-colour-picker">Picker</label>
            <input id="wheel-colour-picker" class="wheel-picker" type="color">
          </div>
        </div>
      </section>
      <section class="wheel-card" aria-labelledby="wheel-selected-title">
        <h3 id="wheel-selected-title" class="wheel-card-title">Selected colour</h3>
        <div id="wheel-selected" aria-live="polite"></div>
      </section>
      <figure class="wheel-card wheel-figure">
        ${wheelSvg()}
        <figcaption class="wheel-caption">Click a hue or use the arrow keys.
          <strong>Bold</strong> = primary, regular = secondary, <em>italic</em> = tertiary.</figcaption>
      </figure>
      <section class="wheel-card" aria-labelledby="wheel-mix-title">
        <h3 id="wheel-mix-title" class="wheel-card-title">Mix it from the primaries</h3>
        <div id="wheel-mix" aria-live="polite"></div>
      </section>
    </div>
    <div class="wheel-col">
      <fieldset class="wheel-card wheel-harmonies">
        <legend class="wheel-card-title">2. Harmony</legend>
        <div class="wheel-radio-group">${radios}
        </div>
      </fieldset>
      <section id="wheel-harmony-info" class="wheel-card wheel-harmony-info" aria-live="polite" aria-atomic="true"></section>
      <section class="wheel-card" aria-labelledby="wheel-paints-title">
        <h3 id="wheel-paints-title" class="wheel-card-title">3. Matching paints</h3>
        <p class="wheel-muted wheel-paints-hint">Searches the whole catalogue. When a paint tagged <span class="wheel-tag wheel-tag-owned">${OWNED_LABEL}</span> (one the author owns) is the same or close, it is shown first.</p>
        <div id="wheel-swatches"></div>
      </section>
      <section class="wheel-card" aria-labelledby="wheel-value-title">
        <h3 id="wheel-value-title" class="wheel-card-title">Value check (black &amp; white)</h3>
        <div id="wheel-value"></div>
      </section>
      <section id="wheel-underpainting-card" class="wheel-card" aria-labelledby="wheel-under-title">
        <h3 id="wheel-under-title" class="wheel-card-title">Underpainting suggestion</h3>
        <div id="wheel-underpainting"><p class="wheel-muted">Loading suggestions&hellip;</p></div>
      </section>
    </div>
  </div>
</section>`;
  }

  function engineErrorHtml() {
    return `
<section class="wheel-tab">
  <div class="wheel-card wheel-engine-error" role="alert">
    <h2 class="wheel-title">Colour engine unavailable</h2>
    <p>The colour library could not be loaded, so the colour wheel cannot run right now.
      Check your connection and reload the page. The rest of the site still works.</p>
  </div>
</section>`;
  }

  function note(text, type = 'info') {
    return `<p class="wheel-note wheel-note-${type}">${text}</p>`;
  }

  // ---------- renderers ----------

  function renderSelected(a) {
    const el = $('#wheel-selected');
    if (!el) return;
    const p = state.paint;
    const paintRow = p
      ? `${esc(displayName(p))} ${ownedTag(p)} <span class="wheel-muted">(${esc(p.Code)})</span>`
      : '<span class="wheel-muted">Custom colour</span>';
    const comp = a.noHue ? null : M.complement(a.hex);
    const compRow = comp
      ? `${chip(comp)} <code>${comp}</code> <span class="wheel-muted">${esc(sectorLabel(M.sectorOf(comp)))}</span>`
      : '<span class="wheel-muted">No hue complement</span>';

    const notes = [];
    if (a.kind === 'metal') {
      notes.push(note('Metallic paint: no hue complement. Shadows take their colour from the environment &mdash; see the underpainting suggestion.'));
    } else if (a.neutral) {
      notes.push(note('Neutral colour: no hue complement. Choose the shadow temperature instead (cool: + blue; warm: + brown). Only Monochromatic applies.'));
    } else if (a.nearNeutral) {
      notes.push(note('Almost neutral: the complement exists but is unreliable &mdash; think mainly in terms of temperature.', 'warning'));
    }
    if (a.kind === 'fluor') {
      notes.push(note('Fluorescent paint: it needs a white base to glow. Fluorescents are never suggested as matches.', 'warning'));
    } else if (a.kind === 'wash') {
      notes.push(note('Wash / shade: the complement is shown for reference only &mdash; washes are shading tools, not base colours.', 'warning'));
    }

    el.innerHTML = `
      <div class="wheel-selected-row">
        ${chip(a.hex, 'wheel-chip-lg')}
        <dl class="wheel-facts">
          <div><dt>Paint</dt><dd id="wheel-selected-paint">${paintRow}</dd></div>
          <div><dt>HEX</dt><dd><code id="wheel-selected-hex">${a.hex}</code></dd></div>
          <div><dt>Wheel hue</dt><dd>${esc(a.noHue ? 'Neutral / no hue' : sectorLabel(a.sector))}</dd></div>
          <div><dt>Value</dt><dd>${value100(a.hex)} / 100</dd></div>
          <div><dt>Complement (RYB)</dt><dd id="wheel-selected-complement">${compRow}</dd></div>
        </dl>
      </div>
      ${notes.join('')}`;
  }

  function renderHarmonyInfo() {
    const el = $('#wheel-harmony-info');
    if (!el) return;
    const def = M.getHarmony(state.harmony) || M.HARMONIES[0];
    const info = HARMONY_INFO[def.id];
    el.innerHTML = `
      <h3 id="wheel-harmony-title" class="wheel-card-title">${def.label}</h3>
      <p class="wheel-harmony-what">${esc(info.what)}</p>
      <dl class="wheel-harmony-details">
        <div><dt>Effect</dt><dd>${esc(info.effect)}</dd></div>
        <div><dt>Where to use it</dt><dd>${esc(info.use)}</dd></div>
        <div><dt>Tip</dt><dd>${esc(info.tip)}</dd></div>
      </dl>
      <p class="wheel-harmony-general">${esc(GENERAL_TIP)}</p>`;
  }

  function matchLine(m) {
    const diff = m.hueDiff === null ? '' : ` &middot; ${Math.round(m.hueDiff)}&deg; hue difference`;
    return `
      <p class="wheel-match-name">${esc(displayName(m.paint))} ${ownedTag(m.paint)}</p>
      <p class="wheel-match-meta">${esc(m.paint.Code)}${diff} &middot; &Delta;E2000 ${m.deltaE.toFixed(1)} &middot; ${m.value === 'similar' ? 'similar value' : m.value}</p>`;
  }

  function mixAdvice(item, plan) {
    if (item.index < plan.baseIndex) return 'Mix it: base + White or Ivory.';
    return 'Mix it: base + a darker paint of the same hue, or a touch of Black.';
  }

  function swatchCard(item, plan) {
    const mono = plan.def.id === 'monochromatic';
    const refLabel = mono ? 'Target' : 'RYB reference';
    let right;
    let body;

    if (item.selected) {
      right = `<figure class="wheel-swatch-fig">${chip(item.target, 'wheel-swatch')}<figcaption>Selected</figcaption></figure>`;
      body = `<p class="wheel-match-name">${esc(displayName(state.paint))} ${ownedTag(state.paint)}</p>
        <p class="wheel-match-meta">Selected paint</p>`;
    } else if (item.match) {
      right = `<figure class="wheel-swatch-fig">${chip(item.match.hex, 'wheel-swatch')}<figcaption>Matched paint</figcaption></figure>`;
      body = `<div class="wheel-match">${matchLine(item.match)}</div>`;
      if (item.alt) {
        const diff = item.alt.hueDiff === null ? '' : `, ${Math.round(item.alt.hueDiff)}&deg;`;
        body += `<p class="wheel-match-alt">Closest in the catalogue: ${esc(displayName(item.alt.paint))} (${esc(item.alt.paint.Code)}${diff}) ${ownedTag(item.alt.paint)}</p>`;
      }
    } else {
      right = '<figure class="wheel-swatch-fig"><span class="wheel-swatch wheel-swatch-empty" aria-hidden="true">?</span><figcaption>No close match</figcaption></figure>';
      body = `<p class="wheel-no-match">No close match in the catalogue &mdash; ${mono ? esc(mixAdvice(item, plan)) : `use the RYB reference <code>${item.target}</code>.`}</p>`;
    }

    return `
      <li class="wheel-swatch-card${item.isBase ? ' is-base' : ''}">
        <p class="wheel-swatch-role">${esc(item.role)}</p>
        <div class="wheel-swatch-pair">
          <figure class="wheel-swatch-fig">${chip(item.target, 'wheel-swatch')}<figcaption>${refLabel}<br><code>${item.target}</code></figcaption></figure>
          ${right}
        </div>
        <p class="wheel-swatch-hue">${esc(mono ? `Value ${value100(item.target)} / 100` : sectorLabel(item.sector))}</p>
        ${body}
      </li>`;
  }

  function renderSwatches(plan) {
    const el = $('#wheel-swatches');
    if (!el) return;
    if (plan.reason === 'metal') {
      el.innerHTML = note('Metallic paints have no hue complement, so there are no hue harmonies. See the underpainting suggestion below.');
      return;
    }
    if (plan.reason === 'neutral') {
      el.innerHTML = note('Neutral colours have no hue harmony. Try <strong>Monochromatic</strong>, or choose a warmer or cooler shadow.');
      return;
    }
    const empty = getPaints().length === 0 ? note('The paint catalogue is still loading&hellip;') : '';
    el.innerHTML = `${empty}<ul class="wheel-swatch-list">${plan.items.map(item => swatchCard(item, plan)).join('')}</ul>`;
  }

  function renderValue(a, plan) {
    const el = $('#wheel-value');
    if (!el) return;
    if (plan.reason === 'metal') {
      el.innerHTML = note('Metallic paints: the value changes with the reflected light, so check the painted piece in a B&amp;W photo.');
      return;
    }
    const items = plan.items.length ? plan.items : [{ role: 'Base', shown: a.hex, isBase: true }];
    const base = items.find(i => i.isBase) || items[0];
    const baseValue = M.valueOf(base.shown);
    const cells = items.map(i => {
      const grey = M.greyOf(i.shown);
      return `<li class="wheel-value-cell">${chip(grey, 'wheel-swatch')}<span class="wheel-value-role">${esc(i.role)}</span>
        <span class="wheel-value-num">${value100(i.shown)}</span></li>`;
    }).join('');
    const similar = items.filter(i => i !== base && Math.abs(M.valueOf(i.shown) - baseValue) < M.SIMILAR_VALUE_DELTA);
    let verdict = '';
    if (items.length > 1) {
      verdict = similar.length
        ? note(`Similar value to the base: ${esc(similar.map(i => i.role).join(', '))}. They won\u2019t read apart at a distance &mdash; make one lighter or darker.`, 'warning')
        : note('Good value contrast with the base.', 'ok');
    }
    el.innerHTML = `<p class="wheel-muted">Greys with the same value as each colour shown (the matched paint when there is one, otherwise the reference).</p>
      <ul class="wheel-value-row">${cells}</ul>${verdict}`;
  }

  function updateWheel(a, plan) {
    const svg = $('.wheel-svg');
    if (!svg) return;
    const angles = a.noHue ? [] : M.harmonyAngles(a.hex, plan.def.id);
    const selected = a.noHue || !a.sector ? -1 : a.sector.index;
    const members = angles.map(deg => M.sectorIndexOf(deg));
    if (selected >= 0) focusIndex = selected;

    svg.querySelectorAll('.wheel-sector').forEach(el => {
      const i = Number(el.dataset.index);
      el.setAttribute('aria-checked', String(i === selected));
      el.setAttribute('tabindex', i === focusIndex ? '0' : '-1');
      el.classList.toggle('is-selected', i === selected);
      el.classList.toggle('is-member', members.includes(i));
    });

    svg.querySelector('.wheel-centre').setAttribute('fill', a.hex);
    const points = angles.map(deg => polar(R_MID, deg).map(fmt).join(','));
    svg.querySelector('.wheel-polygon').setAttribute('points', points.length > 1 ? points.join(' ') : '');
    svg.querySelector('.wheel-markers').innerHTML = angles.map((deg, k) => {
      const [x, y] = polar(R_MID, deg);
      const fill = plan.def.id === 'monochromatic' ? a.hex : (plan.items[k] ? plan.items[k].target : a.hex);
      const base = k === (plan.def.id === 'monochromatic' ? 0 : plan.baseIndex);
      return `<circle class="wheel-marker${base ? ' is-base' : ''}" data-angle="${fmt(deg)}" cx="${fmt(x)}" cy="${fmt(y)}" r="${base ? 9 : 7}" fill="${M.normaliseHex(fill)}"></circle>`;
    }).join('');
  }

  function paintChips(codes) {
    if (!Array.isArray(codes) || !codes.length) return '';
    return `<span class="wheel-paint-chips">${codes.map(code => {
      const p = paintByCode(code);
      if (!p) return `<span class="wheel-paint-chip">${esc(code)}</span>`;
      return `<span class="wheel-paint-chip">${chip(p.Hex)}${esc(displayName(p))} ${ownedTag(p)}</span>`;
    }).join('')}</span>`;
  }

  function sourcesHtml(sources) {
    const links = (Array.isArray(sources) ? sources : [])
      .filter(s => s && safeUrl(s.url))
      .map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label || s.url)}</a>`);
    return links.length ? `<p class="wheel-sources">Sources: ${links.join(' &middot; ')}</p>` : '';
  }

  function entryHtml(entry, a) {
    const evidence = EVIDENCE_LABELS[entry.evidence] ? entry.evidence : 'test';
    const comp = a.noHue ? null : M.complement(a.hex);
    const row = (label, text, codes) => (text || (codes && codes.length))
      ? `<div><dt>${label}</dt><dd>${text ? `<span>${esc(text)}</span>` : ''}${paintChips(codes)}</dd></div>` : '';
    return `
      <div class="wheel-under">
        <p class="wheel-under-family"><strong>${esc(entry.family)}</strong>
          <span class="wheel-badge wheel-badge-${evidence}">${EVIDENCE_LABELS[evidence]}</span></p>
        <dl class="wheel-under-list">
          ${row('Paints for the final colour', '', entry.finalPaints)}
          ${row('Light base (highlights)', entry.lightBase, entry.lightBasePaints)}
          ${comp ? `<div><dt>Complement (RYB hue guide)</dt><dd>${chip(comp)} <code>${comp}</code> ${esc(sectorLabel(M.sectorOf(comp)))}</dd></div>` : ''}
          ${row('Shadow / underpainting', entry.shadow, entry.shadowPaints)}
          ${row('Caution', entry.caution)}
        </dl>
        ${sourcesHtml(entry.sources)}
      </div>`;
  }

  function renderUnderpainting() {
    const card = $('#wheel-underpainting-card');
    const el = $('#wheel-underpainting');
    if (!card || !el) return;
    if (underpaintingFailed) {
      card.hidden = true;
      return;
    }
    if (!underpaintingData) return;

    const a = analyse();
    const entries = underpaintingData.entries;
    const entry = M.findUnderpainting(entries, { hex: a.hex, paint: state.paint });
    let html;
    if (entry) {
      html = entryHtml(entry, a);
      const related = (entry.seeAlso || []).map(id => entries.find(e => e.id === id)).filter(Boolean);
      html += related.map(e => `<details class="wheel-details"><summary>See also: ${esc(e.family)}</summary>${entryHtml(e, a)}</details>`).join('');
    } else {
      const g = underpaintingData.generic || {};
      html = entryHtml({ ...g, family: g.family || 'General rule', finalPaints: [], lightBasePaints: [], shadowPaints: [] }, a);
    }
    el.innerHTML = `${html}
      <p class="wheel-footnote">Catalogue HEX values are approximations. Paint a test swatch of each bottle and try the
        scheme on a spare model first.</p>`;
  }

  function loadUnderpainting() {
    if (!underpaintingPromise) {
      underpaintingPromise = fetch(UNDERPAINTING_URL)
        .then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json();
        })
        .then(data => {
          if (!data || !Array.isArray(data.entries)) throw new Error('Invalid underpainting data');
          underpaintingData = data;
          return data;
        })
        .catch(err => {
          underpaintingFailed = true;
          console.warn('Underpainting suggestions unavailable:', err.message);
        });
    }
    return underpaintingPromise;
  }

  function renderMix(a) {
    const el = $('#wheel-mix');
    if (!el) return;
    if (a.kind === 'metal') {
      el.innerHTML = note('Metallic paints are not mixed from primaries.');
      return;
    }
    const recipe = M.mixRecipe(a.hex);
    const bar = recipe.order.map(p => ({ hex: p.hex, percent: p.percent, label: `${p.name} ${p.percent}%` }))
      .concat(recipe.white ? [{ hex: '#FFFFFF', percent: recipe.white.percent, label: `White ${recipe.white.percent}%` }] : []);
    const barLabel = `Mix proportions: ${bar.map(s => s.label).join(', ')}`;

    let ratio;
    if (!recipe.parts.length) ratio = 'Just white.';
    else if (recipe.parts.length === 1) ratio = `Pure ${recipe.parts[0].name.toLowerCase()}${recipe.white ? ', plus white' : ''}.`;
    else if (recipe.ratio) ratio = `About ${recipe.parts.map((p, i) => `${recipe.ratio[i]} ${p.name.toLowerCase()}`).join(' : ')}${recipe.white ? ', plus white' : ''}.`;
    else ratio = `${recipe.parts.map(p => `${p.percent}% ${p.name.toLowerCase()}`).join(', ')}${recipe.white ? ', plus white' : ''}.`;

    const steps = recipe.order.map(p => {
      const { match } = bestPaint(p.hex, 'hue', null);
      const paint = match
        ? `<p class="wheel-mix-paint">${chip(match.hex)} ${esc(displayName(match.paint))} ${ownedTag(match.paint)}</p>`
        : `<p class="wheel-mix-paint wheel-muted">No close paint &mdash; use a pure ${esc(p.name.toLowerCase())}.</p>`;
      return `
        <li class="wheel-mix-step" data-primary="${esc(p.id)}">
          <p class="wheel-mix-head">${chip(p.hex)} <strong>${esc(p.name)}</strong> <span class="wheel-mix-pct">${p.percent}%</span></p>
          <p class="wheel-mix-role">${esc(MIX_ROLES[p.role])}</p>
          ${paint}
        </li>`;
    }).join('');

    el.innerHTML = `
      <p class="wheel-mix-intro">A mixing recipe, not a harmony &mdash; like the classic &ldquo;brown = red + yellow + blue&rdquo; exercise.
        Steps are in layer order (complement first, then darkest to lightest), or premix them on the palette.</p>
      <div class="wheel-mix-bar" role="img" aria-label="${esc(barLabel)}">
        ${bar.map(s => `<span class="wheel-mix-seg" style="flex-basis:${s.percent}%;background:${s.hex}" title="${esc(s.label)}"></span>`).join('')}
      </div>
      <p class="wheel-mix-ratio">${esc(ratio)}</p>
      ${steps ? `<ol class="wheel-mix-steps">${steps}</ol>` : ''}
      ${recipe.white ? `<p class="wheel-mix-white">${chip('#FFFFFF')} <strong>White</strong> <span class="wheel-mix-pct">${recipe.white.percent}%</span>
        &mdash; mix it in to lighten (for glazes, thin with water instead).</p>` : ''}
      <p class="wheel-mix-foot">A simple starting point, not a pigment simulation: paints differ in strength, so add the
        stronger one (blue, then red) to the lighter one a little at a time.</p>`;
  }

  function update(source) {
    if (!root) return;
    const a = analyse();
    const plan = computePlan(a);

    const paintInput = $('#wheel-paint-input');
    if (paintInput && source !== 'typing') paintInput.value = state.paint ? displayName(state.paint) : '';
    const hexInput = $('#wheel-hex-input');
    if (hexInput && source !== 'hex') {
      hexInput.value = a.hex;
      setHexError(false);
    }
    const picker = $('#wheel-colour-picker');
    if (picker && source !== 'picker') picker.value = a.hex.toLowerCase();

    renderSelected(a);
    renderMix(a);
    renderHarmonyInfo();
    renderSwatches(plan);
    renderValue(a, plan);
    updateWheel(a, plan);
    renderUnderpainting();
  }

  // ---------- combobox ----------

  function searchPaints(query) {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    return getPaints()
      .filter(p => M.normaliseHex(p.Hex))
      .filter(p => {
        const haystack = `${p['Base Colour'] || ''} ${p.Code || ''} ${p.Manufacturer || ''}`.toLowerCase();
        return tokens.every(t => haystack.includes(t));
      })
      .sort((x, y) => (Number(M.isOwned(y)) - Number(M.isOwned(x))) || displayName(x).localeCompare(displayName(y)))
      .slice(0, MAX_OPTIONS);
  }

  /**
   * Accessible combobox (input + listbox) used by the paint search and the saved
   * references search. Options are queried inside its own listbox only.
   */
  function comboBox({ input, list, combo, idPrefix, getOptions, optionHtml, emptyHtml, onChoose, onBlur, openOnEmpty = false }) {
    let options = [];
    let active = -1;

    const emptyItem = html => `<li class="wheel-option-empty" role="option" aria-disabled="true" aria-selected="false">${html}</li>`;

    function open(query) {
      options = getOptions(query);
      active = -1;
      input.removeAttribute('aria-activedescendant');
      const empty = options.length ? '' : emptyHtml(query);
      list.innerHTML = empty
        ? emptyItem(empty)
        : options.map((item, i) => `
        <li id="${idPrefix}${i}" class="wheel-option" role="option" aria-selected="false" data-index="${i}">
          ${optionHtml(item)}
        </li>`).join('');
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }

    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }

    function highlight(index) {
      const items = list.querySelectorAll('.wheel-option');
      if (!items.length) return;
      active = (index + items.length) % items.length;
      items.forEach((el, i) => {
        el.setAttribute('aria-selected', String(i === active));
        el.classList.toggle('is-active', i === active);
      });
      const el = items[active];
      input.setAttribute('aria-activedescendant', el.id);
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    }

    function choose(index) {
      const item = options[index];
      if (!item) return;
      close();
      onChoose(item);
    }

    function refresh() {
      if (input.value.trim() || openOnEmpty) open(input.value);
      else close();
    }

    input.addEventListener('input', refresh);
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', e => {
      const isOpen = !list.hidden;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) open(input.value);
        highlight(active + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Enter') {
        if (!isOpen) return;
        e.preventDefault();
        if (active >= 0) choose(active);
        else if (options.length === 1) choose(0);
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        close();
      }
    });
    combo.addEventListener('focusout', () => {
      setTimeout(() => {
        if (!root || combo.contains(document.activeElement)) return;
        close();
        if (onBlur) onBlur();
      }, 120);
    });
    list.addEventListener('mousedown', e => e.preventDefault());
    list.addEventListener('click', e => {
      const option = e.target.closest('.wheel-option');
      if (option) choose(Number(option.dataset.index));
    });

    return { open, close, refresh, isOpen: () => !list.hidden };
  }

  function bindPaintCombo() {
    const input = $('#wheel-paint-input');
    const list = $('#wheel-paint-listbox');
    comboBox({
      input,
      list,
      combo: input.closest('.wheel-combobox'),
      idPrefix: 'wheel-opt-',
      getOptions: searchPaints,
      optionHtml: p => `
          ${chip(p.Hex)}
          <span class="wheel-option-text">
            <span class="wheel-option-name">${esc(displayName(p))}</span>
            <span class="wheel-option-meta">${esc(p.Code)} &middot; ${M.normaliseHex(p.Hex)}${M.isOwned(p) ? ` &middot; ${OWNED_LABEL}` : ''}</span>
          </span>`,
      emptyHtml: query => (getPaints().length
        ? `No paint matches &ldquo;${esc(query)}&rdquo;`
        : 'Paint catalogue is still loading&hellip;'),
      onChoose: paint => setColour(M.normaliseHex(paint.Hex), paint, 'paint'),
      onBlur: () => { input.value = state.paint ? displayName(state.paint) : ''; }
    });
  }

  // ---------- saved references ----------

  function harmonyLabel(id) {
    const def = M.getHarmony(id);
    return def ? def.label : id;
  }

  function setRefsStatus(text) {
    const el = $('#wheel-refs-status');
    if (el) el.textContent = text;
  }

  function referencesAvailable() {
    return typeof getColourReferences === 'function' && typeof saveColourReference === 'function';
  }

  /** Fetches the saved references once; later calls reuse the cached list. */
  function fetchReferences() {
    if (references) return Promise.resolve(references);
    if (referencesRequest) return referencesRequest;
    if (!referencesAvailable()) {
      referencesStatus = 'error';
      return Promise.resolve(null);
    }
    referencesStatus = 'loading';
    referencesRequest = getColourReferences()
      .then(rows => {
        references = (Array.isArray(rows) ? rows : [])
          .map(r => ({ ...r, hex: M.normaliseHex(r.hex) }))
          .filter(r => r.hex && typeof r.nickname === 'string' && r.nickname.trim());
        referencesStatus = 'ready';
        return references;
      })
      .catch(() => {
        referencesStatus = 'error';
        return null;
      })
      .finally(() => { referencesRequest = null; });
    return referencesRequest;
  }

  function referencePaint(ref) {
    if (!ref.paint_code) return null;
    const paint = paintByCode(ref.paint_code);
    return paint && M.normaliseHex(paint.Hex) === ref.hex ? paint : null;
  }

  function searchReferences(query) {
    if (!references) return [];
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    return references
      .filter(r => {
        const paint = referencePaint(r);
        const haystack = `${r.nickname} ${r.hex} ${harmonyLabel(r.harmony)} ${r.paint_code || ''} ${paint ? displayName(paint) : ''}`.toLowerCase();
        return tokens.every(t => haystack.includes(t));
      })
      .slice(0, MAX_OPTIONS);
  }

  function referenceEmptyHtml(query) {
    if (referencesStatus === 'loading') return 'Loading saved references&hellip;';
    if (referencesStatus === 'error') return 'Saved references are not available right now.';
    if (!references || !references.length) return 'No references saved yet.';
    return `No saved reference matches &ldquo;${esc(query)}&rdquo;`;
  }

  function applyReference(ref) {
    const radio = M.getHarmony(ref.harmony)
      ? root.querySelector(`input[name="wheel-harmony"][value="${ref.harmony}"]`)
      : null;
    if (radio) {
      state.harmony = ref.harmony;
      radio.checked = true;
    }
    setColour(ref.hex, referencePaint(ref), 'reference');
    const input = $('#wheel-ref-input');
    if (input) input.value = '';
    toggleLoadPanel(false);
    setRefsStatus(`Loaded \u201c${ref.nickname}\u201d.`);
  }

  function bindReferenceCombo() {
    const input = $('#wheel-ref-input');
    const list = $('#wheel-ref-listbox');
    refCombo = comboBox({
      input,
      list,
      combo: input.closest('.wheel-combobox'),
      idPrefix: 'wheel-ref-opt-',
      getOptions: searchReferences,
      optionHtml: r => {
        const paint = referencePaint(r);
        return `
          ${chip(r.hex)}
          <span class="wheel-option-text">
            <span class="wheel-option-name">${esc(r.nickname)}</span>
            <span class="wheel-option-meta">${r.hex} &middot; ${esc(harmonyLabel(r.harmony))}${paint ? ` &middot; ${esc(displayName(paint))}` : ''}</span>
          </span>`;
      },
      emptyHtml: referenceEmptyHtml,
      onChoose: applyReference,
      openOnEmpty: true
    });
  }

  function toggleLoadPanel(show) {
    const panel = $('#wheel-load-panel');
    const button = $('#wheel-load-btn');
    if (!panel || !button) return;
    panel.hidden = !show;
    button.setAttribute('aria-expanded', String(show));
    if (!show) {
      if (refCombo) refCombo.close();
      return;
    }
    const input = $('#wheel-ref-input');
    const request = fetchReferences();
    input.focus();
    refCombo.open(input.value);
    request.then(() => {
      if (root && !panel.hidden) refCombo.open(input.value);
    });
  }

  function showSaveError(message) {
    const error = $('#wheel-save-error');
    const input = $('#wheel-save-name');
    if (!error || !input) return;
    error.textContent = message || '';
    error.hidden = !message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function openSaveDialog() {
    const dialog = $('#wheel-save-dialog');
    if (!dialog) return;
    const harmony = M.getHarmony(state.harmony) || M.HARMONIES[0];
    $('#wheel-save-summary').innerHTML = `${chip(state.hex)}
      <span><strong>${state.hex}</strong> &middot; ${esc(harmony.label)}${state.paint ? ` &middot; ${esc(displayName(state.paint))}` : ''}</span>`;
    const input = $('#wheel-save-name');
    input.value = '';
    showSaveError('');
    const confirm = $('#wheel-save-confirm');
    confirm.disabled = false;
    confirm.textContent = 'Save';
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    input.focus();
    fetchReferences();
  }

  function closeSaveDialog() {
    const dialog = $('#wheel-save-dialog');
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  async function submitSave() {
    const input = $('#wheel-save-name');
    const confirm = $('#wheel-save-confirm');
    const nickname = input.value.replace(/\s+/g, ' ').trim();
    if (!nickname) {
      showSaveError('Enter a nickname.');
      input.focus();
      return;
    }
    const duplicate = `\u201c${nickname}\u201d is already saved. Choose another nickname.`;
    if (references && references.some(r => r.nickname.toLowerCase() === nickname.toLowerCase())) {
      showSaveError(duplicate);
      input.focus();
      return;
    }
    if (!referencesAvailable()) {
      showSaveError('Saved references are not available right now.');
      return;
    }

    const harmony = (M.getHarmony(state.harmony) || M.HARMONIES[0]).id;
    const paintCode = state.paint && state.paint.Code && M.normaliseHex(state.paint.Hex) === state.hex
      ? String(state.paint.Code)
      : null;
    showSaveError('');
    confirm.disabled = true;
    confirm.textContent = 'Saving\u2026';
    try {
      await saveColourReference({ nickname, hex: state.hex, harmony, paintCode });
      references = null;
      referencesStatus = 'idle';
      closeSaveDialog();
      setRefsStatus(`Saved \u201c${nickname}\u201d.`);
    } catch (err) {
      showSaveError(err && err.code === 'duplicate'
        ? duplicate
        : 'Could not save. Check your connection and try again.');
      input.focus();
    } finally {
      confirm.disabled = false;
      confirm.textContent = 'Save';
    }
  }

  function bindReferenceEvents() {
    bindReferenceCombo();
    $('#wheel-save-btn').addEventListener('click', openSaveDialog);
    $('#wheel-load-btn').addEventListener('click', () => toggleLoadPanel($('#wheel-load-panel').hidden));
    $('#wheel-save-cancel').addEventListener('click', closeSaveDialog);
    $('#wheel-save-form').addEventListener('submit', e => {
      e.preventDefault();
      submitSave();
    });
    $('#wheel-save-name').addEventListener('input', () => showSaveError(''));
    $('#wheel-load-panel').addEventListener('keydown', e => {
      if (e.key === 'Escape' && !refCombo.isOpen()) {
        e.preventDefault();
        toggleLoadPanel(false);
        $('#wheel-load-btn').focus();
      }
    });
  }

  function setHexError(show) {
    const input = $('#wheel-hex-input');
    const error = $('#wheel-hex-error');
    if (error) error.hidden = !show;
    if (input) {
      if (show) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  // ---------- events ----------

  function bindEvents() {
    bindPaintCombo();
    bindReferenceEvents();

    const hexInput = $('#wheel-hex-input');
    const applyHex = () => {
      const hex = M.normaliseHex(hexInput.value);
      if (hex) setColour(hex, null);
      else setHexError(true);
    };
    hexInput.addEventListener('input', () => {
      const raw = hexInput.value.trim().replace(/^#/, '');
      const hex = M.normaliseHex(hexInput.value);
      if (hex && raw.length === 6) {
        setHexError(false);
        setColour(hex, null, 'hex');
      }
    });
    hexInput.addEventListener('change', applyHex);
    hexInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyHex();
      }
    });

    const picker = $('#wheel-colour-picker');
    picker.addEventListener('input', () => {
      const hex = M.normaliseHex(picker.value);
      if (hex) setColour(hex, null, 'picker');
    });

    root.querySelectorAll('input[name="wheel-harmony"]').forEach(radio => {
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        state.harmony = radio.value;
        update('harmony');
      });
    });

    const svg = $('.wheel-svg');
    const selectSector = (index, focus) => {
      focusIndex = (index + 12) % 12;
      setColour(M.sectorHex(focusIndex), null, 'wheel');
      if (focus) {
        const el = svg.querySelector(`.wheel-sector[data-index="${focusIndex}"]`);
        if (el) el.focus();
      }
    };
    svg.addEventListener('click', e => {
      const sector = e.target.closest('.wheel-sector');
      if (sector) selectSector(Number(sector.dataset.index), false);
    });
    svg.addEventListener('keydown', e => {
      const sector = e.target.closest('.wheel-sector');
      if (!sector) return;
      const i = Number(sector.dataset.index);
      const moves = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: 11 };
      if (e.key in moves) {
        e.preventDefault();
        selectSector(moves[e.key], true);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectSector(i, true);
      }
    });
  }

  // ---------- public ----------

  /**
   * Renders the COLOUR WHEEL tab into the given container. Safe to call repeatedly;
   * the last selection is kept between tab switches.
   * @param {HTMLElement} container
   */
  function render(container) {
    if (!container) return;
    // Already showing a ready wheel here: keep the user's input and selection as they are
    if (root === container && state.initialised && container.querySelector('.wheel-tab')) return;
    root = container;
    if (!M.isReady()) {
      container.innerHTML = engineErrorHtml();
      return;
    }
    initState();
    container.innerHTML = shellHtml();
    bindEvents();
    update();
    loadUnderpainting().then(() => {
      if (root === container) renderUnderpainting();
    });
  }

  return Object.freeze({ render, HARMONY_INFO });
})();
