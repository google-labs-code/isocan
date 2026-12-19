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

/**
 * **Dropper — shared colour resonance, token drift, and local reverse-engineering**
 * (`docs/projects/dropper/design.md`, dropper phase 0).
 *
 * Pure, deterministic, and dependency-free so the web app and `isocan color`
 * on the CLI always agree on every ΔE distance, token match, OKLCH ramp,
 * contrast ratio, and material reference.
 */

import { AREA_TINT_PROP } from "./area.ts";
import { spokenColour, type SpokenColour } from "./colour.ts";
import { CONTRAST_BODY, CONTRAST_UI, contrastRatio, parseHex } from "./contrast.ts";
import type { DesignTokens } from "./designmd.ts";
import { INK_PROP } from "./drawing.ts";
import type { CanvasContents, Item } from "./model.ts";
import { deltaE, formatMoodSwatches, parseMoodSwatches, rgbToLab, type MoodSwatch } from "./mood-swatches.ts";
import { TEXT_COLOUR_SHADES } from "./textcolour.ts";
import { PAPER_PROP, TEXT_COLOR_PROP, isPaper } from "./textnode.ts";
import { TEXT_SURFACES } from "./textsurfaces.ts";

/** Item property holding cached canonical swatches (`[{hex, share}, ...]`). */
export const COLOR_SWATCHES_PROP = "colorSwatches";

/** Default CIE76 ΔE threshold for canvas resonance (matches mood's Board critic). */
export const DEFAULT_RESONANCE_DELTA_E = 18;

const SWATCH_MERGE_DELTA_E = 6;
const MAX_SWATCHES = 6;
const TOKEN_EXACT_DELTA_E = 5;
const TOKEN_CLOSE_DELTA_E = 15;
const BRAND_COLLISION_DELTA_E = 12;

/** Provenance of a swatch resolved by `itemColorSwatches` so callers can tell stored palettes from intrinsic properties. */
export type SwatchSource =
  | "colorSwatches"
  | "moodSwatches"
  | "paper"
  | "areaTint"
  | "textColor"
  | "ink";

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
  moves: Array<{ itemId: string; x: number; y: number }>;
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
  replaced: Array<{ from: string; to: string; deltaE: number }>;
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
  dominantPalette: Array<{ hex: string; share: number; spoken: SpokenColour | null }>;
  hueHistogram: PaletteHistogramSector[];
  neutralShare: number;
  luminanceBands: { dark: number; mid: number; light: number };
  missingHues: string[];
  counterpointSeeds: Array<{ hex: string; role: string; reason: string }>;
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
  rgb: { r: number; g: number; b: number };
  hsl: { h: number; s: number; l: number };
  lab: { l: number; a: number; b: number };
  oklch: { l: number; c: number; h: number };
  ramp: Array<{ step: number; hex: string }>;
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

const SPOKEN_FALLBACK_HEX: Readonly<Record<SpokenColour, string>> = {
  red: "#df222f",
  orange: "#cc4400",
  yellow: "#e8c547",
  green: "#218339",
  blue: "#1f70db",
  purple: "#9650d3",
  pink: "#d42583",
  brown: "#8b5a2b",
  black: "#181a1f",
  grey: "#6d737b",
  white: "#f7f7f5",
};

interface PigmentRef {
  readonly name: string;
  readonly hex: string;
  readonly tradition: string;
  readonly material: string;
}

