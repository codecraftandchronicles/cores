/* global ColourWheelMath, ColourWheel, DataService */
import { test, expect } from '@playwright/test';

const CULORI_URL = '**/npm/culori@4.0.2/bundled/culori.min.js';
const OWNED_LABEL = 'Author\u2019s kit';

/** Opens the COLOUR WHEEL tab and waits until the catalogue-backed default paint is shown. */
async function openWheel(page) {
  await page.goto('/#wheel');
  await expect(page.locator('#wheel-paint-input')).toHaveValue('AK Cadmium Red');
}

/** Serves a modified copy of data/colours.json. */
async function mockColours(page, transform) {
  await page.route('**/data/colours.json*', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: transform(data) });
  });
}

async function choosePaint(page, query) {
  const input = page.locator('#wheel-paint-input');
  await input.click();
  await input.fill(query);
  await expect(page.locator('#wheel-paint-listbox')).toBeVisible();
  await input.press('ArrowDown');
  await input.press('Enter');
}

test.describe('Colour wheel tab', () => {
  test('is the tab right after COLOURS and opens on click', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#results .card').first()).toBeVisible();

    const tabs = page.locator('#navMenu .tab-btn');
    await expect(tabs.nth(0)).toHaveAttribute('data-tab', 'colours');
    await expect(tabs.nth(1)).toHaveAttribute('data-tab', 'wheel');
    await expect(tabs.nth(1)).toHaveText('COLOUR WHEEL');

    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveClass(/active/);
    await expect(page).toHaveURL(/#wheel$/);
    await expect(page.locator('#wheel-title')).toBeVisible();
    await expect(page.locator('#mobileTabIndicator')).toHaveText('COLOUR WHEEL');
    await expect(page.locator('.search-controls')).toBeHidden();
  });

  test('opens from the #wheel deep link with Cadmium Red selected', async ({ page }) => {
    await openWheel(page);
    await expect(page.locator('[data-tab="wheel"]')).toHaveClass(/active/);
    await expect(page.locator('#wheel-selected-hex')).toHaveText('#E34234');
    await expect(page.locator('#wheel-selected-complement')).toContainText('#34E36C');
    await expect(page.locator('#wheel-harmony-title')).toHaveText('Complementary');
  });
});

