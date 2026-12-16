# Dropper — the mechanism

**16 December 2026.** The scenes are [`journey.md`](journey.md); the walk is [`phases.md`](phases.md). Checked against the codebase before writing so every piece reuses what already exists.

---

## What exists to build on

- **Perceptual swatches & ΔE (`packages/core/src/mood-swatches.ts`):** `rgbToLab`, `deltaE` (CIE76 in CIE L\*a\*b\* D65), deterministic k-means `swatchesFromRgba`, `parseMoodSwatches`, `formatMoodSwatches`, and `SWATCHES_ROUTE` (`/api/m/mood/swatches`) already ship in core and the mood module.
- **Spoken colour vocabulary (`packages/core/src/colour.ts`):** `spokenColour(hex)` maps hex strings to the closed 11-word spoken set (`SPOKEN_COLOURS`). `colour.ts` deliberately refuses pixels on the fly so web and CLI never disagree; Dropper honours that exact contract by storing extracted swatches as item data (`colorSwatches` / `moodSwatches`) rather than inventing browser-only heuristics.
- **Canonical canvas surfaces (`packages/core/src/textsurfaces.ts`, `packages/core/src/textcolour.ts`):** `TEXT_SURFACES` and `TEXT_COLOUR_SHADES` already carry the exact hex values of sticky papers (`yellow`, `pink`, `blue`, `green`, `grey`) and named text colours (`red..grey`).
- **Contrast math (`packages/core/src/contrast.ts`):** `parseHex`, `luminance`, `contrastRatio`, `passesContrast`, `CONTRAST_BODY` (4.5), and `CONTRAST_UI` (3.0) already compute WCAG 2.2 ratios in core.
- **Governing design system (`packages/core/src/designmd.ts`, `packages/core/src/memory.ts`):** `parseDesign` and `governingDesign` resolve a canvas's `DESIGN.md` tokens (`tokens.colors`).
- **Lazy web chrome (`packages/web/src/components/LazyPanels.tsx`, `packages/web/src/components/CanvasTools.tsx`):** Rail tools live in `CanvasTools.tsx`; occasional HUDs use `lazyWhen` so first-paint bundle size stays untouched.

---

## 1. Zero new op types — canonical item colour signatures

An item's colours come from two places, resolved by one pure function `itemColorSwatches(item, extra?)` in `@isocan/core/dropper`:

1. **Stored swatch properties (images, HTML screens, SVGs, indexed items):**
   - `properties.colorSwatches` (canonical JSON array of `{ hex, share }`, up to 6 entries, identical schema to `moodSwatches`) — written by `isocan color index` or on browser sampling/indexing via existing `item.update` / `item.setProperty`.
   - `properties.moodSwatches` (already written by `isocan mood keep` on kept mood-board tiles) — read automatically as a fallback so existing mood boards resonate immediately with zero migration.
2. **Intrinsic item properties (always available, no indexing required):**
   - `properties.paper` / `properties.areaTint` → canonical hex from `TEXT_SURFACES.light.papers`
   - `properties.textColor` → exact `#hex` if literal, else canonical shade from `TEXT_COLOUR_SHADES`
   - `properties.ink` → spoken colour mapped to representative hex when no explicit `colorSwatches` exist
   - Optional caller-supplied text/blob colours (e.g. hex literals extracted from HTML/CSS/SVG/DESIGN.md blobs by `extractHexSwatchesFromText(source)` in core).

Why this preserves isomorphism:
- **No browser-only truth.** Any cached `colorSwatches` property is an ordinary item property in the op log, visible to every collaborator and every CLI command.
- **No new op vocabulary.** `item.setProperty` already writes `colorSwatches` and participates in undo/redo and replication.

---

## 2. Core engine (`@isocan/core/dropper`)

One subpath export (`packages/core/src/dropper.ts`) owns every pure computation so web and CLI cannot disagree:

