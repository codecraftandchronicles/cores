# Colour and Effects Catalogue

A dependency-free static SPA for browsing paint catalogues, textures, bench-test data, and project build logs.

## Tech Stack

- **Frontend**: Vanilla JavaScript (ES6+), HTML5, CSS3
- **Styling**: Bootstrap 5.3 (tooltips only), custom CSS, dark theme
- **Colour maths**: [Culori](https://culorijs.org/) 4.0.2 (CDN, pinned with SRI) — used only by the Colour Wheel tab
- **Data**: JSON files (colours.json, effects.json, projects.json, tools.json, underpainting.json)
- **Testing**: Playwright (Node.js + bare HTTP server on port 3000)
- **Analytics**: GoatCounter
- **Icons**: Bootstrap Icons, Font Awesome 6
- **Fonts**: Cinzel Decorative, Cormorant Garamond (Google Fonts)
- **Build**: None — no bundlers, transpilers, or framework scaffolding

## Architecture Overview

Single-page application with these main tabs (state-driven routing via `window.location.hash`):

| Tab | Content | Behaviour |
|-----|---------|-----------|
| **Colours** | Searchable colour index | Filters by temperature, phase, saturation, manufacturer |
| **Colour Wheel** (`#wheel`) | Painter's (RYB) colour wheel | Pick one of your paints, a HEX or a wheel sector; shows the harmony, your closest paints, a value check and an underpainting suggestion |
| **Effects** | Searchable texture/effect index | Global search + field-specific filters |
| **Projects** | Accordion-style project log | Links materials to colour/effect/tool codes; images from `img/projects/` |
| **Putty** | Static utility reference | Injected HTML; no filtering |

**Core state** (`js/app.js`):
- `currentTab`: active tab key
- `currentFilteredResults`: last search results
- `colorMap`: lookup table for hex codes by colour name
- All datasets loaded in parallel on `DOMContentLoaded` via `PageLoad()`

**Data flow**: `performSearch()` → filter active dataset → `sortResults()` → `displayResults()`

### Colour Wheel tab

A painting-oriented colour wheel for complementary underpainting with acrylics (miniatures, busts, dioramas, canvases).

- **RYB only.** Hues are rotated on the painter's wheel (red ↔ green, blue ↔ orange, yellow ↔ violet). There is no RGB/screen complement.
- **Seven harmonies:** Complementary, Split complementary, Analogous, Triadic, Square, Rectangle and Monochromatic. Each one comes with a short description of what it is for.
- **Whole catalogue, author's kit first:** every harmony colour is matched against the whole catalogue (the guide's paint list, which also holds paints the author wants to buy or that were recommended). If a paint the author owns (`Owned` in `colours.json`) is the same or close, it is shown first, tagged **Author's kit**, with the closest catalogue paint as a note when it is a different one. Other paints carry no tag, because visitors don't own the catalogue. A match must be close in hue **and** in value (lightness), so a mid brown is never matched to a light skin tone. If nothing in the catalogue is close, the RYB reference HEX is shown. Metallics, washes, fluorescents and neutrals are never suggested as matches.
- **Mix it from the primaries:** a starting recipe to mix the selected colour from red, yellow and blue plus white, matched to catalogue paints. It is the classic "brown = red + yellow + a little blue" exercise, which is a mixing recipe, not the Triadic harmony. Steps follow the layer order: the complement-side primary first (complementary underpainting), then the others from darkest to lightest. For a mid brown this gives blue, then red, then yellow, at about 2 red : 2 yellow : 1 blue.
- **Underpainting suggestion:** curated advice from `data/underpainting.json`, with evidence badges and sources. The section is hidden if the file cannot load.
- **Saved references (Save / Load):** **Save** opens a dialog that asks for a nickname and stores the current colour, harmony and selected paint (if any) in Supabase. **Load** opens a search box; type part of a nickname, HEX, harmony or paint, then pick a reference to restore its colour, paint and harmony.
  - The list is shared and public, like the paint votes: anyone using the site can read it and add to it.
  - Nicknames are unique (case-insensitive) and limited to 60 characters. The table is capped at 1000 rows.
  - References cannot be renamed or deleted from the site; do that in the Supabase dashboard.
  - **Setup:** run `sql/colour_references.sql` once in the Supabase SQL Editor. It creates the `colour_references` table (read-only for the anon key, protected by RLS) and the `save_colour_reference` RPC, which validates every insert. Until it is run, Save and Load show a friendly "not available" message.
- **Files:**
  - `js/colour-wheel-math.js` (`ColourWheelMath`, pure functions);
  - `js/colour-wheel.js` (`ColourWheel.render(container)`, UI);
  - `js/supabase-client.js` (`getColourReferences`, `saveColourReference`);
  - `sql/colour_references.sql`;
  - `data/underpainting.json`.
- **Dependency:** Culori 4.0.2, loaded from jsDelivr with an SRI hash. ΔE2000 uses Culori's `lab65` mode. If Culori fails to load, the tab shows "Colour engine unavailable" and the rest of the site keeps working.

## How to Run

### Environment Configuration

Tests automatically detect the environment via the `.env` file:

```bash
# .env (default - local development)
TEST_BASE_URL=http://127.0.0.1:5500

# To test production (GitHub Pages), uncomment and use:
# TEST_BASE_URL=https://codecraftandchronicles.github.io/cores/
```