test.describe('Colour wheel maths (RYB)', () => {
  test.beforeEach(async ({ page }) => {
    await openWheel(page);
  });

  test('complements match the verified RYB vectors', async ({ page }) => {
    const result = await page.evaluate(() => {
      const M = ColourWheelMath;
      return ['#E34234', '#f3e601', '#6C2E9C', '#F7D5B4', '#9A1115', '#0F437C', '#00FFFF', '#7E3517']
        .map(hex => M.complement(hex));
    });
    expect(result).toEqual(['#34E36C', '#6D01F3', '#979C2E', '#B4B6F7', '#149A11', '#7C380F', '#FF4000', '#176D7E']);
  });

  test('complement of the complement returns the original hue', async ({ page }) => {
    const worst = await page.evaluate(() => {
      const M = ColourWheelMath;
      const skip = ['AGRAX EARTHSHADE', 'STREAKING GRIME'];
      const paints = DataService.getColours()
        .filter(p => !skip.includes(p['Base Colour']) && M.complement(p.Hex));
      return Math.max(...paints.map(p => M.hueDiff(M.rybHue(M.complement(M.complement(p.Hex))), M.rybHue(p.Hex))));
    });
    expect(worst).toBeLessThanOrEqual(1);
  });

  test('every harmony has the expected swatch count and RYB angles', async ({ page }) => {
    const result = await page.evaluate(() => {
      const M = ColourWheelMath;
      const base = M.rybHue('#E34234');
      return M.HARMONIES.map(h => ({
        id: h.id,
        count: M.harmony('#E34234', h.id).length,
        offsets: M.harmonyAngles('#E34234', h.id).map(a => Math.round(((a - base) % 360 + 540) % 360 - 180))
      }));
    });
    expect(result).toEqual([
      { id: 'complementary', count: 2, offsets: [0, -180] },
      { id: 'split', count: 3, offsets: [0, 150, -150] },
      { id: 'analogous', count: 3, offsets: [-30, 0, 30] },
      { id: 'triadic', count: 3, offsets: [0, 120, -120] },
      { id: 'square', count: 4, offsets: [0, 90, -180, -90] },
      { id: 'rectangle', count: 4, offsets: [0, 60, -180, -120] },
      { id: 'monochromatic', count: 5, offsets: [0] }
    ]);

    const monoValues = await page.evaluate(() => {
      const M = ColourWheelMath;
      return M.harmony('#E34234', 'monochromatic').map(hex => M.valueOf(hex));
    });
    for (let i = 1; i < monoValues.length; i++) expect(monoValues[i]).toBeLessThan(monoValues[i - 1]);
  });

  test('neutrals have no complement and special paints are never match candidates', async ({ page }) => {
    const result = await page.evaluate(() => {
      const M = ColourWheelMath;
      const paints = DataService.getColours();
      const byName = name => paints.find(p => p['Base Colour'] === name);
      const neutrals = ['WHITE', 'BLACK', 'ASH GREY'].map(name => M.complement(byName(name).Hex));

      const forbidden = new Set();
      for (let i = 0; i < 12; i++) {
        for (const by of ['hue', 'deltaE']) {
          M.rankMatches(M.sectorHex(i), paints, { ownedOnly: false, by, limit: 0 })
            .forEach(m => { if (M.classifyPaint(m.paint) !== 'solid' || M.isNeutral(m.hex)) forbidden.add(m.paint['Base Colour']); });
        }
      }
      return {
        neutrals,
        forbidden: [...forbidden],
        kinds: ['STERLING SILVER', 'NULN OIL', 'FLUORESCENT YELLOW', 'FLUORESCENT BLUE'].map(n => M.classifyPaint(byName(n)))
      };
    });
    expect(result.neutrals).toEqual([null, null, null]);
    expect(result.forbidden).toEqual([]);
    expect(result.kinds).toEqual(['metal', 'wash', 'fluor', 'fluor']);
  });

  test('a duller paint does not beat a vivid one of similar hue', async ({ page }) => {
    const codes = await page.evaluate(() => {
      const M = ColourWheelMath;
      const paints = DataService.getColours();
      const yellowOf = hex => M.harmony(hex, 'triadic')[1];
      return [yellowOf('#E34234'), yellowOf(M.sectorHex(0))]
        .map(target => M.rankMatches(target, paints, { ownedOnly: false })[0].paint.Code);
    });
    // AK Light Yellow (AK17014), not AK Beige (AK11030), for the yellow of a red triad
    expect(codes).toEqual(['AK17014', 'AK17014']);
  });

  test('matches keep the value of the target, not just its hue', async ({ page }) => {
    const result = await page.evaluate(() => {
      const M = ColourWheelMath;
      const paints = DataService.getColours();
      return M.harmony('#7F6244', 'triadic').map(target => {
        const m = M.rankMatches(target, paints, { ownedOnly: false, by: 'hue' })[0];
        return { code: m.paint.Code, gap: Math.abs(M.valueOf(m.hex) - M.valueOf(target)) };
      });
    });
    // A mid brown's triad gets Burnt Red, Grass Green and Amethyst Blue, not light skin or mint tones
    expect(result.map(r => r.code)).toEqual(['AK11097', 'AK11140', 'AK11183']);
    for (const r of result) expect(r.gap).toBeLessThanOrEqual(0.25);
  });

  test('mixing recipe builds a brown from red, yellow and a little blue', async ({ page }) => {
    const result = await page.evaluate(() => {
      const M = ColourWheelMath;
      const summary = hex => {
        const r = M.mixRecipe(hex);
        return {
          parts: Object.fromEntries(r.parts.map(p => [p.id, { percent: p.percent, role: p.role }])),
          order: r.order.map(p => p.id),
          white: r.white ? r.white.percent : 0,
          ratio: r.ratio
        };
      };
      return { brown: summary('#7F6244'), yellow: summary(M.sectorHex(4)), grey: summary('#808080') };
    });

    const { brown, yellow, grey } = result;
    expect(brown.order).toEqual(['blue', 'red', 'yellow']);
    expect(brown.ratio).toEqual([2, 2, 1]);
    expect(brown.parts.blue.role).toBe('complement');
    expect(brown.parts.red.role).toBe('hue');
    expect(brown.parts.blue.percent).toBeLessThan(brown.parts.red.percent);
    expect(Math.abs(brown.parts.red.percent - brown.parts.yellow.percent)).toBeLessThanOrEqual(5);
    expect(brown.white).toBeGreaterThan(0);

    expect(yellow).toEqual({ parts: { yellow: { percent: 100, role: 'hue' } }, order: ['yellow'], white: 0, ratio: null });

    expect(grey.ratio).toEqual([1, 1, 1]);
    expect(Object.values(grey.parts).every(p => p.role === 'neutral')).toBe(true);
    expect(grey.white).toBeGreaterThan(0);
  });
});

