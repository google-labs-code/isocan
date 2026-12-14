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
 * **Allowlist SVG sanitizer (OS1 ADR 0371 P1-1 / B2 / Tier 1 P2s).**
 *
 * Rebuilds model-authored or user-edited SVG documents from scratch using
 * `parse5` (already a `@isocan/core` dependency; kept out of the web entry
 * chunk via subpath export `@isocan/core/svg-sanitize`). Nothing the parser
 * misreads can survive because the output is emitted solely by our own
 * escaping serializer over allowlisted SVG elements and attributes.
 *
 * Linear-time guarantees on hostile inputs:
 * - Every CSS pass and prologue strip is a single forward scan (`indexOf`).
 * - `<style>` text children are joined and validated once (defeating
 *   `ur<!--x-->l(` and CDATA split rejoin tricks).
 * - Legacy CSS script hooks (`expression(`, `javascript:`, `-moz-binding`,
 *   `behavior:`) fail closed by dropping the entire CSS value/stylesheet
 *   rather than deleting substrings that could rejoin neighbours into `url(`.
 */

import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

/** Maximum raw SVG byte size accepted by `sanitizeSvg` (24 MiB). */
export const SVG_MAX_BYTES = 24 * 1024 * 1024;
/** Maximum non-raster attribute or `<style>` text length (256 KiB). */
export const SVG_MAX_ATTRIBUTE_CHARS = 256 * 1024;

const MAX_ELEMENTS = 50_000;
const MAX_DEPTH = 64;
/** Maximum expanded `<use>` instances permitted before rejecting a billion-laughs SVG bomb (OS1 WKL-29). */
export const SVG_MAX_USE_EXPANSIONS = 256;
/** Maximum expanded SVG element nodes across all `<use>` clones (OS1 `e37a6af0` P2-3). */
export const SVG_MAX_USE_EXPANDED_NODES = 200_000;
/** Maximum nested `<use>` reference chain depth (OS1 WKL-29). */
const SVG_MAX_USE_DEPTH = 8;

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

const CANONICAL_ELEMENTS = [
  "svg", "g", "defs", "symbol", "use", "title", "desc",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "textPath", "image",
  "linearGradient", "radialGradient", "stop", "pattern", "clipPath", "mask", "marker", "style",
  "filter", "feBlend", "feColorMatrix", "feComponentTransfer", "feFuncR", "feFuncG", "feFuncB", "feFuncA",
  "feComposite", "feFlood", "feGaussianBlur", "feMerge", "feMergeNode", "feMorphology", "feOffset",
  "feDropShadow", "feTurbulence", "feDisplacementMap", "feTile",
] as const;

/** Canonical SVG elements permitted in sanitized output. */
export const SVG_ALLOWED_ELEMENTS: ReadonlySet<string> = new Set(CANONICAL_ELEMENTS);

const ELEMENT_BY_LOWER = new Map<string, string>(
  CANONICAL_ELEMENTS.map((name) => [name.toLowerCase(), name]),
);

const CANONICAL_ATTRIBUTES = [
  "id", "class", "style", "transform", "viewBox", "preserveAspectRatio", "version",
  "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "fr",
  "d", "points", "pathLength",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap",
  "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "vector-effect", "paint-order",
  "opacity", "color", "display", "visibility", "overflow", "mix-blend-mode", "isolation",
  "clip-path", "clip-rule", "clipPathUnits", "mask", "maskUnits", "maskContentUnits",
  "filter", "filterUnits", "primitiveUnits", "gradientUnits", "gradientTransform", "spreadMethod",
  "offset", "stop-color", "stop-opacity", "patternUnits", "patternContentUnits", "patternTransform",
  "marker-start", "marker-mid", "marker-end", "markerWidth", "markerHeight", "markerUnits", "refX", "refY", "orient",
  "font-family", "font-size", "font-weight", "font-style", "font-variant", "font-stretch",
  "letter-spacing", "word-spacing", "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift",
  "text-decoration", "writing-mode", "direction", "unicode-bidi", "xml:space",
  "dx", "dy", "rotate", "textLength", "lengthAdjust", "startOffset", "method", "spacing", "side",
  "shape-rendering", "text-rendering", "image-rendering", "color-interpolation", "color-interpolation-filters",
  "flood-color", "flood-opacity", "lighting-color",
  "in", "in2", "result", "stdDeviation", "mode", "type", "values", "operator", "k1", "k2", "k3", "k4",
  "tableValues", "slope", "intercept", "amplitude", "exponent", "radius", "baseFrequency", "numOctaves",
  "seed", "stitchTiles", "scale", "xChannelSelector", "yChannelSelector", "edgeMode",
  "href", "xlink:href", "role", "aria-label",
] as const;