/** Curated historical pigments, Werner's Nomenclature, minerals, and Nippon colours. */
const PIGMENT_CATALOG: readonly PigmentRef[] = [
  { name: "Ultramarine", hex: "#1b3f8b", tradition: "Renaissance pigment", material: "Ground lapis lazuli stone" },
  { name: "Prussian Blue", hex: "#003153", tradition: "18th c. synthetic", material: "Iron ferrocyanide; Hokusai woodblocks" },
  { name: "Cerulean", hex: "#2a7ab0", tradition: "19th c. pigment", material: "Cobalt stannate; Impressionist skies" },
  { name: "Aizome (Indigo)", hex: "#233b5d", tradition: "Nippon colour", material: "Fermented indigo-dyed linen & cotton" },
  { name: "Ruri (Lapis)", hex: "#1e50a2", tradition: "Nippon colour", material: "Deep cobalt ceramic & glass glaze" },
  { name: "Verdigris", hex: "#438a7a", tradition: "Classical pigment", material: "Oxidized copper patina" },
  { name: "Malachite", hex: "#1d7a5f", tradition: "Mineral pigment", material: "Crushed copper carbonate crystal" },
  { name: "Celadon (Seiji)", hex: "#8fb09c", tradition: "Ceramic glaze", material: "Iron-oxide stoneware fired in reduction" },
  { name: "Viridian", hex: "#2f7560", tradition: "19th c. pigment", material: "Hydrated chromium(III) oxide" },
  { name: "Matcha", hex: "#8ea85a", tradition: "Nippon colour", material: "Shade-grown stone-milled tea leaf" },
  { name: "Terre Verte", hex: "#5f7058", tradition: "Renaissance underpainting", material: "Celadonite & glauconite green earth" },
  { name: "Sap Green", hex: "#4d6b38", tradition: "Werner's Nomenclature", material: "Buckthorn berry lake; botanical washes" },
  { name: "Lead-Tin Yellow", hex: "#e9cf5b", tradition: "Old Master pigment", material: "Lead stannate; Vermeer highlights" },
  { name: "Yellow Ochre", hex: "#c7943e", tradition: "Earth pigment", material: "Hydrated iron-oxide clay" },
  { name: "Naples Yellow", hex: "#edd184", tradition: "17th c. pigment", material: "Lead antimonate; sunlit stucco" },
  { name: "Raw Sienna", hex: "#b87a43", tradition: "Earth pigment", material: "Tuscan iron-oxide earth" },
  { name: "Burnt Sienna", hex: "#9b4628", tradition: "Earth pigment", material: "Roasted sienna clay; terracotta" },
  { name: "Vermilion", hex: "#d93829", tradition: "Classical pigment", material: "Cinnabar (mercuric sulfide); lacquerware" },
  { name: "Alizarin Crimson", hex: "#9c1e31", tradition: "19th c. lake", material: "Madder root dye on alumina" },
  { name: "Carmine", hex: "#a81c40", tradition: "Natural dye", material: "Cochineal insect extract" },
  { name: "Sakura", hex: "#f4d2d9", tradition: "Nippon colour", material: "Pale cherry blossom petal" },
  { name: "Coral (Sango)", hex: "#e8725c", tradition: "Natural material", material: "Mediterranean precious coral" },
  { name: "Tyrian Purple", hex: "#66144c", tradition: "Antiquity dye", material: "Murex sea-snail royal dye" },
  { name: "Mauveine", hex: "#8e5ea2", tradition: "1856 synthetic", material: "Perkin's first aniline coal-tar dye" },
  { name: "Wisteria (Fuji)", hex: "#a996c7", tradition: "Nippon colour", material: "Spring wisteria racemes" },
  { name: "Burnt Umber", hex: "#5a3d2b", tradition: "Earth pigment", material: "Calcined manganese-rich clay" },
  { name: "Raw Umber", hex: "#76614a", tradition: "Earth pigment", material: "Unroasted Cypriot earth" },
  { name: "Payne's Grey", hex: "#4c5866", tradition: "18th c. watercolour", material: "Ultramarine, lamp black & ochre blend" },
  { name: "Lamp Black", hex: "#1c1e21", tradition: "Carbon pigment", material: "Collected oil-lamp soot; sumi ink" },
  { name: "Bone White", hex: "#f2ede2", tradition: "Mineral / paper", material: "Chalk gesso & unbleached cotton rag" },
  { name: "Lead White", hex: "#f7f5ee", tradition: "Old Master pigment", material: "Warm opaque basic lead carbonate" },
  { name: "Slate", hex: "#64707d", tradition: "Mineral", material: "Fine-grained metamorphic shale" },
];

interface BrandRef {
  readonly name: string;
  readonly hex: string;
}

const BRAND_CATALOG: readonly BrandRef[] = [
  { name: "Google Blue", hex: "#4285f4" },
  { name: "Spotify Green", hex: "#1db954" },
  { name: "Starbucks Green", hex: "#00704a" },
  { name: "Airbnb Rausch", hex: "#ff5a5f" },
  { name: "Stripe Indigo", hex: "#635bff" },
  { name: "Discord Blurple", hex: "#5865f2" },
  { name: "Figma Orange", hex: "#f24e1e" },
  { name: "Slack Aubergine", hex: "#4a154b" },
  { name: "Coca-Cola Red", hex: "#f40009" },
  { name: "Tiffany Blue", hex: "#0abab5" },
  { name: "Hermès Orange", hex: "#f37021" },
  { name: "UPS Brown", hex: "#351c15" },
  { name: "Netflix Red", hex: "#e50914" },
  { name: "YouTube Red", hex: "#ff0000" },
  { name: "Twitch Purple", hex: "#9146ff" },
  { name: "LinkedIn Blue", hex: "#0a66c2" },
  { name: "Linear Indigo", hex: "#5e6ad2" },
  { name: "Notion Warm Paper", hex: "#f7f6f3" },
];

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const part = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Normalize `#rgb`, `#rrggbb`, or bare `rgb`/`rrggbb` into lowercase `#rrggbb`. */
export function normalizeHex(input: string): string | null {
  const trimmed = input.trim();
  const rgb = parseHex(trimmed.startsWith("#") ? trimmed : `#${trimmed}`);
  return rgb ? rgbToHex(rgb.r, rgb.g, rgb.b) : null;
}