test.describe('Colour wheel UI', () => {
  test('burnt red shows its complement with the closest paint from the author\'s kit', async ({ page }) => {
    await openWheel(page);
    await choosePaint(page, 'burnt red ak');

    await expect(page.locator('#wheel-selected-hex')).toHaveText('#7E3517');
    await expect(page.locator('#wheel-selected-paint')).toContainText('AK Burnt Red');
    await expect(page.locator('#wheel-selected-complement')).toContainText('#176D7E');

    const complement = page.locator('.wheel-swatch-card').nth(1);
    await expect(complement).toContainText('Complement');
    await expect(complement).toContainText('#176D7E');
    await expect(complement).toContainText('AK Light Prussian Blue');
    await expect(complement.locator('.wheel-tag-owned')).toHaveText(OWNED_LABEL);
    await expect(complement).not.toContainText('Owned');

    await expect(page.locator('#wheel-underpainting')).toContainText('Brown / leather');
    await expect(page.locator('#wheel-underpainting .wheel-badge-test').first()).toHaveText('Test it');
  });

  test('keeps what you are typing when the tab is synced again after page load', async ({ page }) => {
    await openWheel(page);
    const input = page.locator('#wheel-paint-input');
    await input.click();
    await input.fill('burnt red ak');
    await expect(page.locator('#wheel-paint-listbox')).toBeVisible();

    await page.evaluate(() => window.dispatchEvent(new Event('load')));
    // syncTabWithHash waits 10 ms, then switchTab waits TAB_SWITCH_DEBOUNCE (300 ms)
    await page.waitForTimeout(600);

    await expect(input).toHaveValue('burnt red ak');
    await expect(page.locator('#wheel-paint-listbox')).toBeVisible();
    await input.press('ArrowDown');
    await input.press('Enter');
    await expect(page.locator('#wheel-selected-hex')).toHaveText('#7E3517');
  });

  test('always searches the whole catalogue and shows the closest paint outside the author\'s kit untagged', async ({ page }) => {
    await mockColours(page, data => {
      data.colours.forEach(c => { c.Owned = c.Code === 'AK11097' ? 'True' : 'False'; });
      return data;
    });
    await openWheel(page);
    await expect(page.locator('.wheel-scope-btn')).toHaveCount(0);
    await choosePaint(page, 'burnt red');

    const complement = page.locator('.wheel-swatch-card').nth(1);
    await expect(complement).toContainText('AK Light Prussian Blue');
    await expect(complement).toContainText('Matched paint');
    await expect(complement.locator('.wheel-tag')).toHaveCount(0);
    await expect(complement).not.toContainText(/owned/i);
  });

  test('prefers a close paint from the author\'s kit over a closer catalogue paint', async ({ page }) => {
    await mockColours(page, data => {
      data.colours.push({ 'Base Colour': 'EXACT TEAL', Code: 'TEST-01', Manufacturer: 'Test', Hex: '#176D7E', Owned: 'False', Phase: 'Base' });
      return data;
    });
    await openWheel(page);
    await choosePaint(page, 'burnt red ak');

    const complement = page.locator('.wheel-swatch-card').nth(1);
    await expect(complement.locator('.wheel-match-name')).toContainText('AK Light Prussian Blue');
    await expect(complement.locator('.wheel-match-name')).toContainText(OWNED_LABEL);
    await expect(complement.locator('.wheel-match-alt')).toContainText('Closest in the catalogue: Test Exact Teal (TEST-01, 0°)');
    await expect(complement.locator('.wheel-match-alt .wheel-tag')).toHaveCount(0);
  });

  test('falls back to the RYB reference when nothing in the catalogue is close', async ({ page }) => {
    await mockColours(page, data => {
      data.colours = data.colours.filter(c => ['AK11085', 'AK11097'].includes(c.Code));
      return data;
    });
    await openWheel(page);
    await choosePaint(page, 'burnt red');

    const complement = page.locator('.wheel-swatch-card').nth(1);
    await expect(complement).toContainText('No close match in the catalogue');
    await expect(complement).toContainText('use the RYB reference #176D7E');
  });

  test('each harmony shows its own description and swatches', async ({ page }) => {
    await openWheel(page);
    const harmonies = await page.evaluate(() => ColourWheelMath.HARMONIES.map(h => ({
      id: h.id, label: h.label, count: h.roles.length, what: ColourWheel.HARMONY_INFO[h.id].what
    })));
    expect(harmonies).toHaveLength(7);

    for (const h of harmonies) {
      await page.locator(`input[name="wheel-harmony"][value="${h.id}"]`).check();
      await expect(page.locator('#wheel-harmony-title')).toHaveText(h.label);
      await expect(page.locator('.wheel-harmony-what')).toHaveText(h.what);
      await expect(page.locator('.wheel-swatch-card')).toHaveCount(h.count);
    }
    await expect(page.locator('.wheel-harmony-general')).toContainText('60-30-10');
  });

  test('neutral and metallic paints explain why there is no hue harmony', async ({ page }) => {
    await openWheel(page);
    await choosePaint(page, 'AK11001');
    await expect(page.locator('#wheel-selected-complement')).toHaveText('No hue complement');
    await expect(page.locator('#wheel-swatches')).toContainText('Neutral colours have no hue harmony');
    await expect(page.locator('.wheel-polygon')).toHaveAttribute('points', '');

    await choosePaint(page, 'sterling');
    await expect(page.locator('#wheel-swatches')).toContainText('Metallic paints have no hue complement');
    await expect(page.locator('#wheel-underpainting')).toContainText('Steel / silver');
    const source = page.locator('#wheel-underpainting .wheel-sources a').first();
    await expect(source).toHaveAttribute('href', /^https:\/\//);
    await expect(source).toHaveAttribute('rel', /noopener/);
  });

  test('HEX input updates the selection and flags invalid values', async ({ page }) => {
    await openWheel(page);
    const hex = page.locator('#wheel-hex-input');
    await hex.fill('#0F437C');
    await expect(page.locator('#wheel-selected-complement')).toContainText('#7C380F');
    await expect(page.locator('#wheel-selected-paint')).toHaveText('Custom colour');

    await hex.fill('zz');
    await hex.press('Enter');
    await expect(page.locator('#wheel-hex-error')).toBeVisible();
    await expect(hex).toHaveAttribute('aria-invalid', 'true');
  });

  test('mixing card shows a brown as blue, then red, then yellow with catalogue paints', async ({ page }) => {
    await openWheel(page);
    await page.locator('#wheel-hex-input').fill('#7F6244');

    const mix = page.locator('#wheel-mix');
    await expect(mix.locator('.wheel-mix-ratio')).toHaveText('About 2 red : 2 yellow : 1 blue, plus white.');
    const steps = mix.locator('.wheel-mix-step');
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toHaveAttribute('data-primary', 'blue');
    await expect(steps.nth(0)).toContainText('complementary underpainting');
    await expect(steps.nth(0)).toContainText('AK Ultramarine');
    await expect(steps.nth(1)).toHaveAttribute('data-primary', 'red');
    await expect(steps.nth(1)).toContainText('AK Cadmium Red');
    await expect(steps.nth(2)).toHaveAttribute('data-primary', 'yellow');
    await expect(steps.nth(2)).toContainText('AK Light Yellow');
    await expect(mix.locator('.wheel-mix-white')).toContainText('White');
    await expect(mix.locator('.wheel-mix-seg')).toHaveCount(4);

    await page.locator('input[name="wheel-harmony"][value="triadic"]').check();
    await expect(page.locator('.wheel-harmony-what')).toContainText('not a mixing recipe');

    await choosePaint(page, 'sterling');
    await expect(mix).toHaveText('Metallic paints are not mixed from primaries.');
  });

  test('wheel sectors and harmony radios work with the keyboard', async ({ page }) => {
    await openWheel(page);
    const checked = page.locator('.wheel-sector[aria-checked="true"]');
    await expect(checked).toHaveAttribute('data-index', '0');

    await page.locator('.wheel-sector[tabindex="0"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect(checked).toHaveAttribute('data-index', '1');
    await expect(page.locator('.wheel-sector[data-index="1"]')).toBeFocused();
    await expect(page.locator('#wheel-selected-hex')).toHaveText('#EC4913');

    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(checked).toHaveAttribute('data-index', '11');

    const first = page.locator('input[name="wheel-harmony"][value="complementary"]');
    await first.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('input[name="wheel-harmony"][value="split"]')).toBeChecked();
    await expect(page.locator('#wheel-harmony-title')).toHaveText('Split complementary');
  });

  test('escapes paint data from the catalogue', async ({ page }) => {
    await mockColours(page, data => {
      data.colours.push({
        'Base Colour': '<img src=x onerror="window.__wheelXss=1">',
        Code: 'XSS-1',
        Manufacturer: 'Evil',
        Hex: '#7E3517',
        Owned: 'True',
        Phase: 'Base'
      });
      return data;
    });
    await openWheel(page);
    await choosePaint(page, 'xss-1');

    await expect(page.locator('#wheel-selected-paint')).toContainText('<Img Src=X');
    expect(await page.locator('.wheel-tab img').count()).toBe(0);
    expect(await page.evaluate(() => window['__wheelXss'])).toBeUndefined();
  });

  test('shows a friendly message when the colour engine cannot load', async ({ page }) => {
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route(CULORI_URL, route => route.abort());

    await page.goto('/#wheel');
    await expect(page.locator('.wheel-engine-error')).toContainText('Colour engine unavailable');
    expect(errors).toEqual([]);

    await page.locator('[data-tab="colours"]').click();
    await expect(page.locator('#results .card').first()).toBeVisible();
  });

  test('hides the underpainting card when its data cannot load', async ({ page }) => {
    await page.route('**/data/underpainting.json*', route => route.fulfill({ status: 500, body: 'error' }));
    await openWheel(page);
    await expect(page.locator('#wheel-underpainting-card')).toBeHidden();
    await expect(page.locator('#wheel-swatches .wheel-swatch-card')).toHaveCount(2);
  });

  test('fits a 375px wide screen without horizontal scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openWheel(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

/**
 * Mocks the Supabase saved-references endpoints.
 * Returns the parsed bodies of the save requests that reached the server.
 */
async function mockReferences(page, { list = [], listStatus = 200, saveStatus = 204 } = {}) {
  const saves = [];
  await page.route('**/rest/v1/rpc/save_colour_reference', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    saves.push(request.postDataJSON());
    return route.fulfill({ status: saveStatus, headers: CORS, body: saveStatus === 409 ? '{"code":"23505"}' : '' });
  });
  await page.route('**/rest/v1/colour_references*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (listStatus !== 200) return route.fulfill({ status: listStatus, headers: CORS, body: '{}' });
    return route.fulfill({ status: 200, headers: CORS, json: list });
  });
  return saves;
}

test.describe('Colour wheel saved references', () => {
  async function openSaveDialog(page) {
    await page.locator('#wheel-save-btn').click();
    await expect(page.locator('#wheel-save-dialog')).toBeVisible();
    await expect(page.locator('#wheel-save-name')).toBeFocused();
  }

  test('saves the current colour and harmony under a nickname', async ({ page }) => {
    const saves = await mockReferences(page);
    await openWheel(page);
    await page.locator('#wheel-hex-input').fill('#3153DD');
    await page.locator('input[name="wheel-harmony"][value="triadic"]').check();

    await openSaveDialog(page);
    await expect(page.locator('#wheel-save-summary')).toContainText('#3153DD');
    await expect(page.locator('#wheel-save-summary')).toContainText('Triadic');
    await page.locator('#wheel-save-name').fill('  Blue   knight ');
    await page.locator('#wheel-save-confirm').click();

    await expect(page.locator('#wheel-save-dialog')).toBeHidden();
    await expect(page.locator('#wheel-refs-status')).toHaveText('Saved \u201cBlue knight\u201d.');
    expect(saves).toEqual([{ p_nickname: 'Blue knight', p_hex: '#3153DD', p_harmony: 'triadic', p_paint_code: null }]);
  });

  test('keeps the dialog open when the nickname is empty or already taken', async ({ page }) => {
    const saves = await mockReferences(page, { saveStatus: 409 });
    await openWheel(page);
    await openSaveDialog(page);
    await expect(page.locator('#wheel-save-summary')).toContainText('AK Cadmium Red');

    await page.locator('#wheel-save-confirm').click();
    await expect(page.locator('#wheel-save-error')).toHaveText('Enter a nickname.');
    await expect(page.locator('#wheel-save-name')).toHaveAttribute('aria-invalid', 'true');
    expect(saves).toEqual([]);

    await page.locator('#wheel-save-name').fill('Red cloak');
    await page.locator('#wheel-save-name').press('Enter');
    await expect(page.locator('#wheel-save-error')).toHaveText('\u201cRed cloak\u201d is already saved. Choose another nickname.');
    await expect(page.locator('#wheel-save-dialog')).toBeVisible();
    expect(saves).toEqual([{ p_nickname: 'Red cloak', p_hex: '#E34234', p_harmony: 'complementary', p_paint_code: 'AK11085' }]);

    await page.locator('#wheel-save-cancel').click();
    await expect(page.locator('#wheel-save-dialog')).toBeHidden();
    await expect(page.locator('#wheel-refs-status')).toHaveText('');
  });

  test('loads a saved reference by typing its nickname', async ({ page }) => {
    await mockReferences(page, {
      list: [
        { nickname: 'Blue knight', hex: '#3153DD', harmony: 'triadic', paint_code: null },
        { nickname: 'Burnt leather', hex: '#7E3517', harmony: 'split', paint_code: 'AK11097' },
        { nickname: '<img src=x onerror="window.__refXss=1">', hex: '#00FF00', harmony: 'square', paint_code: null }
      ]
    });
    await openWheel(page);
    await expect(page.locator('#wheel-load-panel')).toBeHidden();

    await page.locator('#wheel-load-btn').click();
    await expect(page.locator('#wheel-load-btn')).toHaveAttribute('aria-expanded', 'true');
    const input = page.locator('#wheel-ref-input');
    const list = page.locator('#wheel-ref-listbox');
    await expect(input).toBeFocused();
    await expect(list.locator('.wheel-option')).toHaveCount(3);
    expect(await list.locator('img').count()).toBe(0);
    expect(await page.evaluate(() => window['__refXss'])).toBeUndefined();

    await input.fill('zzz');
    await expect(list).toContainText('No saved reference matches \u201czzz\u201d');

    await input.fill('burnt');
    await expect(list.locator('.wheel-option')).toHaveCount(1);
    await expect(list).toContainText('Split complementary');
    await input.press('ArrowDown');
    await input.press('Enter');

    await expect(page.locator('#wheel-load-panel')).toBeHidden();
    await expect(page.locator('#wheel-refs-status')).toHaveText('Loaded \u201cBurnt leather\u201d.');
    await expect(page.locator('#wheel-selected-hex')).toHaveText('#7E3517');
    await expect(page.locator('#wheel-paint-input')).toHaveValue('AK Burnt Red');
    await expect(page.locator('input[name="wheel-harmony"][value="split"]')).toBeChecked();
    await expect(page.locator('#wheel-harmony-title')).toHaveText('Split complementary');
    await expect(page.locator('.wheel-swatch-card')).toHaveCount(3);
    await expect(page.locator('#wheel-paint-listbox')).toBeHidden();
  });

  test('explains when saved references cannot be loaded', async ({ page }) => {
    await mockReferences(page, { listStatus: 404 });
    await openWheel(page);
    await page.locator('#wheel-load-btn').click();
    await expect(page.locator('#wheel-ref-listbox')).toContainText('Saved references are not available right now.');
  });
});