- **Normalization & parsing:** `normalizeHex(input)` (accepts `#rgb`, `#rrggbb`, bare `rrggbb`, or spoken/CSS shorthands).
- **Text/code swatch extraction:** `extractHexSwatchesFromText(text)` scans HTML, CSS, SVG, or `DESIGN.md` text for `#rgb`/`#rrggbb` and `rgb(r, g, b)` literals, weights them by frequency, merges near-duplicates within `ΔE < 6`, and returns up to 6 `{ hex, share }` swatches.
- **Canvas resonance:** `findResonantItems(canvas, queryHexOrSwatches, opts?)` computes minimum perceptual CIE L\*a\*b\* `deltaE` between the query colour(s) and each canvas item's swatches (excluding trashed/empty items), returning sorted matches with `{ itemId, title, minDeltaE, matchedHex, source }`. Default threshold: `DEFAULT_RESONANCE_DELTA_E = 18` (matching the Board critic's off-board boundary in `packages/modules/mood`).
- **Design-system token match & drift:** `matchDesignTokens(hex, tokens)` parses all hex-resolvable entries in `DESIGN.md` `tokens.colors`, ranks them by `deltaE`, and classifies the match as `exact` (`ΔE ≤ 5`), `close` (`ΔE ≤ 15`), or `off-system` (`ΔE > 15`).
- **Local colour reverse-engineering (`inspectColor(hex, designTokens?)`):**
  - **Color spaces:** sRGB, HSL, CIE L\*a\*b\* (D65), and OKLCH (`L`, `C`, `H`) — pure math, zero dependencies.
  - **Tonal ramp (50–950):** 11 perceptually uniform stops generated in OKLCH (preserving hue, gently tapering chroma at extremes, gamut-clamped back to sRGB).
  - **Contrast & accessible pairings:** WCAG 2.2 contrast ratios against white (`#ffffff`), light canvas ground (`#fbfbf9`), dark canvas ground (`#0e0f12`), and black (`#000000`), plus recommended AA-safe foreground ink (`passesContrast`).
  - **Historical pigment & material lore:** Nearest matches in Lab space against a curated built-in table of classic pigments, minerals, Werner's Nomenclature of Colours, and traditional Nippon colours (name, origin/material, era/tradition, hex, ΔE).
  - **Brand proximity radar:** Nearest matches against a compact reference list of iconic brand colours, warning when `ΔE ≤ 12` so designers spot accidental collisions early.
  - **Lighting / mood cues:** Warmth/temperature band, luminance impression, and suggested `isocan mood more --push` dial (`warmer` / `cooler` / `quieter` / `louder`).
  - **Colour-vision check:** Approximate protanopia/deuteranopia/tritanopia simulated hexes (Brettel/Viénot linear-sRGB matrices) so the user sees how the swatch shifts.
  - **Counterpoint harmonies:** Complementary, split-complementary, and analogous hexes in OKLCH.

---

## 3. Web surface (`packages/web`)

- **Pointer tool `"dropper"` (shortcut `I`):** Added to `Tool` in `uiStore.ts`, `CanvasTools.tsx` (a clean eyedropper glyph in the tool rail, read-only tool like Select/Hand/Zoom), and `actions.ts` (`⌘K` → "Dropper tool").
- **Color Lens state in `uiStore.ts`:** `colorLens: { hex: string; deltaE: number; expanded: boolean } | null` with `setColorLens` and `clearColorLens`. Keeping it in `uiStore` lets `ItemView` subscribe to a single boolean/number per item without re-rendering unrelated state.
- **Sampling paths:**
  1. **Click any canvas item** while the Dropper tool is active: reads the clicked pixel from an `<img>` or `<canvas>` under the pointer (via a 1×1 offscreen `<canvas>` draw when same-origin/CORS-safe), or falls back cleanly to the item's computed CSS background/stroke/swatch colour (`itemColorSwatches`).
  2. **Native Screen EyeDropper button** inside the Color Lens bar (when `'EyeDropper' in window` — Chromium/Edge): lets the user pick *any* pixel anywhere on their monitor (including inside sandboxed cross-origin iframes or another app).
  3. **Direct hex input / swatch click** inside the Color Lens bar: paste or type `#hex`, or click any swatch in the reverse-engineered ramp/harmonies to pivot the X-Ray lens immediately.
