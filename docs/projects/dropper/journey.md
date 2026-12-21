---
status: built
since: 2026-12-16
see: moodboard, design-lint, design-partner
note: "All four phases (0–3) CLOSED, 16 Dec 2026: @isocan/core/dropper unified swatch resolution, text/CSS hex extraction, perceptual ΔE canvas resonance (single colour & multi-drop chords), DESIGN.md token drift, local colour reverse-engineering (OKLCH ramp, WCAG contrast, pigments, brand proximity, lighting, CVD, harmonies), OKLCH spectrum/magnet arrange, Find-and-Repaint chromatic refactor, and whole-canvas Palette DNA & counterpoint audit; @isocan/core/dropper-archive zero-key Wikipedia/Wikimedia Commons and Art Institute of Chicago (native HSL) image discovery pouring into mood=candidate tiles; isocan color find|inspect|index|arrange|archive|replace|audit on the CLI; and the Dropper rail tool (I), Shift+click chords, drag stroke dropper, live X-Ray spotlight, and lazy 4-tab ColorLensBar HUD on the web."
---

# Dropper — the journey

**16 December 2026.** The mechanism is [`design.md`](design.md); the walk is [`phases.md`](phases.md).

An eyedropper in most design tools is a dead end: click a pixel, copy `#3A7D5C` to the clipboard, paste it somewhere else. On an isomorphic canvas shared by people and agents, **a sampled colour is a lens, a magnet, and a query seed**.

---

## Scene 1 — Hover-as-X-Ray (Canvas Resonance)

A designer is looking at a crowded Acme brand canvas: twenty screenshots, a mood board, three HTML prototypes, sticky notes, hand-drawn ink, and a `DESIGN.md`. They press **`I`** (or pick the **Dropper** on the rail) and click a deep teal pixel on a hero mockup — or click the native **Screen Dropper** button to sample a pixel from another browser tab.

Instantly the canvas enters **Chromatic X-Ray**:
- Every item whose colour signature contains a swatch within **ΔE 18** stays bright and wears a small similarity badge (`ΔE 4.2`).
- Everything outside the band dims gently so the resonant nodes pop off the wall.
- A slim floating **Color Lens** bar shows the sampled hex, its spoken name, and a tolerance slider (`Exact ΔE ≤ 8`, `Close ΔE ≤ 18`, `Family ΔE ≤ 30`) plus a quick **"Select matching"** action.
- Press `Esc` (or click clear) and the canvas snaps straight back to normal.

---

## Scene 2 — Design-System Drift Radar

While the Color Lens is open on `#2A7B74`, the bar checks the canvas's governing `DESIGN.md`:
- If a token matches within `ΔE ≤ 5`, it says **`Matches --accent-teal (ΔE 1.8)`**.
- If no token is close, it flags **`Off-system — nearest --primary (ΔE 11.4)`** and highlights every other item on the canvas that shares the same off-system drift, so a designer or agent can spot accidental one-off hexes in one glance.

---

## Scene 3 — Reverse-Engineering a Single Colour

Clicking **Inspect** inside the Color Lens (or running `isocan color inspect #2A7B74`) decodes what that single pixel implies — locally, instantaneously, with zero LLM spend:
- **Perceptual & Token Seed:** CIE L\*a\*b\*, OKLCH coordinates, a complete **50–950 OKLCH tonal ramp**, dark-mode twin, and **WCAG 2.2** contrast ratios against light ground, dark ground, white, and black (with safe AA/AAA ink recommendations).
- **Pigment & Material Lore:** Nearest historical pigment, mineral, or traditional colour (e.g., *Verdigris*, *Ultramarine*, *Celadon*, *Aizome*, *Raw Sienna* / Werner's Nomenclature) — turning a flat hex into concrete material vocabulary for briefs and `isocan mood explore`.
- **Lighting & Mood:** Correlated colour temperature / warmth impression and suggested `isocan mood more --push` dial (`warmer`, `cooler`, `quieter`, `louder`).
- **Brand Proximity & Accessibility Radar:** Flags if the hex sits close (`ΔE ≤ 12`) to a well-known brand colour, and warns if the hue sits in a high-confusion zone for protanopia/deuteranopia.

---

## Scene 4 — Colour → Wikipedia & Open Archives (Phase 2)

A designer wants real-world visual references for a dusty ochre (`#C68E4E`) without spending image-generation credits. From the Color Lens — or via `isocan color archive #C68E4E` — they query open-access collections (Wikimedia Commons / Wikipedia colour articles, Cooper Hewitt, Rijksmuseum, public-domain botanical and mineral plates).

Matching artifacts land beside the selection as ordinary `mood=candidate` image tiles carrying source URL, museum/archive credit, and dominant swatches — ready to keep into the **Mood** board (`isocan mood keep`) and cite in `DESIGN.md`.

---

## Scene 5 — Equal Hands on the CLI

Everything a person can sample with a pointer, an agent can query from the terminal:

```sh
isocan color index                      # cache canonical swatches on visual items
isocan color find #2a7b74 --delta 18    # resonant canvas items + DESIGN.md token match
isocan color find hero-card             # items chromatically close to another item
isocan color inspect #2a7b74 --json     # OKLCH ramp, WCAG pairs, pigments, brand radar
```

Both surfaces call the same pure engine in `@isocan/core/dropper`, so a `ΔE 4.2` match in the browser is the exact same `ΔE 4.2` match an agent reads in `--json`.