function srgbToLinear(c: number): number {
  const v = clamp01(c);
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l: round3(l) };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === rn) h = 60 * (((gn - bn) / d) % 6);
  else if (max === gn) h = 60 * ((bn - rn) / d + 2);
  else h = 60 * ((rn - gn) / d + 4);
  if (h < 0) h += 360;
  return { h: round1(h), s: round3(s), l: round3(l) };
}

/** Björn Ottosson's OKLab / OKLCH conversion from 8-bit sRGB. */
function rgbToOklch(r: number, g: number, b: number): { l: number; c: number; h: number } {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: round3(L), c: round3(C), h: C < 0.0005 ? 0 : round1(H) };
}

function oklchToLinearRgb(L: number, C: number, H: number): [number, number, number] {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function inGamut(rgb: readonly [number, number, number]): boolean {
  return rgb[0] >= -1e-4 && rgb[0] <= 1.0001 && rgb[1] >= -1e-4 && rgb[1] <= 1.0001 && rgb[2] >= -1e-4 && rgb[2] <= 1.0001;
}

/** Convert OKLCH back to `#rrggbb` with perceptual chroma bisection into sRGB gamut. */
function oklchToHex(L: number, C: number, H: number): string {
  const lClamped = clamp01(L);
  let lo = 0;
  let hi = Math.max(0, C);
  let rgb = oklchToLinearRgb(lClamped, hi, H);
  if (!inGamut(rgb)) {
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      const cand = oklchToLinearRgb(lClamped, mid, H);
      if (inGamut(cand)) {
        lo = mid;
        rgb = cand;
      } else {
        hi = mid;
      }
    }
    rgb = oklchToLinearRgb(lClamped, lo, H);
  }
  return rgbToHex(linearToSrgb(rgb[0]) * 255, linearToSrgb(rgb[1]) * 255, linearToSrgb(rgb[2]) * 255);
}

/** Viénot 1999 / Machado linear-sRGB dichromacy approximation for CVD preview. */
function simulateCvd(
  rgb: { r: number; g: number; b: number },
  matrix: readonly [number, number, number, number, number, number, number, number, number],
): string {
  const lr = srgbToLinear(rgb.r / 255);
  const lg = srgbToLinear(rgb.g / 255);
  const lb = srgbToLinear(rgb.b / 255);
  const nr = matrix[0] * lr + matrix[1] * lg + matrix[2] * lb;
  const ng = matrix[3] * lr + matrix[4] * lg + matrix[5] * lb;
  const nb = matrix[6] * lr + matrix[7] * lg + matrix[8] * lb;
  return rgbToHex(linearToSrgb(nr) * 255, linearToSrgb(ng) * 255, linearToSrgb(nb) * 255);
}

const PROTAN_M = [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998] as const;
const DEUTAN_M = [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881] as const;
const TRITAN_M = [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039] as const;

const RAMP_STOPS: ReadonlyArray<{ step: number; l: number; chromaScale: number }> = [
  { step: 50, l: 0.97, chromaScale: 0.22 },
  { step: 100, l: 0.93, chromaScale: 0.38 },
  { step: 200, l: 0.86, chromaScale: 0.58 },
  { step: 300, l: 0.77, chromaScale: 0.78 },
  { step: 400, l: 0.68, chromaScale: 0.94 },
  { step: 500, l: 0.59, chromaScale: 1.0 },
  { step: 600, l: 0.5, chromaScale: 0.96 },
  { step: 700, l: 0.42, chromaScale: 0.86 },
  { step: 800, l: 0.34, chromaScale: 0.72 },
  { step: 900, l: 0.26, chromaScale: 0.56 },
  { step: 950, l: 0.19, chromaScale: 0.42 },
];

/**
 * **Extract dominant hex swatches from HTML, CSS, SVG, or DESIGN.md source.**
 * Counts `#rgb`, `#rrggbb`, and `rgb(r, g, b)` occurrences, merges near-duplicates
 * within `ΔE < 6`, and returns up to six `{ hex, share }` swatches ordered by share.
 */