For manual browsing, open `index.html` directly in a browser (file:// protocol; some features may be restricted).

## Running Tests

### Environment-Based Test Commands

**Test against local development (default):**
```bash
npm run test:local
# or just: npm test
```

**Test against production (GitHub Pages):**
```bash
npm run test:production
```

**Test with specific single file:**
```bash
Test_BASE_URL=http://127.0.0.1:5500 npx playwright test tests/search-form.spec.js
```

**Test with grep pattern:**
```bash
npm run test:local -- --grep "search by Base Colour"
```

**Full E2E test suite (uses .env TEST_BASE_URL):**
```bash
npm test
```

Configuration is read from `playwright.config.js` which respects the `TEST_BASE_URL` environment variable (defaults to `http://127.0.0.1:5500`).

## CI/CD Pipeline

### GitHub Actions

Pushes to `main`, `develop`, `features/**`, and `fix/**`, as well as pull requests targeting `main` or `develop`, run the **Test Suite** workflow (`.github/workflows/test.yml`) on Ubuntu 24.04 with Node.js 24.

```yaml
Trigger: push (main, develop, features/**, fix/**) + pull_request (main, develop)
Steps:
  1. Checkout code
  2. Setup Node.js 24
  3. Install dependencies (npm ci)
  4. Install Playwright browsers
  5. Run all tests (npx playwright test)
  6. Upload test results artifact
```

**Test results are archived** (30-day retention) and visible in PR checks.

### cPanel FTPS deployment

After the test job passes, pushes to `develop` can deploy `index.html`, `css/`, `js/`, `data/`, and `img/` to cPanel over explicit FTPS. The deployment account must be restricted to the subdomain's document root because the workflow deploys to the account's FTP root (`./`). Only files tracked by the deployment action are eligible for stale-file removal; unrelated cPanel files are not included in the staged deployment.

Before enabling the first production deployment:

1. Back up the cPanel document root and verify the FTP account opens at that exact directory.
2. Add these repository **Actions secrets**: `CPANEL_FTP_SERVER`, `CPANEL_FTP_USERNAME`, and `CPANEL_FTP_PASSWORD`.
3. Add the repository **Actions variable** `CPANEL_FTPS_DEPLOY_ENABLED` with value `true` to enable automatic deployment.

The FTPS connection uses port `21` with strict certificate validation. Do not store FTP credentials in repository files.

### Workflow File

Location: `.github/workflows/test.yml`

To modify CI/CD (e.g., add new test patterns, change Node version, add linting):
1. Edit `.github/workflows/test.yml`
2. Commit and push
3. Workflow runs on next push/PR

### Passing Checks

PRs can only merge when:
- ✅ All Playwright tests pass
- ✅ No console errors
- ✅ Code review approved

To debug CI failures:
1. Review **Test Results** artifact in Actions tab
2. Run failed tests locally: `npx playwright test --grep "failed test name"`
3. Fix code and push — CI re-runs automatically

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for:
- Git workflow (branch strategy, commit conventions)
- Local testing requirements
- Code standards (security, constants, CSS)
- PR process and review checklist

Key points:
- Set local git identity before committing: `git config --local user.name "Your Name"`
- Always run `npx playwright test` before pushing
- Use constants (`FIELD_KEYS`, `TAB_NAMES`) instead of magic strings
- Apply security functions (`escapeHtml`, `isValidUrl`, `isValidImageFilename`) to all dynamic content
- Write tests for new features and bug fixes

### QA Agent (Testing)

This repo includes a custom **QA Agent** persona for writing and validating tests.

**Use the QA Agent to:**
- Write new Playwright E2E tests for feature scenarios
- Add security payload tests (XSS, URL validation, filename validation)
- Cover error paths and edge cases
- Run test suite and analyze results
- Report test coverage gaps

**The QA Agent will NOT:**
- Modify source code (js/app.js, css/style.css, index.html)
- Delete or modify failing tests
- Skip security validation

**To invoke:**
```
@QA Agent: Add error path tests for missing colour data
@QA Agent: Write security payload tests for XSS in Complementary field
```

See `.github/agents/QA Agent.agent.md` for full test patterns and examples.

### Default Dev Agent (Development)

The default agent handles feature work, refactoring, and bug fixes.

**Key control points to reference:**
- `.instructions.md` — Centralized guardrails, security requirements, code standards
- `FIELD_KEYS`, `TAB_NAMES` constants (js/app.js lines 8-37) — use instead of magic strings
- `escapeHtml()` function (js/app.js line 863) — required for all HTML rendering
- `isValidUrl()` function (js/app.js line 875) — validates http(s) only
- `isValidImageFilename()` function (js/app.js line 883) — blocks path traversal

**Framework restrictions:**
- ❌ No React, Vue, Svelte, Astro, frameworks
- ❌ No Webpack, Vite, bundlers, transpilers
- ✅ Vanilla JavaScript (ES6+) only
- ✅ CDN dependencies only

**To invoke:**
```
Consolidate global state into APP_STATE object
Extract duplicate projectSort function
Add semantic HTML/ARIA to index.html
```

See `.instructions.md` for complete code standards and conventions.

## Adding a New Data Field

1. Add property to relevant JSON file (`data/colours.json`, etc.)
2. If searchable: ensure it is **not** in `fieldsToIgnoreEN` (`js/app.js`)
3. If custom rendering: add case in `createCard()` or `createProjectCard()`
4. Add mobile override to `css/style.css` if new layout element