/** Canonical SVG attributes permitted in sanitized output. */
export const SVG_ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set(CANONICAL_ATTRIBUTES);

const ATTR_BY_LOWER = new Map<string, string>(
  CANONICAL_ATTRIBUTES.map((name) => [name.toLowerCase(), name]),
);

const FRAGMENT_HREF_ELEMENTS: ReadonlySet<string> = new Set([
  "use", "textPath", "linearGradient", "radialGradient", "pattern", "filter",
]);
const RASTER_DATA_URL = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]*$/i;
const FRAGMENT = /^#[A-Za-z_][\w.:-]*$/;
const DATA_ATTR = /^data-[a-z0-9_.-]{1,64}$/;
const CSS_SCRIPT_HOOK = /expression\s*\(|javascript:|-moz-binding|behavior\s*:/i;
const REMOTE_LITERAL = /(['"]?)(?:[a-z][a-z0-9+.-]{0,30}:)?\/\/[^'"\s);]*\1/gi;

function indexOfBefore(s: string, ch: string, from: number, end: number): number {
  for (let i = from; i < end; i++) {
    if (s[i] === ch) return i;
  }
  return -1;
}

function stripSpans(s: string, open: RegExp, close: string): string {
  let out = "";
  let cursor = 0;
  open.lastIndex = 0;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    out += s.slice(cursor, m.index);
    const end = s.indexOf(close, m.index + m[0].length);
    if (end < 0) return out;
    cursor = end + close.length;
    open.lastIndex = cursor;
  }
  return out + s.slice(cursor);
}

function rewriteUrls(s: string, mode: "none" | "reject"): string | null {
  const start = /url\s*\(/gi;
  let out = "";
  let cursor = 0;
  for (let m = start.exec(s); m; m = start.exec(s)) {
    const innerStart = m.index + m[0].length;
    const close = s.indexOf(")", innerStart);
    if (close < 0) return null;
    let inner = s.slice(innerStart, close).trim();
    const q = inner[0];
    if ((q === '"' || q === "'") && inner.length >= 2 && inner[inner.length - 1] === q) {
      inner = inner.slice(1, -1).trim();
    }
    if (/['"()]/.test(inner)) return null;
    out += s.slice(cursor, m.index);
    if (FRAGMENT.test(inner)) {
      out += s.slice(m.index, close + 1);
    } else if (mode === "reject") {
      return null;
    } else {
      out += "none";
    }
    cursor = close + 1;
    start.lastIndex = cursor;
  }
  return out + s.slice(cursor);
}

function cssValueSafe(value: string): string | null {
  const v = value.replace(/\\/g, "");
  if (/@import|@font-face|image-set\s*\(/i.test(v) || CSS_SCRIPT_HOOK.test(v)) return null;
  if (v.includes("//")) return null;
  return rewriteUrls(v, "reject") === null ? null : v;
}

/**
 * Sanitize SVG `<style>` or `style=""` CSS text in linear time (OS1 ADR 0371 B2):
 * strips comments, `@import`, `@font-face`, remote `url()`, and `image-set()`,
 * fails closed on script hooks, and re-validates the joined result to defeat
 * span-removal token-rejoin attacks.
 */
export function sanitizeSvgCss(css: string): string {
  const unescaped = css.replace(/\\/g, "");
  if (CSS_SCRIPT_HOOK.test(unescaped)) return "";
  let out = stripSpans(unescaped, /\/\*/g, "*/");
  out = stripSpans(out, /@import/gi, ";");
  out = stripSpans(out, /@font-face\s*\{/gi, "}");
  const urls = rewriteUrls(out, "none");
  if (urls === null) return "";
  out = urls.replace(/(?:-webkit-)?image-set\s*\(/gi, "none(").replace(REMOTE_LITERAL, "none");
  return cssValueSafe(out) === null ? "" : out;
}

/**
 * Strip `<!DOCTYPE ...>` (including internal subsets) and `<? ... ?>`
 * processing instructions in linear time before parsing.
 */
function stripPrologue(s: string): string {
  const noPi = stripSpans(s, /<\?/g, "?>");
  const open = /<!DOCTYPE/gi;
  let out = "";
  let cursor = 0;
  for (let m = open.exec(noPi); m; m = open.exec(noPi)) {
    out += noPi.slice(cursor, m.index);
    const from = m.index + m[0].length;
    const gt = noPi.indexOf(">", from);
    const br = indexOfBefore(noPi, "[", from, gt < 0 ? noPi.length : gt);
    let end: number;
    if (br >= 0 && (gt < 0 || br < gt)) {
      const subsetEnd = noPi.indexOf("]", br);
      end = subsetEnd < 0 ? -1 : noPi.indexOf(">", subsetEnd);
    } else {
      end = gt;
    }
    if (end < 0) return out;
    cursor = end + 1;
    open.lastIndex = cursor;
  }
  return out + noPi.slice(cursor);
}

/**
 * Unwrap `<![CDATA[...]]>` inside `<svg>` text so parse5 does not drop CDATA
 * blocks as bogus comments while still keeping CDATA payloads strictly escaped
 * inside `<style>` or text nodes.
 */
function normalizeSvgCdata(s: string): string {
  const open = /<!\[CDATA\[/g;
  let out = "";
  let cursor = 0;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    out += s.slice(cursor, m.index);
    const start = m.index + m[0].length;
    const end = s.indexOf("]]>", start);
    if (end < 0) return out;
    out += escText(s.slice(start, end));
    cursor = end + 3;
    open.lastIndex = cursor;
  }
  return out + s.slice(cursor);
}

function hrefSafe(element: string, value: string): boolean {
  const v = value.trim();
  if (element === "image") return RASTER_DATA_URL.test(v);
  return FRAGMENT_HREF_ELEMENTS.has(element) && FRAGMENT.test(v);
}

function escText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escAttr(s: string): string {
  return escText(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

type P5Child = DefaultTreeAdapterMap["childNode"];
type P5Element = DefaultTreeAdapterMap["element"];
type P5Text = DefaultTreeAdapterMap["textNode"];

function isElement(node: P5Child): node is P5Element {
  return "tagName" in node && "attrs" in node;
}

function isText(node: P5Child): node is P5Text {
  return node.nodeName === "#text";
}

function styleSheetText(styleEl: P5Element): string {
  const parts: string[] = [];
  let total = 0;
  for (const child of styleEl.childNodes) {
    if (!isText(child)) continue;
    total += child.value.length;
    if (total > SVG_MAX_ATTRIBUTE_CHARS) return "";
    parts.push(child.value);
  }
  return sanitizeSvgCss(parts.join(""));
}

function utf8ByteLength(input: string): number {
  return new TextEncoder().encode(input).byteLength;
}

/**
 * Rebuild an untrusted SVG string through the allowlist sanitizer (OS1 ADR 0371).
 * Returns the cleaned SVG markup, or `null` when the input is empty, exceeds
 * size/element/depth bounds, or contains no valid `<svg>` root element.
 */
export function sanitizeSvg(input: string): string | null {
  if (!input || utf8ByteLength(input) > SVG_MAX_BYTES) return null;
  const startMatch = /<svg(?:\s|>|\/)/i.exec(input);
  if (!startMatch || startMatch.index === undefined) return null;
  const body = normalizeSvgCdata(stripPrologue(input.slice(startMatch.index)));

  let fragment: DefaultTreeAdapterMap["documentFragment"];
  try {
    fragment = parseFragment(body);
  } catch {
    return null;
  }

  const root = fragment.childNodes.find(
    (n): n is P5Element => isElement(n) && n.tagName.toLowerCase() === "svg" && n.namespaceURI === SVG_NS,
  );
  if (!root) return null;

  let elements = 0;
  let overflow = false;
  const out: string[] = [];
  // Track `<element id="...">` -> nested `<use href="#target">` edges and
  // direct subtree node counts to catch cyclic, exponential, or wide-clone
  // `<use>` billion-laughs expansion bombs (OS1 WKL-29 + `e37a6af0` P2-3).
  const definedIds = new Set<string>();
  const useEdgesByOwner = new Map<string, string[]>();
  const subtreeNodesByOwner = new Map<string, number>();
  const rootUseTargets: string[] = [];
  const ownerIdStack: string[] = [];

  const walk = (node: P5Child, depth: number): void => {
    if (overflow) return;
    if (isText(node)) {
      out.push(escText(node.value));
      return;
    }
    if (!isElement(node)) return;
    if (node.namespaceURI !== SVG_NS) return;
    const canonicalName = ELEMENT_BY_LOWER.get(node.tagName.toLowerCase());
    if (!canonicalName) return;
    if (++elements > MAX_ELEMENTS || depth > MAX_DEPTH) {
      overflow = true;
      return;
    }
    for (const ownerId of ownerIdStack) {
      subtreeNodesByOwner.set(ownerId, (subtreeNodesByOwner.get(ownerId) ?? 0) + 1);
    }

    const attrs: string[] = [];
    if (depth === 0) {
      attrs.push(`xmlns="${SVG_NS}"`, `xmlns:xlink="${XLINK_NS}"`);
    }
    let nodeId: string | null = null;
    let useTargetId: string | null = null;
    for (const a of node.attrs) {
      const fullName = a.prefix ? `${a.prefix}:${a.name}` : a.name;
      const lower = fullName.toLowerCase();
      if (lower.startsWith("on") || lower === "xmlns" || lower.startsWith("xmlns:")) continue;
      const canonicalAttr = ATTR_BY_LOWER.get(lower) ?? (DATA_ATTR.test(lower) ? lower : undefined);
      if (!canonicalAttr) continue;

      let value: string | null = a.value;
      const isHref = canonicalAttr === "href" || canonicalAttr === "xlink:href";
      const isRasterHref = canonicalName === "image" && isHref;
      if (!isRasterHref && value.length > SVG_MAX_ATTRIBUTE_CHARS) continue;

      if (isHref) {
        if (!hrefSafe(canonicalName, value)) continue;
        value = value.trim().replace(/\s+/g, "");
        if (canonicalName === "use" && value.startsWith("#")) {
          useTargetId = value.slice(1);
        }
      } else {
        value = cssValueSafe(value);
        if (value === null) continue;
        if (canonicalAttr === "style") value = sanitizeSvgCss(value);
        if (canonicalAttr === "id" && value.trim()) {
          nodeId = value.trim();
        }
      }
      attrs.push(`${canonicalAttr}="${escAttr(value)}"`);
    }

    if (nodeId) {
      definedIds.add(nodeId);
      if (!subtreeNodesByOwner.has(nodeId)) subtreeNodesByOwner.set(nodeId, 1);
    }
    if (useTargetId) {
      if (ownerIdStack.length === 0) {
        rootUseTargets.push(useTargetId);
      } else {
        // Attach `<use>` to its immediate enclosing `id` owner so nested `<g id="a"><g id="b"><use/></g></g>`
        // does not double-count, while still propagating up via `ownerIdStack` when outer `<g>` has direct `<use>`.
        const immediateOwner = ownerIdStack[ownerIdStack.length - 1]!;
        let list = useEdgesByOwner.get(immediateOwner);
        if (!list) {
          list = [];
          useEdgesByOwner.set(immediateOwner, list);
        }
        list.push(useTargetId);
      }
    }

    out.push(`<${canonicalName}${attrs.length ? ` ${attrs.join(" ")}` : ""}>`);
    if (canonicalName === "style") {
      out.push(escText(styleSheetText(node)));
    } else {
      if (nodeId) ownerIdStack.push(nodeId);
      for (const child of node.childNodes) {
        walk(child, depth + 1);
      }
      if (nodeId) ownerIdStack.pop();
    }
    out.push(`</${canonicalName}>`);
  };

  walk(root, 0);
  if (overflow) return null;

  // Reject cyclic, exponential, or wide-subtree `<use>` expansion chains (OS1 WKL-29 + `e37a6af0` P2-3).
  let totalUseExpansions = 0;
  let totalExpandedNodes = elements;
  const memoCost = new Map<string, { instances: number; nodes: number }>();
  const visiting = new Set<string>();
  const measureUseTarget = (
    targetId: string,
    chainDepth: number,
  ): { instances: number; nodes: number } | null => {
    if (chainDepth > SVG_MAX_USE_DEPTH) return null;
    if (visiting.has(targetId)) return null; // cycle
    const cached = memoCost.get(targetId);
    if (cached !== undefined) return cached;
    visiting.add(targetId);
    let instances = 1;
    let nodes = subtreeNodesByOwner.get(targetId) ?? 1;
    const refs = useEdgesByOwner.get(targetId) ?? [];
    for (const ref of refs) {
      const sub = measureUseTarget(ref, chainDepth + 1);
      if (sub === null) return null;
      instances += sub.instances;
      nodes += sub.nodes;
      if (instances > SVG_MAX_USE_EXPANSIONS || nodes > SVG_MAX_USE_EXPANDED_NODES) return null;
    }
    visiting.delete(targetId);
    const result = { instances, nodes };
    memoCost.set(targetId, result);
    return result;
  };
  for (const id of definedIds) {
    if (!useEdgesByOwner.has(id)) continue;
    if (measureUseTarget(id, 0) === null) return null;
  }
  for (const target of rootUseTargets) {
    const cost = measureUseTarget(target, 1);
    if (cost === null) return null;
    totalUseExpansions += cost.instances;
    totalExpandedNodes += cost.nodes;
    if (
      totalUseExpansions > SVG_MAX_USE_EXPANSIONS ||
      totalExpandedNodes > SVG_MAX_USE_EXPANDED_NODES
    ) {
      return null;
    }
  }

  return out.join("");
}

/** Sanitize UTF-8 SVG bytes and return sanitized UTF-8 bytes, or `null` when unusable. */
export function sanitizeSvgBytes(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength === 0 || bytes.byteLength > SVG_MAX_BYTES) return null;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const clean = sanitizeSvg(text);
  return clean === null ? null : new TextEncoder().encode(clean);
}