- **X-Ray Overlay on `ItemView`:** When `colorLens` is active, items within `deltaE` wear `.color-resonant` with a counter-scaled `ΔE` pill in the top-left corner; non-matching items (excluding areas/groups so containers stay readable) wear `.color-dimmed` (`opacity: 0.22; filter: saturate(0.25)`).
- **Lazy HUD (`ColorLensBar` in `LazyPanels.tsx`):** Loaded only when `activeTool === "dropper" || colorLens !== null`, keeping initial bundle cost at zero. Shows sampled swatch, hex copy, native screen picker, tolerance slider (`ΔE 5..35`), match count + **Select matches**, **DESIGN.md** token badge, and an expandable **Reverse-engineer** drawer (OKLCH ramp, WCAG contrast, pigments, brand radar, lighting/mood, CVD preview, harmonies).

---

## 4. CLI surface (`packages/cli`)

One command family, `isocan color`, sharing `@isocan/core/dropper`:

- `isocan color find <hex|item> [--delta <n>] [--json]` — finds resonant canvas items sorted by `ΔE`, plus nearest `DESIGN.md` token and drift classification. If `<hex|item>` resolves to an item on the canvas, uses that item's swatches as the query chord.
- `isocan color inspect <hex> [--json]` — runs `inspectColor(hex, designTokens)` and prints a readable reverse-engineering report (or structured JSON).
- `isocan color index [items...] [--all] [--json]` — populates `properties.colorSwatches` on canvas items: calls `/api/m/mood/swatches` for image items when the daemon supports it, and runs `extractHexSwatchesFromText` on HTML/CSS/SVG/DESIGN.md blobs locally. Writes via `item.setProperty` (one undoable group).

Agent guide (`packages/cli/src/agent-guide.md`): one line in the cold-start verb index plus a `<!-- topic: dropper | ... -->` topic so `surface.test.ts` and `agent-guide.test.ts` (3,500-token budget) both stay green.

---

## 5. Phase 2 — Colour → Wikipedia & Open Archives (planned)

Not built in Phase 0 so the first vertical stays zero-network and rock-solid. In Phase 2:
- Add a server/CLI adapter (`GET /api/color/archive?hex=...&source=wikimedia|cooper-hewitt|rijksmuseum`) so browser CORS and API keys/rate-limits stay on the home daemon.
- **Wikimedia / Wikipedia path:** snap hex to nearest named colour (Wikipedia *List of colors* index) + query Wikimedia Commons color-indexed imagery / `Category:Images by color`, returning thumbnail URL, license, author, and article link.
- **Museum path:** Cooper Hewitt (`cooperhewitt.search.objects` by `color`) and Rijksmuseum (`f.normalized32Colors.hex`), returning CC0 artwork thumbnails with curator metadata.
- **Canvas landing:** results drop into a candidate tray (`mood=candidate`, `colorSource=<provider>`, `sourceUrl=<url>`, `colorSwatches=<json>`) using existing `item.add` — zero LLM cost, full citation, directly compatible with `isocan mood keep`.

---

## 6. Open questions

1. **Auto-index on upload?** Should uploading an image or HTML screen automatically compute `colorSwatches` in the background, or stay opt-in via `isocan color index` / first dropper use?
2. **Archive sources on hosted homes:** Should Phase 2 proxy Wikimedia/museum queries through the home server (clean caching + attribution) or call public CORS endpoints directly from the browser when offline-daemon isn't present?
