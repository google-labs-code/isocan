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
 * **Phase 2 — Colour → Wikipedia, Wikimedia Commons & Open-Access Museum Archives**
 * (`docs/projects/dropper/design.md` §5, dropper phase 2).
 *
 * Pure, fetch-injectable connectors shared by the CLI (`isocan color archive`)
 * and the web app (`ColorLensBar` → Archives). Zero API keys, zero LLM spend:
 * - **Art Institute of Chicago** (`api.artic.edu`) — native HSL colour query over
 *   CC0 public-domain artworks with IIIF thumbnails.
 * - **Wikipedia & Wikimedia Commons** (`en.wikipedia.org` / `commons.wikimedia.org`) —
 *   nearest pigment/colour article + open-license Commons imagery.
 */

import { COLOR_SWATCHES_PROP, inspectColor, normalizeHex } from "./dropper.ts";
import { deltaE, formatMoodSwatches } from "./mood-swatches.ts";

/** Which open-access visual archive(s) `searchColorArchives` queries. */
export type ArchiveSource = "wikimedia" | "aic" | "all";

/** One colour-matched public-domain or open-license reference returned by an external archive. */
export interface ArchiveColorItem {
  id: string;
  source: "wikimedia" | "aic";
  title: string;
  imageUrl: string;
  thumbUrl: string;
  pageUrl: string;
  credit: string;
  license: string;
  matchedHex: string;
  deltaE: number;
  note?: string;
}

/** Combined result of searching Wikipedia, Wikimedia Commons, and museum archives for a hex colour. */
export interface ArchiveSearchResult {
  queryHex: string;
  spoken: string | null;
  nearestPigment: string;
  wikipediaColorArticle: { title: string; url: string } | null;
  items: ArchiveColorItem[];
  errors: Array<{ source: string; message: string }>;
}

const DEFAULT_ARCHIVE_LIMIT = 8;
const MAX_ARCHIVE_LIMIT = 24;
const SAFE_AIC_IMAGE_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

const SAFE_RASTER_MIMES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * Validate an external archive response's Content-Type against an explicit raster image allowlist.
 * Rejects `text/html`, `image/svg+xml`, or unknown types so error pages or active scripts can never be poured onto a canvas.
 */
export function safeArchiveRasterMime(rawContentType: string | null | undefined): { mime: string; ext: string } | null {
  if (!rawContentType) return null;
  const mime = rawContentType.split(";")[0]!.trim().toLowerCase();
  const ext = SAFE_RASTER_MIMES[mime];
  return ext ? { mime, ext } : null;
}