export function extractHexSwatchesFromText(source: string): MoodSwatch[] {
  const counts = new Map<string, number>();
  const bump = (hex: string | null) => {
    if (!hex) return;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  };

  for (const match of source.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    bump(normalizeHex(`#${match[1]}`));
  }
  for (const match of source.matchAll(
    /rgba?\([ \t]{0,8}(\d{1,3})(?:[ \t]{0,8},[ \t]{0,8}|[ \t]{1,8})(\d{1,3})(?:[ \t]{0,8},[ \t]{0,8}|[ \t]{1,8})(\d{1,3})/gi,
  )) {
    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    if (r <= 255 && g <= 255 && b <= 255) bump(rgbToHex(r, g, b));
  }

  if (counts.size === 0) return [];

  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const merged: Array<{ hex: string; count: number }> = [];
  let total = 0;

  for (const [hex, count] of entries) {
    total += count;
    const host = merged.find((m) => deltaE(m.hex, hex) < SWATCH_MERGE_DELTA_E);
    if (host) host.count += count;
    else merged.push({ hex, count });
  }

  merged.sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
  const top = merged.slice(0, MAX_SWATCHES);
  const topTotal = top.reduce((sum, item) => sum + item.count, 0) || total;

  return parseMoodSwatches(
    formatMoodSwatches(
      top.map((item) => ({
        hex: item.hex,
        share: item.count / topTotal,
      })),
    ),
  );
}

/**
 * **Resolve canonical colour swatches for any canvas item.**
 * Reads explicit `colorSwatches`, falls back to `moodSwatches`, and always includes
 * intrinsic canvas colour properties (`paper`, `areaTint`, `textColor`, `ink`).
 */
export function itemColorSwatches(item: Pick<Item, "properties">): ItemSwatchEntry[] {
  const props = item.properties ?? {};
  const out: ItemSwatchEntry[] = [];
  const push = (hex: string | null, share: number, source: SwatchSource) => {
    if (!hex) return;
    if (out.some((existing) => existing.hex === hex)) return;
    out.push({ hex, share, source });
  };

  for (const s of parseMoodSwatches(props[COLOR_SWATCHES_PROP])) {
    push(s.hex, s.share, "colorSwatches");
  }
  if (out.length === 0) {
    for (const s of parseMoodSwatches(props.moodSwatches)) {
      push(s.hex, s.share, "moodSwatches");
    }
  }

  const paper = props[PAPER_PROP];
  if (isPaper(paper)) {
    push(TEXT_SURFACES.light.papers[paper], 0.8, "paper");
  }

  const areaTint = props[AREA_TINT_PROP];
  if (isPaper(areaTint)) {
    push(TEXT_SURFACES.light.papers[areaTint], 0.6, "areaTint");
  }

  const textColor = props[TEXT_COLOR_PROP];
  if (textColor) {
    const literal = normalizeHex(textColor);
    if (literal) {
      push(literal, 0.5, "textColor");
    } else if (textColor in TEXT_COLOUR_SHADES) {
      const shade = TEXT_COLOUR_SHADES[textColor as keyof typeof TEXT_COLOUR_SHADES];
      push(shade.light, 0.5, "textColor");
    }
  }

  const ink = props[INK_PROP];
  if (ink) {
    const literal = normalizeHex(ink);
    if (literal) {
      push(literal, 0.9, "ink");
    } else if (ink in SPOKEN_FALLBACK_HEX) {
      push(SPOKEN_FALLBACK_HEX[ink as SpokenColour], 0.9, "ink");
    }
  }

  return out;
}

/**
 * **Find every item on a canvas whose swatches sit within `maxDeltaE` of one or more query hexes.**
 * Sorted by perceptual CIE L\*a\*b\* distance ascending (ties broken by title then id).
 */
export function findResonantItems(
  canvas: CanvasContents,
  query: string | readonly string[],
  opts?: { maxDeltaE?: number; excludeIds?: ReadonlySet<string> },
): ResonantItemMatch[] {
  const rawList = typeof query === "string" ? [query] : query;
  const queries = rawList.map(normalizeHex).filter((h): h is string => h !== null);
  if (queries.length === 0) return [];

  const maxDeltaE = opts?.maxDeltaE ?? DEFAULT_RESONANCE_DELTA_E;
  const excludeIds = opts?.excludeIds;
  const matches: ResonantItemMatch[] = [];

  for (const item of Object.values(canvas.items)) {
    if (excludeIds?.has(item.id)) continue;
    const swatches = itemColorSwatches(item);
    if (swatches.length === 0) continue;

    let bestDelta = Number.POSITIVE_INFINITY;
    let bestSwatch: ItemSwatchEntry | null = null;
    let bestQuery = queries[0]!;
    let matchedStops = 0;

    for (const q of queries) {
      let stopMatched = false;
      for (const s of swatches) {
        const d = deltaE(q, s.hex);
        if (d <= maxDeltaE) stopMatched = true;
        if (d < bestDelta) {
          bestDelta = d;
          bestSwatch = s;
          bestQuery = q;
        }
      }
      if (stopMatched) matchedStops++;
    }

    if (bestSwatch && bestDelta <= maxDeltaE) {
      matches.push({
        itemId: item.id,
        title: item.title,
        minDeltaE: round1(bestDelta),
        matchedHex: bestSwatch.hex,
        queryHex: bestQuery,
        matchedStops,
        source: bestSwatch.source,
        swatches,
      });
    }
  }

  matches.sort(
    (a, b) =>
      b.matchedStops - a.matchedStops ||
      a.minDeltaE - b.minDeltaE ||
      a.title.localeCompare(b.title) ||
      a.itemId.localeCompare(b.itemId),
  );
  return matches;
}

/** Match a hex colour against a governing `DESIGN.md`'s `tokens.colors`. */
export function matchDesignTokens(
  hex: string,
  tokens: DesignTokens | null | undefined,
): DesignTokenMatchSummary {
  const clean = normalizeHex(hex);
  const colors = tokens?.colors;
  if (!clean || !colors || Object.keys(colors).length === 0) {
    return { status: "no-system", nearest: null, all: [] };
  }

  const all: DesignTokenMatch[] = [];
  for (const [name, raw] of Object.entries(colors)) {
    const tokenHex = normalizeHex(String(raw));
    if (!tokenHex) continue;
    all.push({
      name,
      hex: tokenHex,
      deltaE: round1(deltaE(clean, tokenHex)),
    });
  }

  if (all.length === 0) {
    return { status: "no-system", nearest: null, all: [] };
  }

  all.sort((a, b) => a.deltaE - b.deltaE || a.name.localeCompare(b.name));
  const nearest = all[0]!;
  const status =
    nearest.deltaE <= TOKEN_EXACT_DELTA_E
      ? "exact"
      : nearest.deltaE <= TOKEN_CLOSE_DELTA_E
        ? "close"
        : "off-system";

  return { status, nearest, all };
}

function estimateLighting(hsl: { h: number; s: number; l: number }): ColorInspection["lighting"] {
  const isNeutral = hsl.s < 0.14;
  const isWarm = !isNeutral && (hsl.h < 68 || hsl.h >= 310);
  const isCool = !isNeutral && hsl.h >= 150 && hsl.h < 285;
  const temperature: "warm" | "neutral" | "cool" = isWarm ? "warm" : isCool ? "cool" : "neutral";

  const kelvinEstimate =
    temperature === "warm"
      ? hsl.l > 0.65
        ? 3400
        : 2700
      : temperature === "cool"
        ? hsl.l > 0.65
          ? 7500
          : 6500
        : 5500;

  let moodHint: string;
  if (hsl.l < 0.2) moodHint = "Deep shadow / nocturnal / ink";
  else if (hsl.l > 0.85) moodHint = isWarm ? "Sun-bleached paper / daylight wash" : "Mist / alabaster / airy highlight";
  else if (hsl.s < 0.2) moodHint = "Muted mineral / overcast studio";
  else if (temperature === "warm" && hsl.s > 0.55) moodHint = "Golden hour / tungsten / terracotta warmth";
  else if (temperature === "cool" && hsl.s > 0.55) moodHint = "Blue hour / crisp north light / mineral";
  else moodHint = "Balanced natural daylight";

  const suggestedPush: "warmer" | "cooler" | "quieter" | "louder" =
    hsl.s > 0.65
      ? "quieter"
      : hsl.s < 0.2
        ? "louder"
        : temperature === "warm"
          ? "cooler"
          : "warmer";

  return { temperature, kelvinEstimate, moodHint, suggestedPush };
}

/**
 * **Reverse-engineer a single colour locally (zero network, zero LLM spend).**
 * Produces OKLCH tonal ramp, WCAG 2.2 contrast pairs, nearest historical pigments,
 * brand collision warnings, lighting/mood cues, CVD preview, OKLCH harmonies, and
 * optional `DESIGN.md` token drift.
 */
export function inspectColor(
  input: string,
  designTokens?: DesignTokens | null,
): ColorInspection | null {
  const hex = normalizeHex(input);
  if (!hex) return null;
  const rgb = parseHex(hex);
  if (!rgb) return null;

  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const [labL, labA, labB] = rgbToLab(rgb.r, rgb.g, rgb.b);
  const oklch = rgbToOklch(rgb.r, rgb.g, rgb.b);

  const ramp = RAMP_STOPS.map(({ step, l, chromaScale }) => ({
    step,
    hex: oklchToHex(l, Math.max(oklch.c * chromaScale, oklch.c > 0.01 ? 0.012 : 0), oklch.h),
  }));

  const onWhite = contrastRatio(hex, "#ffffff") ?? 1;
  const onLightGround = contrastRatio(hex, TEXT_SURFACES.light.ground) ?? 1;
  const onDarkGround = contrastRatio(hex, TEXT_SURFACES.dark.ground) ?? 1;
  const onBlack = contrastRatio(hex, "#000000") ?? 1;
  const darkInkRatio = contrastRatio(hex, "#111214") ?? 1;
  const recommendedInk: "#111214" | "#ffffff" = onWhite >= darkInkRatio ? "#ffffff" : "#111214";
  const recommendedInkRatio = Math.max(onWhite, darkInkRatio);

  const pigments = PIGMENT_CATALOG.map((p) => ({
    ...p,
    deltaE: round1(deltaE(hex, p.hex)),
  }))
    .sort((a, b) => a.deltaE - b.deltaE)
    .slice(0, 3);

  const brands = BRAND_CATALOG.map((b) => {
    const d = round1(deltaE(hex, b.hex));
    return { ...b, deltaE: d, collision: d <= BRAND_COLLISION_DELTA_E };
  })
    .sort((a, b) => a.deltaE - b.deltaE)
    .slice(0, 2);

  const shiftHue = (deg: number) => oklchToHex(oklch.l, Math.max(oklch.c, 0.06), (oklch.h + deg + 360) % 360);

  return {
    hex,
    spoken: spokenColour(hex),
    rgb,
    hsl,
    lab: { l: round1(labL), a: round1(labA), b: round1(labB) },
    oklch,
    ramp,
    contrast: {
      onWhite,
      onLightGround,
      onDarkGround,
      onBlack,
      recommendedInk,
      recommendedInkRatio,
      passesBodyOnLight: onLightGround >= CONTRAST_BODY,
      passesUiOnLight: onLightGround >= CONTRAST_UI,
      passesBodyOnDark: onDarkGround >= CONTRAST_BODY,
      passesUiOnDark: onDarkGround >= CONTRAST_UI,
    },
    pigments,
    brands,
    lighting: estimateLighting(hsl),
    cvd: {
      protanopia: simulateCvd(rgb, PROTAN_M),
      deuteranopia: simulateCvd(rgb, DEUTAN_M),
      tritanopia: simulateCvd(rgb, TRITAN_M),
    },
    harmonies: {
      complementary: shiftHue(180),
      splitComplementary: [shiftHue(150), shiftHue(210)],
      analogous: [shiftHue(-30), shiftHue(30)],
    },
    designSystem: matchDesignTokens(hex, designTokens),
  };
}

/**
 * **Phase 1 — Chromatic Spectrum / Magnet Arrange.**
 * Sorts items either along an OKLCH hue × luminance spectrum (chromatic items first,
 * neutrals last by lightness, unindexed items at the end) or by perceptual CIE L*a*b*
 * proximity (`magnet`) to an `anchorHex`, then lays them out in a clean grid starting
 * at the group's existing top-left corner. Returns `items.move`-ready coordinates.
 */
export function planSpectrumArrange(
  items: readonly Item[],
  opts?: { mode?: "spectrum" | "magnet"; anchorHex?: string; columns?: number; gap?: number },
): SpectrumArrangePlan {
  const mode: "spectrum" | "magnet" = opts?.mode === "magnet" && opts.anchorHex ? "magnet" : "spectrum";
  const anchor = opts?.anchorHex ? normalizeHex(opts.anchorHex) : null;
  const rawGap = opts?.gap;
  const gap = typeof rawGap === "number" && Number.isFinite(rawGap) ? Math.max(8, rawGap) : 32;

  if (items.length === 0) {
    return { mode, moves: [], order: [] };
  }

  const annotated = items.map((item) => {
    const swatches = itemColorSwatches(item);
    const primary = swatches[0]?.hex ?? null;
    const rgb = primary ? parseHex(primary) : null;
    const oklch = rgb ? rgbToOklch(rgb.r, rgb.g, rgb.b) : null;
    const isNeutral = oklch ? oklch.c < 0.035 : true;
    let bestDelta: number | null = null;
    if (anchor && swatches.length > 0) {
      bestDelta = round1(Math.min(...swatches.map((s) => deltaE(anchor, s.hex))));
    }
    return { item, primary, oklch, isNeutral, bestDelta };
  });

  annotated.sort((a, b) => {
    if (mode === "magnet" && anchor) {
      const da = a.bestDelta ?? Number.POSITIVE_INFINITY;
      const db = b.bestDelta ?? Number.POSITIVE_INFINITY;
      return da - db || a.item.title.localeCompare(b.item.title) || a.item.id.localeCompare(b.item.id);
    }
    // Spectrum mode: chromatic items ordered by hue (0..360) then lightness desc,
    // followed by achromatic neutrals ordered light -> dark, then unindexed.
    const rankA = a.primary === null ? 2 : a.isNeutral ? 1 : 0;
    const rankB = b.primary === null ? 2 : b.isNeutral ? 1 : 0;
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === 0 && a.oklch && b.oklch) {
      const hueBandA = Math.floor(a.oklch.h / 12);
      const hueBandB = Math.floor(b.oklch.h / 12);
      if (hueBandA !== hueBandB) return hueBandA - hueBandB;
      return b.oklch.l - a.oklch.l || a.oklch.h - b.oklch.h;
    }
    if (rankA === 1 && a.oklch && b.oklch) {
      return b.oklch.l - a.oklch.l;
    }
    return a.item.title.localeCompare(b.item.title) || a.item.id.localeCompare(b.item.id);
  });

  const originX = Math.min(...items.map((i) => i.x));
  const originY = Math.min(...items.map((i) => i.y));
  const rawCols = opts?.columns;
  const cols =
    typeof rawCols === "number" && Number.isFinite(rawCols)
      ? Math.max(1, Math.floor(rawCols))
      : Math.max(1, Math.min(5, Math.ceil(Math.sqrt(items.length))));

  const moves: Array<{ itemId: string; x: number; y: number }> = [];
  let cursorY = originY;

  for (let rowStart = 0; rowStart < annotated.length; rowStart += cols) {
    const row = annotated.slice(rowStart, rowStart + cols);
    let cursorX = originX;
    let rowHeight = 0;
    for (const entry of row) {
      moves.push({
        itemId: entry.item.id,
        x: Math.round(cursorX),
        y: Math.round(cursorY),
      });
      cursorX += entry.item.width + gap;
      rowHeight = Math.max(rowHeight, entry.item.height);
    }
    cursorY += rowHeight + gap;
  }

  return {
    mode,
    moves,
    order: annotated.map((entry) => ({
      itemId: entry.item.id,
      title: entry.item.title,
      hex: entry.primary,
      hue: entry.oklch && !entry.isNeutral ? entry.oklch.h : null,
      lightness: entry.oklch ? entry.oklch.l : null,
      deltaE: entry.bestDelta,
    })),
  };
}

