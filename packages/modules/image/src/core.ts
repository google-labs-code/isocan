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

import { titleSlug, type Actor, type CanvasContents, type CoreModule, type ModuleEdge } from "@isocan/core";

/** Home route that generates or edits a single image on a canvas. */
export const IMAGE_GENERATE_ROUTE = "/api/m/image/generate";

/** Item property keys owned by `@isocan/image`. */
export const IMAGE_PROPS = {
  prompt: "image.prompt",
  sourceItem: "image.sourceItem",
  inputs: "image.inputs",
  idempotencyKey: "image.idempotencyKey",
  /** Studio image operation (`generate`, `edit`, `restyle`, `upscale`, `layers`, `depth`, `svg`, ...; OS1 ADR 0371). */
  op: "image.op",
  /** Compact one-line summary of infographic data sources (OS1 ADR 0371 G2/G3 `80369e25`). */
  dataSources: "image.dataSources",
} as const;

/**
 * Nano Banana 3 image studio operations (OS1 ADR 0371 E2).
 * Every op is classified `new`, `version` (same picture -> `item.addVersion`),
 * or `stack` (different picture -> new item(s) placed beside the source).
 */
export const IMAGE_OPS = [
  "generate",
  "edit",
  "restyle",
  "reframe",
  "upscale",
  "erase",
  "change_area",
  "part_edit",
  "move",
  "cut_out",
  "cut_out_remove",
  "remove_background",
  "new_background",
  "layers",
  "depth",
  "surface_shape",
  "outline_objects",
  "select_mask",
  "svg",
] as const;
export type ImageOp = (typeof IMAGE_OPS)[number];

/** Where an image studio operation's result lands on the canvas (OS1 ADR 0371 E2). */
export type ImageOpPlacement = "new" | "version" | "stack";

/** Exhaustive placement classification for every `ImageOp` (OS1 ADR 0371 E2). */
export const IMAGE_OP_PLACEMENT: Readonly<Record<ImageOp, ImageOpPlacement>> = {
  generate: "new",
  edit: "version",
  restyle: "stack",
  reframe: "version",
  upscale: "version",
  erase: "version",
  change_area: "version",
  part_edit: "version",
  move: "version",
  cut_out: "stack",
  cut_out_remove: "version",
  remove_background: "stack",
  new_background: "stack",
  layers: "stack",
  depth: "stack",
  surface_shape: "stack",
  outline_objects: "stack",
  select_mask: "stack",
  svg: "stack",
};

/** Data/cutout ops that are never offered as Style recipes (OS1 ADR 0371 E13). */
export const IMAGE_DATA_OPS: readonly ImageOp[] = [
  "remove_background",
  "cut_out",
  "cut_out_remove",
  "layers",
  "depth",
  "surface_shape",
  "outline_objects",
  "select_mask",
  "svg",
];

/** Ops whose outputs must request lossless PNG (never JPEG; OS1 ADR 0371). */
export const IMAGE_PNG_OPS: readonly ImageOp[] = [
  "cut_out",
  "remove_background",
  "layers",
  "depth",
  "surface_shape",
  "outline_objects",
  "select_mask",
];

const IMAGE_OP_SET: ReadonlySet<string> = new Set(IMAGE_OPS);
const IMAGE_DATA_OP_SET: ReadonlySet<string> = new Set(IMAGE_DATA_OPS);
const IMAGE_PNG_OP_SET: ReadonlySet<string> = new Set(IMAGE_PNG_OPS);

/** Supported NB3 output resolution tiers (OS1 ADR 0371 M3). */
export const IMAGE_SIZES = ["1K", "2K", "4K", "8K"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];
export const DEFAULT_IMAGE_SIZE: ImageSize = "1K";

/** Supported NB3 background modes (OS1 ADR 0371). */
export const IMAGE_BACKGROUNDS = ["auto", "opaque", "transparent"] as const;
export type ImageBackground = (typeof IMAGE_BACKGROUNDS)[number];

/** Maximum simultaneous part edits allowed in one `part_edit` call (OS1 ADR 0371 E9). */
export const MAX_PARTS_PER_EDIT = 5;

