/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { type SpokenColour } from "./colour.js";
import type { DesignTokens } from "./designmd.js";
import type { CanvasContents, Item } from "./model.js";
import { type MoodSwatch } from "./mood-swatches.js";
/** Item property holding cached canonical swatches (`[{hex, share}, ...]`). */
export declare const COLOR_SWATCHES_PROP = "colorSwatches";
/** Default CIE76 ΔE threshold for canvas resonance (matches mood's Board critic). */
export declare const DEFAULT_RESONANCE_DELTA_E = 18;
/** Provenance of a swatch resolved by `itemColorSwatches` so callers can tell stored palettes from intrinsic properties. */
export type SwatchSource = "colorSwatches" | "moodSwatches" | "paper" | "areaTint" | "textColor" | "ink";
/** One resolved colour swatch on an item, paired with its relative weight and provenance source. */
export interface ItemSwatchEntry {
    hex: string;
    share: number;
    source: SwatchSource;
}
/** Ranked canvas item hit returned by `findResonantItems` for X-Ray spotlighting and CLI reporting. */
export interface ResonantItemMatch {
    itemId: string;
    title: string;
    minDeltaE: number;
    matchedHex: string;
    queryHex: string;
    matchedStops: number;
    source: SwatchSource;
    swatches: ItemSwatchEntry[];
}
/** Deterministic `items.move` coordinate plan and reading order produced by `planSpectrumArrange`. */
export interface SpectrumArrangePlan {
    mode: "spectrum" | "magnet";
    moves: Array<{
        itemId: string;
        x: number;
        y: number;
    }>;
    order: Array<{
        itemId: string;
        title: string;
        hex: string | null;
        hue: number | null;
        lightness: number | null;
        deltaE: number | null;
    }>;
}
/** Output of a dry-run or applied Find-and-Repaint pass over an HTML/CSS/SVG/DESIGN.md source blob. */
export interface ColorReplaceResult {
    text: string;
    changed: boolean;
    count: number;
    replaced: Array<{
        from: string;
        to: string;
        deltaE: number;
    }>;
}
/** One 30° hue bucket in a canvas's Palette DNA histogram. */
export interface PaletteHistogramSector {
    name: string;
    hex: string;
    count: number;
    share: number;
}
/** Whole-canvas Palette DNA report: hue distribution, luminance balance, DESIGN.md drift, and counterpoint seeds. */
export interface CanvasPaletteAudit {
    totalItems: number;
    indexedItems: number;
    dominantPalette: Array<{
        hex: string;
        share: number;
        spoken: SpokenColour | null;
    }>;
    hueHistogram: PaletteHistogramSector[];
    neutralShare: number;
    luminanceBands: {
        dark: number;
        mid: number;
        light: number;
    };
    missingHues: string[];
    counterpointSeeds: Array<{
        hex: string;
        role: string;
        reason: string;
    }>;
    designDrift: {
        status: "no-system" | "aligned" | "drifted";
        exactCount: number;
        closeCount: number;
        offSystemCount: number;
        outliers: Array<{
            itemId: string;
            title: string;
            hex: string;
            nearestToken: string;
            deltaE: number;
        }>;
    };
}
/** Distance between a sampled colour and one hex-resolvable token in a governing DESIGN.md. */
export interface DesignTokenMatch {
    name: string;
    hex: string;
    deltaE: number;
}
/** Classification of a sampled colour against a governing DESIGN.md (`exact`, `close`, `off-system`, or `no-system`). */
export interface DesignTokenMatchSummary {
    status: "exact" | "close" | "off-system" | "no-system";
    nearest: DesignTokenMatch | null;
    all: DesignTokenMatch[];
}
/** Zero-spend local reverse-engineering report for a single colour (ramps, WCAG, pigments, brand radar, lighting, CVD, harmonies). */
export interface ColorInspection {
    hex: string;
    spoken: SpokenColour | null;
    rgb: {
        r: number;
        g: number;
        b: number;
    };
    hsl: {
        h: number;
        s: number;
        l: number;
    };
    lab: {
        l: number;
        a: number;
        b: number;
    };
    oklch: {
        l: number;
        c: number;
        h: number;
    };
    ramp: Array<{
        step: number;
        hex: string;
    }>;
    contrast: {
        onWhite: number;
        onLightGround: number;
        onDarkGround: number;
        onBlack: number;
        recommendedInk: "#111214" | "#ffffff";
        recommendedInkRatio: number;
        passesBodyOnLight: boolean;
        passesUiOnLight: boolean;
        passesBodyOnDark: boolean;
        passesUiOnDark: boolean;
    };
    pigments: Array<{
        name: string;
        hex: string;
        deltaE: number;
        tradition: string;
        material: string;
    }>;
    brands: Array<{
        name: string;
        hex: string;
        deltaE: number;
        collision: boolean;
    }>;
    lighting: {
        temperature: "warm" | "neutral" | "cool";
        kelvinEstimate: number;
        moodHint: string;
        suggestedPush: "warmer" | "cooler" | "quieter" | "louder";
    };
    cvd: {
        protanopia: string;
        deuteranopia: string;
        tritanopia: string;
    };
    harmonies: {
        complementary: string;
        splitComplementary: [string, string];
        analogous: [string, string];
    };
    designSystem: DesignTokenMatchSummary;
}
/** Normalize `#rgb`, `#rrggbb`, or bare `rgb`/`rrggbb` into lowercase `#rrggbb`. */
export declare function normalizeHex(input: string): string | null;
/**
 * **Extract dominant hex swatches from HTML, CSS, SVG, or DESIGN.md source.**
 * Counts `#rgb`, `#rrggbb`, and `rgb(r, g, b)` occurrences, merges near-duplicates
 * within `ΔE < 6`, and returns up to six `{ hex, share }` swatches ordered by share.
 */