/**
 * **Phase 3 — Find-and-Repaint (Chromatic Refactor).**
 * Scans `#rrggbb`, `#rgb`, and `rgb(r, g, b)` colour literals in HTML, CSS, SVG,
 * or `DESIGN.md` source and shifts every match within `maxDeltaE` (default `10`)
 * of `fromHex` to `toHex`, preserving `rgb(...)` formatting when present.
 */
export function replaceColorsInText(
  source: string,
  fromHex: string,
  toHex: string,
  opts?: { maxDeltaE?: number },
): ColorReplaceResult {
  const from = normalizeHex(fromHex);
  const to = normalizeHex(toHex);
  const toRgb = to ? parseHex(to) : null;
  if (!from || !to || !toRgb) {
    return { text: source, changed: false, count: 0, replaced: [] };
  }
  const maxDeltaE = opts?.maxDeltaE ?? 10;
  const replaced: Array<{ from: string; to: string; deltaE: number }> = [];

  let out = source.replace(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g, (full, digits: string) => {
    const candidate = normalizeHex(`#${digits}`);
    if (!candidate) return full;
    const d = deltaE(from, candidate);
    if (d <= maxDeltaE && candidate !== to) {
      replaced.push({ from: candidate, to, deltaE: round1(d) });
      return to;
    }
    return full;
  });

  out = out.replace(
    /rgb\([ \t]{0,8}(\d{1,3})[ \t]{0,8},[ \t]{0,8}(\d{1,3})[ \t]{0,8},[ \t]{0,8}(\d{1,3})[ \t]{0,8}\)/gi,
    (full, rs: string, gs: string, bs: string) => {
      const r = Number(rs);
      const g = Number(gs);
      const b = Number(bs);
      if (r > 255 || g > 255 || b > 255) return full;
      const candidate = rgbToHex(r, g, b);
      const d = deltaE(from, candidate);
      if (d <= maxDeltaE && candidate !== to) {
        replaced.push({ from: candidate, to, deltaE: round1(d) });
        return `rgb(${toRgb.r}, ${toRgb.g}, ${toRgb.b})`;
      }
      return full;
    },
  );

  return {
    text: out,
    changed: replaced.length > 0,
    count: replaced.length,
    replaced,
  };
}

