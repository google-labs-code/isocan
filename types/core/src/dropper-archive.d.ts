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
    wikipediaColorArticle: {
        title: string;
        url: string;
    } | null;
    items: ArchiveColorItem[];
    errors: Array<{
        source: string;
        message: string;
    }>;
}
/**
 * Validate an external archive response's Content-Type against an explicit raster image allowlist.
 * Rejects `text/html`, `image/svg+xml`, or unknown types so error pages or active scripts can never be poured onto a canvas.
 */
export declare function safeArchiveRasterMime(rawContentType: string | null | undefined): {
    mime: string;
    ext: string;
} | null;
/**
 * **Search Wikipedia, Wikimedia Commons, and the Art Institute of Chicago for images matching a colour.**
 * Zero API keys and zero LLM spend; works identically from CLI and browser.
 */
export declare function searchColorArchives(hex: string, opts?: {
    source?: ArchiveSource;
    limit?: number;
    fetcher?: typeof fetch;
    signal?: AbortSignal;
}): Promise<ArchiveSearchResult>;
/**
 * **Canonical canvas item properties when pouring an archive image onto the board.**
 * Compatible with `isocan mood keep` (`mood=candidate`) while preserving source attribution.
 */
export declare function archiveItemProperties(item: ArchiveColorItem, queryHex: string): Record<string, string>;