function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hslToHex(hDeg: number, sPct: number, lPct: number): string {
  const h = ((hDeg % 360) + 360) % 360;
  const s = Math.max(0, Math.min(100, sPct)) / 100;
  const l = Math.max(0, Math.min(100, lPct)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const hex = (v: number) => clampByte((v + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Linear-time tag stripper (no regex HTML sanitizer) for Commons extmetadata text. */
function stripHtmlTags(raw: string): string {
  let out = "";
  let inTag = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "<") {
      inTag = true;
      continue;
    }
    if (ch === ">") {
      inTag = false;
      continue;
    }
    if (!inTag) out += ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

function cleanPigmentSearchTerm(name: string): string {
  const paren = name.indexOf("(");
  return (paren > 0 ? name.slice(0, paren) : name).trim();
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

interface AicArtworkHit {
  id?: number;
  title?: string;
  artist_display?: string;
  date_display?: string;
  medium_display?: string;
  image_id?: string | null;
  color?: { h?: number; s?: number; l?: number } | null;
}

async function queryArtInstitute(
  queryHex: string,
  hsl: { h: number; s: number; l: number },
  limit: number,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<ArchiveColorItem[]> {
  const sPct = Math.round(hsl.s * 100);
  const lPct = Math.round(hsl.l * 100);
  const h = Math.round(hsl.h);
  const filters: Array<Record<string, unknown>> = [
    { term: { is_public_domain: true } },
    { exists: { field: "image_id" } },
    { range: { "color.l": { gte: Math.max(0, lPct - 26), lte: Math.min(100, lPct + 26) } } },
  ];

  if (sPct < 16) {
    filters.push({ range: { "color.s": { lte: 22 } } });
  } else {
    const lo = h - 24;
    const hi = h + 24;
    if (lo < 0) {
      filters.push({
        bool: {
          should: [
            { range: { "color.h": { gte: 360 + lo, lte: 360 } } },
            { range: { "color.h": { gte: 0, lte: hi } } },
          ],
          minimum_should_match: 1,
        },
      });
    } else if (hi > 360) {
      filters.push({
        bool: {
          should: [
            { range: { "color.h": { gte: lo, lte: 360 } } },
            { range: { "color.h": { gte: 0, lte: hi - 360 } } },
          ],
          minimum_should_match: 1,
        },
      });
    } else {
      filters.push({ range: { "color.h": { gte: lo, lte: hi } } });
    }
    filters.push({ range: { "color.s": { gte: Math.max(10, sPct - 35) } } });
  }

  const params = JSON.stringify({
    query: { bool: { filter: filters } },
    size: Math.min(24, Math.max(limit * 3, 12)),
  });
  const url =
    "https://api.artic.edu/api/v1/artworks/search" +
    `?params=${encodeURIComponent(params)}` +
    "&fields=id,title,artist_display,date_display,medium_display,image_id,color";

  const res = await fetcher(url, {
    headers: { Accept: "application/json" },
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`Art Institute API returned HTTP ${res.status}`);
  const payload = (await res.json()) as { data?: AicArtworkHit[] };
  const hits = Array.isArray(payload.data) ? payload.data : [];

  const out: ArchiveColorItem[] = [];
  for (const hit of hits) {
    if (!hit.id || typeof hit.image_id !== "string" || !SAFE_AIC_IMAGE_ID_RE.test(hit.image_id)) continue;
    const encodedImageId = encodeURIComponent(hit.image_id);
    const artHex =
      hit.color &&
      typeof hit.color.h === "number" &&
      typeof hit.color.s === "number" &&
      typeof hit.color.l === "number"
        ? hslToHex(hit.color.h, hit.color.s, hit.color.l)
        : queryHex;
    const d = round1(deltaE(queryHex, artHex));
    const artist = (hit.artist_display ?? "Art Institute of Chicago").split("\n")[0]!.trim();
    const noteParts = [hit.date_display, hit.medium_display].filter(Boolean);
    out.push({
      id: `aic_${hit.id}`,
      source: "aic",
      title: (hit.title ?? `Artwork #${hit.id}`).trim(),
      imageUrl: `https://www.artic.edu/iiif/2/${encodedImageId}/full/843,/0/default.jpg`,
      thumbUrl: `https://www.artic.edu/iiif/2/${encodedImageId}/full/480,/0/default.jpg`,
      pageUrl: `https://www.artic.edu/artworks/${encodeURIComponent(String(hit.id))}`,
      credit: artist || "Art Institute of Chicago",
      license: "CC0 Public Domain",
      matchedHex: artHex,
      deltaE: d,
      ...(noteParts.length > 0 ? { note: noteParts.join(" · ") } : {}),
    });
  }

  out.sort((a, b) => a.deltaE - b.deltaE || a.title.localeCompare(b.title));
  return out.slice(0, limit);
}

interface CommonsPage {
  pageid?: number;
  title?: string;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    mime?: string;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

async function queryWikimedia(
  queryHex: string,
  pigmentName: string,
  pigmentHex: string,
  spoken: string | null,
  limit: number,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<{
  article: { title: string; url: string } | null;
  items: ArchiveColorItem[];
}> {
  const term = cleanPigmentSearchTerm(pigmentName);
  const articleUrl =
    "https://en.wikipedia.org/w/api.php" +
    `?action=opensearch&search=${encodeURIComponent(term)}&limit=1&namespace=0&format=json&origin=*`;

  const searchTerms = spoken && !term.toLowerCase().includes(spoken) ? `${term} ${spoken}` : term;
  const commonsUrl =
    "https://commons.wikimedia.org/w/api.php" +
    `?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(`${searchTerms} filetype:bitmap`)}` +
    `&gsrlimit=${Math.min(18, Math.max(limit * 2, 10))}` +
    "&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=560&format=json&origin=*";

  const [wikiRes, commonsRes] = await Promise.all([
    fetcher(articleUrl, { headers: { Accept: "application/json" }, ...(signal ? { signal } : {}) }).catch(() => null),
    fetcher(commonsUrl, { headers: { Accept: "application/json" }, ...(signal ? { signal } : {}) }),
  ]);

  let article: { title: string; url: string } | null = null;
  if (wikiRes?.ok) {
    try {
      const open = (await wikiRes.json()) as [string, string[], string[], string[]];
      const title = open[1]?.[0];
      const url = safeHttpsUrl(open[3]?.[0]);
      if (title && url) article = { title, url };
    } catch {
      // Non-fatal if opensearch omits article.
    }
  }

  if (!commonsRes.ok) throw new Error(`Wikimedia Commons API returned HTTP ${commonsRes.status}`);
  const payload = (await commonsRes.json()) as { query?: { pages?: Record<string, CommonsPage> } };
  const pages = Object.values(payload.query?.pages ?? {});
  const pigmentDelta = round1(deltaE(queryHex, pigmentHex));

  const items: ArchiveColorItem[] = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    const thumbUrl = safeHttpsUrl(info?.thumburl);
    const imageUrl = safeHttpsUrl(info?.url);
    if (!thumbUrl || !imageUrl) continue;
    if (info?.mime && !safeArchiveRasterMime(info.mime)) continue;
    const pageUrl = safeHttpsUrl(info?.descriptionurl) ?? imageUrl;
    const rawTitle = (page.title ?? "Wikimedia file").replace(/^File:/i, "").replace(/\.[^.]+$/, "");
    const meta = info?.extmetadata ?? {};
    const artist = meta.Artist?.value ? stripHtmlTags(meta.Artist.value).slice(0, 80) : "Wikimedia Commons";
    const license = meta.LicenseShortName?.value ? stripHtmlTags(meta.LicenseShortName.value) : "Wikimedia";
    const desc = meta.ImageDescription?.value ? stripHtmlTags(meta.ImageDescription.value).slice(0, 120) : undefined;
    items.push({
      id: `wm_${page.pageid ?? items.length}`,
      source: "wikimedia",
      title: rawTitle,
      imageUrl,
      thumbUrl,
      pageUrl,
      credit: artist || "Wikimedia Commons",
      license,
      matchedHex: pigmentHex,
      deltaE: pigmentDelta,
      ...(desc ? { note: desc } : {}),
    });
    if (items.length >= limit) break;
  }

  return { article, items };
}

/**
 * **Search Wikipedia, Wikimedia Commons, and the Art Institute of Chicago for images matching a colour.**
 * Zero API keys and zero LLM spend; works identically from CLI and browser.
 */
export async function searchColorArchives(
  hex: string,
  opts?: { source?: ArchiveSource; limit?: number; fetcher?: typeof fetch; signal?: AbortSignal },
): Promise<ArchiveSearchResult> {
  const clean = normalizeHex(hex);
  const inspected = clean ? inspectColor(clean) : null;
  if (!clean || !inspected) {
    throw new Error(`invalid colour "${hex}" — expected #rgb or #rrggbb`);
  }

  const source: ArchiveSource = opts?.source ?? "all";
  const limit = Math.max(1, Math.min(MAX_ARCHIVE_LIMIT, opts?.limit ?? DEFAULT_ARCHIVE_LIMIT));
  const fetcher = opts?.fetcher ?? fetch;
  const nearest = inspected.pigments[0]!;
  const errors: Array<{ source: string; message: string }> = [];
  let wikipediaColorArticle: { title: string; url: string } | null = null;
  const combined: ArchiveColorItem[] = [];

  const wantAic = source === "all" || source === "aic";
  const wantWiki = source === "all" || source === "wikimedia";
  const perSource = source === "all" ? Math.ceil(limit / 2) : limit;

  await Promise.all([
    wantAic
      ? queryArtInstitute(clean, inspected.hsl, perSource, fetcher, opts?.signal)
          .then((rows) => {
            combined.push(...rows);
          })
          .catch((err: unknown) => {
            errors.push({ source: "aic", message: err instanceof Error ? err.message : String(err) });
          })
      : Promise.resolve(),
    wantWiki
      ? queryWikimedia(clean, nearest.name, nearest.hex, inspected.spoken, perSource, fetcher, opts?.signal)
          .then(({ article, items }) => {
            wikipediaColorArticle = article;
            combined.push(...items);
          })
          .catch((err: unknown) => {
            errors.push({ source: "wikimedia", message: err instanceof Error ? err.message : String(err) });
          })
      : Promise.resolve(),
  ]);

  combined.sort((a, b) => a.deltaE - b.deltaE || a.source.localeCompare(b.source) || a.title.localeCompare(b.title));

  return {
    queryHex: clean,
    spoken: inspected.spoken,
    nearestPigment: nearest.name,
    wikipediaColorArticle,
    items: combined.slice(0, limit),
    errors,
  };
}

/**
 * **Canonical canvas item properties when pouring an archive image onto the board.**
 * Compatible with `isocan mood keep` (`mood=candidate`) while preserving source attribution.
 */
export function archiveItemProperties(item: ArchiveColorItem, queryHex: string): Record<string, string> {
  const cleanQuery = normalizeHex(queryHex) ?? item.matchedHex;
  const swatches = formatMoodSwatches(
    item.matchedHex === cleanQuery
      ? [{ hex: item.matchedHex, share: 1 }]
      : [
          { hex: item.matchedHex, share: 0.7 },
          { hex: cleanQuery, share: 0.3 },
        ],
  );
  return {
    mood: "candidate",
    moodAxis: `archive: ${item.source === "aic" ? "Art Institute of Chicago" : "Wikimedia Commons"}`,
    colorSource: item.source,
    sourceUrl: item.pageUrl,
    colorCredit: item.credit,
    colorLicense: item.license,
    [COLOR_SWATCHES_PROP]: swatches,
  };
}