/** True when `value` is a recognized `ImageOp`. */
export function isImageOp(value: unknown): value is ImageOp {
  return typeof value === "string" && IMAGE_OP_SET.has(value);
}

/** True when `op` is a data/cutout operation excluded from Style catalogs (E13). */
export function isImageDataOp(op: ImageOp): boolean {
  return IMAGE_DATA_OP_SET.has(op);
}

/** Resolve placement class for an image op (`edit` defaults to `"version"` when `hasEditItem`). */
export function placementForImageOp(op: ImageOp | undefined, hasEditItem: boolean): ImageOpPlacement {
  if (op) return IMAGE_OP_PLACEMENT[op];
  return hasEditItem ? "version" : "new";
}

/** True when `modelId` names Nano Banana 3 (`gemini-nano-banana-3`). */
export function isNb3Model(modelId: string): boolean {
  const bare = modelId.trim().replace(/^(?:gemini|google):/, "").replace(/^models\//, "").toLowerCase();
  return bare === "gemini-nano-banana-3";
}

/** Structured infographic data brief stored alongside grounded visuals (OS1 ADR 0371 G2/G3). */
export interface ImageDataBrief {
  readonly title: string;
  readonly figures: readonly string[];
  readonly sources: readonly string[];
  readonly chartType?: string;
}

/** Validate a structured infographic data brief (G2/G3). */
export function validateInfographicDataBrief(
  raw: unknown,
): { ok: true; brief: ImageDataBrief } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "dataBrief must be an object with title, figures, and sources" };
  }
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title) return { ok: false, error: "dataBrief.title must be non-empty" };
  if (!Array.isArray(obj.figures) || obj.figures.length === 0) {
    return { ok: false, error: "dataBrief.figures must be a non-empty array of numeric/label strings" };
  }
  const figures = obj.figures
    .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    .map((f) => f.trim());
  if (figures.length === 0) return { ok: false, error: "dataBrief.figures must contain non-empty strings" };
  const sources = Array.isArray(obj.sources)
    ? obj.sources.filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.trim())
    : [];
  if (sources.length === 0) {
    return { ok: false, error: "dataBrief.sources must name at least one source" };
  }
  const chartType = typeof obj.chartType === "string" && obj.chartType.trim() ? obj.chartType.trim() : undefined;
  return { ok: true, brief: { title, figures, sources, ...(chartType ? { chartType } : {}) } };
}

/** Format a compact single-line summary for `image.dataSources` / context graph (OS1 `80369e25`). */
export function formatImageDataSourcesLine(brief: ImageDataBrief): string {
  const srcList = brief.sources.slice(0, 3).join(", ");
  const extra = brief.sources.length > 3 ? ` +${brief.sources.length - 3}` : "";
  return `${brief.title} (${brief.figures.length} figures; sources: ${srcList}${extra})`;
}

/**
 * Check whether numeric tokens extracted from an infographic vision read-back
 * preserve every number in the data brief (OS1 ADR 0371 G2/G3).
 */
export function checkInfographicNumberFidelity(
  brief: ImageDataBrief,
  readBackText: string,
): { ok: boolean; missing: readonly string[] } {
  const numRe = /(?<![A-Za-z0-9_])\d+(?:[.,]\d+)?%?(?![A-Za-z0-9_])/g;
  const expected = new Set<string>();
  for (const fig of brief.figures) {
    for (const m of fig.matchAll(numRe)) expected.add(m[0].replace(/,/g, ""));
  }
  const observed = new Set<string>();
  for (const m of readBackText.matchAll(numRe)) observed.add(m[0].replace(/,/g, ""));
  const missing = [...expected].filter((n) => !observed.has(n));
  return { ok: missing.length === 0, missing };
}

/**
 * Build a validated Gemini `generationConfig` for image requests enforcing
 * Nano Banana 3 guardrails (OS1 ADR 0371 M2/M3/E21):
 * - Never includes `temperature`, `topP`, `topK`, `seed`, or `maxOutputTokens` on NB3.
 * - Forces `image/png` on `IMAGE_PNG_OPS` and whenever `background === "transparent"`.
 * - Rejects `background: "transparent"` paired with explicit `image/jpeg`.
 * - Maps `upscale` -> `UPSCALE` and `svg` -> `SVG_LAYERING` tasks.
 */