const HUE_SECTORS: ReadonlyArray<{ name: string; center: number; hex: string }> = [
  { name: "red", center: 0, hex: "#d93829" },
  { name: "orange", center: 30, hex: "#e06d2b" },
  { name: "amber", center: 60, hex: "#d99b26" },
  { name: "yellow", center: 90, hex: "#cfc030" },
  { name: "lime", center: 120, hex: "#76b032" },
  { name: "green", center: 150, hex: "#268a4c" },
  { name: "teal", center: 180, hex: "#21877d" },
  { name: "cyan", center: 210, hex: "#2486b5" },
  { name: "blue", center: 240, hex: "#2960c9" },
  { name: "indigo", center: 270, hex: "#5a46c7" },
  { name: "violet", center: 300, hex: "#9644bd" },
  { name: "magenta", center: 330, hex: "#c73884" },
];

/**
 * **Phase 3 — Canvas Palette DNA & Counterpoint Audit.**
 * Aggregates every item's canonical swatches across the whole canvas into a
 * 12-sector hue histogram, luminance balance, dominant palette, `DESIGN.md`
 * drift outliers, missing hues, and counterpoint colour seeds.
 */
export function auditCanvasPalette(
  canvas: CanvasContents,
  designTokens?: DesignTokens | null,
): CanvasPaletteAudit {
  const items = Object.values(canvas.items);
  const sectorWeights = HUE_SECTORS.map(() => 0);
  const sectorCounts = HUE_SECTORS.map(() => 0);
  let neutralWeight = 0;
  let totalWeight = 0;
  let darkW = 0;
  let midW = 0;
  let lightW = 0;
  let indexedItems = 0;

  const mergedDominant: Array<{ hex: string; weight: number }> = [];
  let exactCount = 0;
  let closeCount = 0;
  let offSystemCount = 0;
  const outliers: CanvasPaletteAudit["designDrift"]["outliers"] = [];
  const hasSystem = Boolean(designTokens?.colors && Object.keys(designTokens.colors).length > 0);

  for (const item of items) {
    const swatches = itemColorSwatches(item);
    if (swatches.length === 0) continue;
    indexedItems++;

    if (hasSystem) {
      const primary = swatches[0]!;
      const check = matchDesignTokens(primary.hex, designTokens);
      if (check.status === "exact") exactCount++;
      else if (check.status === "close") closeCount++;
      else if (check.status === "off-system" && check.nearest) {
        offSystemCount++;
        outliers.push({
          itemId: item.id,
          title: item.title,
          hex: primary.hex,
          nearestToken: check.nearest.name,
          deltaE: check.nearest.deltaE,
        });
      }
    }

    for (const s of swatches) {
      const rgb = parseHex(s.hex);
      if (!rgb) continue;
      const w = Math.max(0.05, s.share);
      totalWeight += w;
      const oklch = rgbToOklch(rgb.r, rgb.g, rgb.b);
      if (oklch.l < 0.38) darkW += w;
      else if (oklch.l > 0.75) lightW += w;
      else midW += w;

      if (oklch.c < 0.04) {
        neutralWeight += w;
      } else {
        const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
        const idx = Math.floor(((hsl.h + 15) % 360) / 30);
        sectorWeights[idx] = (sectorWeights[idx] ?? 0) + w;
        sectorCounts[idx] = (sectorCounts[idx] ?? 0) + 1;
      }

      const host = mergedDominant.find((m) => deltaE(m.hex, s.hex) < 8);
      if (host) host.weight += w;
      else mergedDominant.push({ hex: s.hex, weight: w });
    }
  }

  mergedDominant.sort((a, b) => b.weight - a.weight || a.hex.localeCompare(b.hex));
  const dominantPalette = mergedDominant.slice(0, 8).map((entry) => ({
    hex: entry.hex,
    share: totalWeight > 0 ? round3(entry.weight / totalWeight) : 0,
    spoken: spokenColour(entry.hex),
  }));

  const hueHistogram: PaletteHistogramSector[] = HUE_SECTORS.map((sector, idx) => ({
    name: sector.name,
    hex: sector.hex,
    count: sectorCounts[idx] ?? 0,
    share: totalWeight > 0 ? round3((sectorWeights[idx] ?? 0) / totalWeight) : 0,
  }));

  const missingHues = hueHistogram.filter((s) => s.count === 0).map((s) => s.name);

  // Suggest counterpoint seeds opposite the board's dominant chromatic swatch.
  const dominantChromatic = dominantPalette.find((d) => {
    const rgb = parseHex(d.hex);
    return rgb ? rgbToOklch(rgb.r, rgb.g, rgb.b).c >= 0.04 : false;
  });
  const counterpointSeeds: CanvasPaletteAudit["counterpointSeeds"] = [];
  if (dominantChromatic) {
    const rgb = parseHex(dominantChromatic.hex)!;
    const oklch = rgbToOklch(rgb.r, rgb.g, rgb.b);
    const targetL = darkW > lightW ? 0.72 : 0.48;
    const targetC = Math.max(0.1, Math.min(0.17, oklch.c));
    counterpointSeeds.push(
      {
        hex: oklchToHex(targetL, targetC, (oklch.h + 180) % 360),
        role: "Complementary accent",
        reason: `Balances dominant ${dominantChromatic.hex} (${dominantChromatic.spoken ?? "chromatic"}) across the hue wheel`,
      },
      {
        hex: oklchToHex(targetL, targetC * 0.9, (oklch.h + 150) % 360),
        role: "Split-complement warm/cool bridge",
        reason: "Adds tension without direct complementary clash",
      },
      {
        hex: oklchToHex(darkW > lightW ? 0.93 : 0.22, 0.015, oklch.h),
        role: darkW > lightW ? "Breathing light ground" : "Deep ink anchor",
        reason: darkW > lightW ? "Board leans dark — lifts contrast & whitespace" : "Board leans light — anchors hierarchy",
      },
    );
  }

  outliers.sort((a, b) => b.deltaE - a.deltaE || a.title.localeCompare(b.title));

  return {
    totalItems: items.length,
    indexedItems,
    dominantPalette,
    hueHistogram,
    neutralShare: totalWeight > 0 ? round3(neutralWeight / totalWeight) : 0,
    luminanceBands: {
      dark: totalWeight > 0 ? round3(darkW / totalWeight) : 0,
      mid: totalWeight > 0 ? round3(midW / totalWeight) : 0,
      light: totalWeight > 0 ? round3(lightW / totalWeight) : 0,
    },
    missingHues,
    counterpointSeeds,
    designDrift: {
      status: !hasSystem ? "no-system" : offSystemCount > 0 ? "drifted" : "aligned",
      exactCount,
      closeCount,
      offSystemCount,
      outliers: outliers.slice(0, 10),
    },
  };
}
