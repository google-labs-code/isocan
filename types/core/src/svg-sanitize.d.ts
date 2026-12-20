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
/** Maximum raw SVG byte size accepted by `sanitizeSvg` (24 MiB). */
export declare const SVG_MAX_BYTES: number;
/** Maximum non-raster attribute or `<style>` text length (256 KiB). */
export declare const SVG_MAX_ATTRIBUTE_CHARS: number;
/** Maximum expanded `<use>` instances permitted before rejecting a billion-laughs SVG bomb (OS1 WKL-29). */
export declare const SVG_MAX_USE_EXPANSIONS = 256;
/** Maximum expanded SVG element nodes across all `<use>` clones (OS1 `e37a6af0` P2-3). */
export declare const SVG_MAX_USE_EXPANDED_NODES = 200000;
/** Canonical SVG elements permitted in sanitized output. */
export declare const SVG_ALLOWED_ELEMENTS: ReadonlySet<string>;
/** Canonical SVG attributes permitted in sanitized output. */
export declare const SVG_ALLOWED_ATTRIBUTES: ReadonlySet<string>;
/**
 * Sanitize SVG `<style>` or `style=""` CSS text in linear time (OS1 ADR 0371 B2):
 * strips comments, `@import`, `@font-face`, remote `url()`, and `image-set()`,
 * fails closed on script hooks, and re-validates the joined result to defeat
 * span-removal token-rejoin attacks.
 */
export declare function sanitizeSvgCss(css: string): string;
/**
 * Rebuild an untrusted SVG string through the allowlist sanitizer (OS1 ADR 0371).
 * Returns the cleaned SVG markup, or `null` when the input is empty, exceeds
 * size/element/depth bounds, or contains no valid `<svg>` root element.
 */
export declare function sanitizeSvg(input: string): string | null;
/** Sanitize UTF-8 SVG bytes and return sanitized UTF-8 bytes, or `null` when unusable. */
export declare function sanitizeSvgBytes(bytes: Uint8Array): Uint8Array | null;