export function buildImageGenerationConfig(opts: {
  readonly model: string;
  readonly op?: ImageOp;
  readonly size?: ImageSize;
  readonly background?: ImageBackground;
  readonly mimeType?: string;
  readonly hasDataBrief?: boolean;
  readonly sampling?: Readonly<Record<string, unknown>>;
}): { ok: true; generationConfig: Record<string, unknown> } | { ok: false; error: string } {
  const op = opts.op ?? "generate";
  const nb3 = isNb3Model(opts.model);
  const bg = opts.background ?? "auto";
  const needsPng = IMAGE_PNG_OP_SET.has(op) || bg === "transparent";
  const requestedMime = opts.mimeType?.trim().toLowerCase();

  if (bg === "transparent" && (requestedMime === "image/jpeg" || requestedMime === "image/jpg")) {
    return { ok: false, error: "transparent background cannot be paired with image/jpeg output (use image/png)" };
  }

  const imageConfig: Record<string, unknown> = {};
  const effectiveSize: ImageSize =
    opts.size ?? (opts.hasDataBrief || op === "depth" || op === "surface_shape" || op === "outline_objects" ? "2K" : DEFAULT_IMAGE_SIZE);
  if (nb3) {
    imageConfig.imageSize = effectiveSize;
    if (op === "upscale") imageConfig.task = "UPSCALE";
    else if (op === "svg") imageConfig.task = "SVG_LAYERING";
    if (bg !== "auto") imageConfig.background = bg;
    if (needsPng) {
      imageConfig.imageOutputOptions = { mimeType: "image/png" };
    } else if (requestedMime) {
      imageConfig.imageOutputOptions = { mimeType: requestedMime };
    }
  }

  const generationConfig: Record<string, unknown> = {
    responseModalities: ["IMAGE", "TEXT"],
    ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
  };

  // Never forward sampling params or maxOutputTokens on NB3 (ADR 0371 M2/E21).
  if (!nb3 && opts.sampling) {
    for (const [k, v] of Object.entries(opts.sampling)) {
      if (v !== undefined) generationConfig[k] = v;
    }
  }

  return { ok: true, generationConfig };
}

/** Maximum number of reference input items accepted on one image generation call (OS1 ADR 0335). */
export const IMAGE_MAX_INPUTS = 6;

/** Maximum byte size of any single input image blob read into `/api/m/image/generate` (25 MiB; OS1 WKL-16). */
export const IMAGE_MAX_INPUT_BYTES = 25 * 1024 * 1024;

