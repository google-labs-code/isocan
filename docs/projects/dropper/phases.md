# Dropper — the walk

[`journey.md`](journey.md) is the ideal and [`design.md`](design.md) the mechanism.

**Ordered so Canvas Resonance and local colour reverse-engineering work end-to-end on both surfaces with zero external dependencies first**, then multi-drop gestures & spectrum arrange, then open-archive visual search (Wikipedia / Wikimedia Commons / Art Institute of Chicago), then chromatic refactoring & Palette DNA audit.

**Where we are, 16 Dec 2026:** All four phases (0–3) are built and verified across `@isocan/core/dropper`, `@isocan/core/dropper-archive`, `isocan color` CLI (`find|inspect|index|arrange|archive|replace|audit`), and the web Dropper tool (`I`) + lazy 4-tab `ColorLensBar` HUD.

---

## Phase 0 — Canvas Resonance & Local Reverse-Engineering

**Status: CLOSED, 16 Dec 2026.**

- `@isocan/core/dropper` (`packages/core/src/dropper.ts`): unified swatch resolution (`itemColorSwatches`), text/CSS/SVG hex extraction (`extractHexSwatchesFromText`), perceptual CIE L\*a\*b\* resonance (`findResonantItems`), `DESIGN.md` token drift (`matchDesignTokens`), and zero-spend local `inspectColor` (OKLCH 50–950 ramp, WCAG 2.2 contrast, historical pigments/Werner's/Nippon lore, brand collision radar, lighting/CCT + mood push, CVD simulation, OKLCH harmonies).
- CLI `isocan color find|inspect|index` + `agent-guide.md` (`design` topic).
- Web `"dropper"` rail tool (`I`), live X-Ray dimming + `ΔE` pills on `ItemView`, and lazy `ColorLensBar` HUD.

**Proof:** Unit tests in `packages/core/test/dropper.test.ts`, CLI surface/affordance/guide tests, `tsc --noEmit`, and `vite build`.

---

## Phase 1 — Chords, Gradient Strokes & Chromatic Arrange

**Status: CLOSED, 16 Dec 2026.**

- Multi-drop colour chords (`Shift+click` up to 5 stops on canvas items, or `isocan color find #hex1 #hex2 ...`) ranked by `matchedStops` then `minDeltaE`.
- Drag-through-image **Stroke Dropper** (`beginDropperGesture` in `packages/web/src/lib/dropper-sample.ts`) capturing up to 5 perceptually distinct stops across a drag line.
- **Spectrum / Magnet Arrange** (`planSpectrumArrange` in `@isocan/core/dropper`, `isocan color arrange [--by spectrum|magnet]`, and **Spectrum** button in `ColorLensBar`) emitting one undoable `items.move`.

**Proof:** Unit tests for chord ranking and spectrum/magnet grid coordinates in `packages/core/test/dropper.test.ts`; typecheck and web bundle build pass.

---

## Phase 2 — Colour → Wikipedia, Wikimedia Commons & Museum Archives

**Status: CLOSED, 16 Dec 2026.**

- `@isocan/core/dropper-archive` (`packages/core/src/dropper-archive.ts`): pure, fetch-injectable, zero-API-key connectors for **Art Institute of Chicago** (native `color.h`/`s`/`l` HSL filter over CC0 public-domain artworks with IIIF thumbnails) and **Wikipedia + Wikimedia Commons** (nearest pigment article via opensearch + Commons bitmap search with linear-time HTML metadata stripping).
- Shared `archiveItemProperties` stamping `mood=candidate`, `colorSource`, `sourceUrl`, `colorCredit`, `colorLicense`, and `colorSwatches` (directly compatible with `isocan mood keep`).
- CLI `isocan color archive <hex> [--source all|wikimedia|aic] [--n 8] [--add]` and **Archives** tab in `ColorLensBar` with one-click **Pour** / **Pour top 4 to canvas**.

**Proof:** Mocked-fetch tests in `packages/core/test/dropper.test.ts` verifying AIC HSL wraparound queries, Commons metadata stripping, `archiveItemProperties`, and error resilience; typecheck and build pass.

---

## Phase 3 — Find-and-Repaint & Counterpoint Canvas Audit

**Status: CLOSED, 16 Dec 2026.**

- **Chromatic Refactor** (`replaceColorsInText` in `@isocan/core/dropper`, `isocan color replace <from> <to> [--delta 10] [--dry-run]`, and **Repaint** tab in `ColorLensBar`): shifts matching `#hex` and `rgb(...)` literals across HTML/CSS/SVG/`DESIGN.md` items by stacking new versions via `item.addVersion` + refreshed `colorSwatches` in one undoable group.
- **Canvas Palette DNA & Counterpoint Audit** (`auditCanvasPalette` in `@isocan/core/dropper`, `isocan color audit`, and **Palette DNA** tab in `ColorLensBar`): 12-hue histogram, luminance balance, dominant palette, `DESIGN.md` drift outliers, missing hues, and clickable counterpoint colour seeds.

**Proof:** Unit tests for `replaceColorsInText` and `auditCanvasPalette` in `packages/core/test/dropper.test.ts`; full invariant & build verification passes.