export declare function extractHexSwatchesFromText(source: string): MoodSwatch[];
/**
 * **Resolve canonical colour swatches for any canvas item.**
 * Reads explicit `colorSwatches`, falls back to `moodSwatches`, and always includes
 * intrinsic canvas colour properties (`paper`, `areaTint`, `textColor`, `ink`).
 */
export declare function itemColorSwatches(item: Pick<Item, "properties">): ItemSwatchEntry[];
/**
 * **Find every item on a canvas whose swatches sit within `maxDeltaE` of one or more query hexes.**
 * Sorted by perceptual CIE L\*a\*b\* distance ascending (ties broken by title then id).
 */
export declare function findResonantItems(canvas: CanvasContents, query: string | readonly string[], opts?: {
    maxDeltaE?: number;
    excludeIds?: ReadonlySet<string>;
}): ResonantItemMatch[];
/** Match a hex colour against a governing `DESIGN.md`'s `tokens.colors`. */
export declare function matchDesignTokens(hex: string, tokens: DesignTokens | null | undefined): DesignTokenMatchSummary;
/**
 * **Reverse-engineer a single colour locally (zero network, zero LLM spend).**
 * Produces OKLCH tonal ramp, WCAG 2.2 contrast pairs, nearest historical pigments,
 * brand collision warnings, lighting/mood cues, CVD preview, OKLCH harmonies, and
 * optional `DESIGN.md` token drift.
 */
export declare function inspectColor(input: string, designTokens?: DesignTokens | null): ColorInspection | null;
/**
 * **Phase 1 — Chromatic Spectrum / Magnet Arrange.**
 * Sorts items either along an OKLCH hue × luminance spectrum (chromatic items first,
 * neutrals last by lightness, unindexed items at the end) or by perceptual CIE L*a*b*
 * proximity (`magnet`) to an `anchorHex`, then lays them out in a clean grid starting
 * at the group's existing top-left corner. Returns `items.move`-ready coordinates.
 */
export declare function planSpectrumArrange(items: readonly Item[], opts?: {
    mode?: "spectrum" | "magnet";
    anchorHex?: string;
    columns?: number;
    gap?: number;
}): SpectrumArrangePlan;
/**
 * **Phase 3 — Find-and-Repaint (Chromatic Refactor).**
 * Scans `#rrggbb`, `#rgb`, and `rgb(r, g, b)` colour literals in HTML, CSS, SVG,
 * or `DESIGN.md` source and shifts every match within `maxDeltaE` (default `10`)
 * of `fromHex` to `toHex`, preserving `rgb(...)` formatting when present.
 */
export declare function replaceColorsInText(source: string, fromHex: string, toHex: string, opts?: {
    maxDeltaE?: number;
}): ColorReplaceResult;
/**
 * **Phase 3 — Canvas Palette DNA & Counterpoint Audit.**
 * Aggregates every item's canonical swatches across the whole canvas into a
 * 12-sector hue histogram, luminance balance, dominant palette, `DESIGN.md`
 * drift outliers, missing hues, and counterpoint colour seeds.
 */
export declare function auditCanvasPalette(canvas: CanvasContents, designTokens?: DesignTokens | null): CanvasPaletteAudit;