/** Parse an optional `@vN` (1-based) version suffix on a canvas item reference. */
export function parseVersionedItemRef(raw: string): { itemId: string; versionNumber?: number } {
  const trimmed = raw.trim().replace(/^#/, "");
  const match = /^(.+)@v([1-9]\d*)$/i.exec(trimmed);
  if (match) {
    return { itemId: match[1]!.trim(), versionNumber: Number(match[2]) };
  }
  return { itemId: trimmed };
}

/** Maximum prompt length accepted by `POST /api/m/image/generate`. */
export const IMAGE_MAX_PROMPT_LENGTH = 2000;

/** Maximum idempotency key length accepted by `POST /api/m/image/generate`. */
export const IMAGE_MAX_IDEMPOTENCY_KEY_LENGTH = 128;

/** Request payload for `POST /api/m/image/generate`. */
export interface ImageGenerateRequest {
  canvasId: string;
  prompt: string;
  editItem?: string;
  /** Optional canvas-scoped reference items (supports `itemId@vN`; OS1 ADR 0335). */
  inputs?: string[];
  /** Optional requested aspect ratio (e.g. `16:9`, `9:16`, `4:3`, `1:1`; OS1 ADR 0367). */
  aspectRatio?: string;
  /** Optional NB3 image studio op (OS1 ADR 0371 E2). */
  op?: ImageOp;
  /** Optional output resolution tier (`1K`..`8K`; OS1 ADR 0371 M3). */
  size?: ImageSize;
  /** Optional background mode (`auto` | `opaque` | `transparent`; OS1 ADR 0371). */
  background?: ImageBackground;
  /** Optional structured data brief for grounded infographics (OS1 ADR 0371 G2/G3). */
  dataBrief?: ImageDataBrief;
  model?: string;
  idempotencyKey?: string;
  actor?: Actor;
}

/** Additional output landed when an image op returns multiple items (OS1 ADR 0371). */
export interface ImageGenerateOutputItem {
  itemId: string;
  versionId: string;
  blobHash: string;
  mimeType: string;
}

/** Response payload returned by `POST /api/m/image/generate`. */
export interface ImageGenerateResponse {
  itemId: string;
  versionId: string;
  blobHash: string;
  mimeType: string;
  model: string;
  credentialRef: string;
  /** Additional items when NB3 returns multi-image outputs (layers, cutouts, SVG+preview). */
  outputs?: readonly ImageGenerateOutputItem[];
  cached?: boolean;
}

/** Validate an image generation or edit prompt. */
export function validateImagePrompt(
  raw: unknown,
): { ok: true; prompt: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "an image request carries a non-empty `prompt`" };
  }
  const prompt = raw.trim();
  if (!prompt) {
    return { ok: false, error: "an image request carries a non-empty `prompt`" };
  }
  if (prompt.length > IMAGE_MAX_PROMPT_LENGTH) {
    return {
      ok: false,
      error: `image \`prompt\` is at most ${IMAGE_MAX_PROMPT_LENGTH} characters (got ${prompt.length})`,
    };
  }
  return { ok: true, prompt };
}

/** Safe filename derived from the prompt and mime type. */
export function imageFilename(prompt: string, mimeType: string): string {
  const slug = titleSlug(prompt, { max: 40, ascii: true });
  const base = mimeType.toLowerCase().split(";")[0]?.trim() ?? "image/png";
  const ext =
    base === "image/jpeg" || base === "image/jpg"
      ? "jpg"
      : base === "image/webp"
        ? "webp"
        : base === "image/svg+xml"
          ? "svg"
          : "png";
  return `${slug || "image"}.${ext}`;
}

/**
 * **The record both surfaces register** (Open Stitch phase 3).
 *
 * Owns `image.prompt`, `image.sourceItem`, `image.inputs`, `image.op`,
 * `image.dataSources`, and `image.idempotencyKey`, remaps `image.sourceItem`
 * on copy, and exposes provenance edges from source items to derived images.
 */
export const imageModule: CoreModule = {
  name: "@isocan/image",
  propertyKeys: [
    IMAGE_PROPS.prompt,
    IMAGE_PROPS.sourceItem,
    IMAGE_PROPS.inputs,
    IMAGE_PROPS.idempotencyKey,
    IMAGE_PROPS.op,
    IMAGE_PROPS.dataSources,
  ],
  itemReferenceProperties: [IMAGE_PROPS.sourceItem],
  edges(canvas: CanvasContents): ModuleEdge[] {
    const out: ModuleEdge[] = [];
    for (const item of Object.values(canvas.items)) {
      const seen = new Set<string>();
      const srcId = item.properties?.[IMAGE_PROPS.sourceItem];
      if (srcId && srcId !== item.id && canvas.items[srcId]) {
        seen.add(srcId);
        out.push({ from: canvas.items[srcId]!, to: item });
      }
      const rawInputs = item.properties?.[IMAGE_PROPS.inputs];
      if (rawInputs) {
        for (const token of rawInputs.split(",").map((s) => s.trim()).filter(Boolean)) {
          const { itemId } = parseVersionedItemRef(token);
          if (itemId && itemId !== item.id && !seen.has(itemId) && canvas.items[itemId]) {
            seen.add(itemId);
            out.push({ from: canvas.items[itemId]!, to: item });
          }
        }
      }
    }
    return out;
  },
};

export default imageModule;
