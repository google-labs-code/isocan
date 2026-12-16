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

import { describe, expect, it } from "vitest";
import type { CanvasContents, Item } from "../src/model.ts";
import {
  COLOR_SWATCHES_PROP,
  DEFAULT_RESONANCE_DELTA_E,
  auditCanvasPalette,
  extractHexSwatchesFromText,
  findResonantItems,
  inspectColor,
  itemColorSwatches,
  matchDesignTokens,
  normalizeHex,
  planSpectrumArrange,
  replaceColorsInText,
  type CanvasPaletteAudit,
  type ColorInspection,
  type ColorReplaceResult,
  type DesignTokenMatch,
  type DesignTokenMatchSummary,
  type ItemSwatchEntry,
  type PaletteHistogramSector,
  type ResonantItemMatch,
  type SpectrumArrangePlan,
  type SwatchSource,
} from "../src/dropper.ts";
import {
  archiveItemProperties,
  safeArchiveRasterMime,
  searchColorArchives,
  type ArchiveColorItem,
  type ArchiveSearchResult,
  type ArchiveSource,
} from "../src/dropper-archive.ts";

function makeItem(id: string, title: string, properties: Record<string, string> = {}, x = 0, y = 0): Item {
  return {
    id,
    title,
    description: "",
    x,
    y,
    width: 320,
    height: 240,
    createdAt: "2026-12-16T00:00:00.000Z",
    createdBy: { id: "act_test", name: "Test" },
    updatedAt: "2026-12-16T00:00:00.000Z",
    updatedBy: { id: "act_test", name: "Test" },
    currentVersionId: "ver_1",
    versions: [
      {
        id: "ver_1",
        filename: `${id}.html`,
        mimeType: "text/html",
        size: 120,
        blobHash: "sha256:test",
        createdAt: "2026-12-16T00:00:00.000Z",
        createdBy: { id: "act_test", name: "Test" },
      },
    ],
    properties,
    reactions: {},
  };
}

function makeCanvas(items: Item[]): CanvasContents {
  return {
    items: Object.fromEntries(items.map((item) => [item.id, item])),
    threads: {},
    trash: [],
  };
}

describe("@isocan/core/dropper (Phases 0, 1 & 3)", () => {
  it("normalizes short, full, and bare hex strings", () => {
    expect(normalizeHex("#3A7")).toBe("#33aa77");
    expect(normalizeHex("2A7B74")).toBe("#2a7b74");
    expect(normalizeHex(" #ff00aa ")).toBe("#ff00aa");
    expect(normalizeHex("not-a-color")).toBeNull();
  });

  it("extracts dominant swatches from HTML/CSS text and merges near-duplicates", () => {
    const css = `
      :root { --primary: #2a7b74; --hover: #2b7d76; --surface: #f4efe6; }
      .hero { background: #2a7b74; color: rgb(244, 239, 230); border-color: #d93829; }
      .badge { background: #2a7b74; }
    `;
    const swatches = extractHexSwatchesFromText(css);
    expect(swatches.length).toBe(3);
    expect(swatches[0]!.hex).toBe("#2a7b74");
    expect(swatches[0]!.share).toBeGreaterThan(swatches[1]!.share);
  });

  it("resolves canonical swatches from stored properties and intrinsic canvas properties", () => {
    const moodTile = makeItem("itm_mood", "Acme Mood Tile", {
      moodSwatches: JSON.stringify([{ hex: "#1d7a5f", share: 0.7 }]),
    });
    const sticky = makeItem("itm_sticky", "Acme Sticky", {
      paper: "yellow",
      textColor: "blue",
    });
    const drawing = makeItem("itm_ink", "Acme Sketch", { ink: "red" });

    const moodSwatches: ItemSwatchEntry[] = itemColorSwatches(moodTile);
    const moodSource: SwatchSource = moodSwatches[0]!.source;
    expect(moodSource).toBe("moodSwatches");
    expect(moodSwatches[0]!.hex).toBe("#1d7a5f");

    const stickySwatches = itemColorSwatches(sticky);
    expect(stickySwatches.map((s) => s.source)).toEqual(["paper", "textColor"]);

    const inkSwatches = itemColorSwatches(drawing);
    expect(inkSwatches[0]!.source).toBe("ink");
  });

  it("finds chromatically resonant items sorted by chord coverage and CIE L*a*b* ΔE", () => {
    const dual = makeItem("itm_dual", "Acme Dual Card", {
      [COLOR_SWATCHES_PROP]: JSON.stringify([
        { hex: "#2a7b74", share: 0.5 },
        { hex: "#f4efe6", share: 0.5 },
      ]),
    });
    const single = makeItem("itm_single", "Acme Single Card", {
      [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#2a7b74", share: 0.9 }]),
    });
    const far = makeItem("itm_far", "Acme Vermilion Banner", {
      [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#d93829", share: 0.9 }]),
    });

    const matches: ResonantItemMatch[] = findResonantItems(
      makeCanvas([far, single, dual]),
      ["#2a7b74", "#f4efe6"],
      { maxDeltaE: DEFAULT_RESONANCE_DELTA_E },
    );
    expect(matches.map((m) => m.itemId)).toEqual(["itm_dual", "itm_single"]);
    expect(matches[0]!.matchedStops).toBe(2);
    expect(matches[1]!.matchedStops).toBe(1);
  });

  it("classifies governing DESIGN.md token match vs drift", () => {
    const tokens = {
      colors: {
        primary: "#2a7b74",
        accent: "#d93829",
        surface: "#f7f5ee",
      },
    };
    const exact: DesignTokenMatchSummary = matchDesignTokens("#2b7d75", tokens);
    const nearestExact: DesignTokenMatch | null = exact.nearest;
    expect(exact.status).toBe("exact");
    expect(nearestExact?.name).toBe("primary");

    const off = matchDesignTokens("#66144c", tokens);
    expect(off.status).toBe("off-system");

    const empty = matchDesignTokens("#2a7b74", null);
    expect(empty.status).toBe("no-system");
  });

  it("reverse-engineers a hex colour into OKLCH ramp, WCAG, pigments, brands, lighting, and CVD", () => {
    const report: ColorInspection | null = inspectColor("#1db954", {
      colors: { brand: "#1eb854" },
    });
    expect(report).not.toBeNull();
    expect(report!.spoken).toBe("green");
    expect(report!.ramp).toHaveLength(11);
    expect(report!.contrast.onDarkGround).toBeGreaterThan(4.5);
    expect(report!.designSystem.status).toBe("exact");
    expect(report!.brands[0]!.name).toBe("Spotify Green");
    expect(report!.brands[0]!.collision).toBe(true);
    expect(report!.pigments.length).toBe(3);
    expect(report!.cvd.protanopia).toMatch(/^#[0-9a-f]{6}$/);
    expect(report!.harmonies.complementary).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("plans spectrum and magnet arrangements in clean grid coordinates (Phase 1)", () => {
    const red = makeItem("itm_r", "Acme Red", { [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#d93829", share: 1 }]) }, 400, 100);
    const blue = makeItem("itm_b", "Acme Blue", { [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#1b3f8b", share: 1 }]) }, 100, 200);
    const grey = makeItem("itm_g", "Acme Grey", { [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#767980", share: 1 }]) }, 200, 300);

    const spectrum: SpectrumArrangePlan = planSpectrumArrange([grey, blue, red], { mode: "spectrum", columns: 3, gap: 20 });
    expect(spectrum.order.map((o) => o.itemId)).toEqual(["itm_r", "itm_b", "itm_g"]);
    expect(spectrum.moves[0]).toEqual({ itemId: "itm_r", x: 100, y: 100 });
    expect(spectrum.moves[1]).toEqual({ itemId: "itm_b", x: 440, y: 100 });

    const magnet = planSpectrumArrange([grey, red, blue], { mode: "magnet", anchorHex: "#1b3f8b", columns: 3 });
    expect(magnet.order[0]!.itemId).toBe("itm_b");
    expect(magnet.order[0]!.deltaE).toBe(0);
  });

  it("replaces colours within ΔE across HTML/CSS/RGB text while preserving format (Phase 3)", () => {
    const css = ".card { background: #2a7b74; border: 1px solid #2b7d75; color: rgb(42, 123, 116); accent-color: #d93829; }";
    const res: ColorReplaceResult = replaceColorsInText(css, "#2a7b74", "#1f3fd0", { maxDeltaE: 8 });
    expect(res.changed).toBe(true);
    expect(res.count).toBe(3);
    expect(res.text).toContain("background: #1f3fd0");
    expect(res.text).toContain("border: 1px solid #1f3fd0");
    expect(res.text).toContain("color: rgb(31, 63, 208)");
    expect(res.text).toContain("accent-color: #d93829");
  });

  it("audits whole-canvas Palette DNA, drift outliers, and counterpoint seeds (Phase 3)", () => {
    const teal = makeItem("itm_t", "Acme Teal", { [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#2a7b74", share: 0.9 }]) });
    const off = makeItem("itm_o", "Acme Rogue Purple", { [COLOR_SWATCHES_PROP]: JSON.stringify([{ hex: "#66144c", share: 0.9 }]) });
    const audit: CanvasPaletteAudit = auditCanvasPalette(makeCanvas([teal, off]), {
      colors: { primary: "#2a7b74" },
    });
    const sectors: PaletteHistogramSector[] = audit.hueHistogram;
    expect(sectors).toHaveLength(12);
    expect(audit.indexedItems).toBe(2);
    expect(audit.designDrift.status).toBe("drifted");
    expect(audit.designDrift.exactCount).toBe(1);
    expect(audit.designDrift.offSystemCount).toBe(1);
    expect(audit.designDrift.outliers[0]!.itemId).toBe("itm_o");
    expect(audit.counterpointSeeds.length).toBeGreaterThanOrEqual(2);
    expect(audit.missingHues.length).toBeGreaterThan(0);
  });
});

describe("@isocan/core/dropper-archive (Phase 2)", () => {
  it("searches Art Institute of Chicago and Wikimedia Commons with zero API keys and stamps provenance", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith("https://api.artic.edu/")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 101,
                title: "Acme Harbor Study",
                artist_display: "Test Painter\n1890",
                date_display: "1890",
                medium_display: "Oil on canvas",
                image_id: "img_abc",
                color: { h: 175, s: 49, l: 32 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("https://en.wikipedia.org/")) {
        return new Response(
          JSON.stringify(["Verdigris", ["Verdigris"], ["Blue-green pigment"], ["https://en.wikipedia.org/wiki/Verdigris"]]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "42": {
                pageid: 42,
                title: "File:Acme_Copper_Patina.jpg",
                imageinfo: [
                  {
                    url: "https://upload.wikimedia.org/acme-patina.jpg",
                    thumburl: "https://upload.wikimedia.org/thumb/acme-patina.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Acme_Copper_Patina.jpg",
                    mime: "image/jpeg",
                    extmetadata: {
                      Artist: { value: "<a href=\"#\">Test Photographer</a>" },
                      LicenseShortName: { value: "CC BY-SA 4.0" },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const source: ArchiveSource = "all";
    const result: ArchiveSearchResult = await searchColorArchives("#2a7b74", {
      source,
      limit: 6,
      fetcher: mockFetch,
    });
    expect(result.errors).toEqual([]);
    expect(result.wikipediaColorArticle?.title).toBe("Verdigris");
    expect(result.items).toHaveLength(2);

    const aicItem: ArchiveColorItem = result.items.find((i) => i.source === "aic")!;
    const wmItem: ArchiveColorItem = result.items.find((i) => i.source === "wikimedia")!;
    expect(aicItem.credit).toBe("Test Painter");
    expect(aicItem.deltaE).toBeLessThan(5);
    expect(wmItem.credit).toBe("Test Photographer");
    expect(wmItem.title).toBe("Acme_Copper_Patina");

    const props = archiveItemProperties(aicItem, "#2a7b74");
    expect(props.mood).toBe("candidate");
    expect(props.colorSource).toBe("aic");
    expect(props.sourceUrl).toBe("https://www.artic.edu/artworks/101");
    expect(props[COLOR_SWATCHES_PROP]).toContain("#");
  });

  it("enforces safe raster MIME allowlist and https-only archive URLs, and guards non-finite arrange options", async () => {
    expect(safeArchiveRasterMime("image/jpeg; charset=binary")).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(safeArchiveRasterMime("image/png")).toEqual({ mime: "image/png", ext: "png" });
    expect(safeArchiveRasterMime("text/html; charset=utf-8")).toBeNull();
    expect(safeArchiveRasterMime("image/svg+xml")).toBeNull();

    const unsafeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith("https://api.artic.edu/")) {
        return new Response(JSON.stringify({ data: [{ id: 1, title: "Bad", image_id: "../../evil" }] }), { status: 200 });
      }
      if (url.startsWith("https://en.wikipedia.org/")) {
        return new Response(JSON.stringify(["X", ["X"], [""], ["javascript:alert(1)"]]), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "1": {
                pageid: 1,
                title: "File:Bad.svg",
                imageinfo: [{ url: "http://insecure.example/a.jpg", thumburl: "javascript:alert(1)", mime: "image/svg+xml" }],
              },
            },
          },
        }),
        { status: 200 },
      );
    };
    const filtered = await searchColorArchives("#2a7b74", { fetcher: unsafeFetch });
    expect(filtered.wikipediaColorArticle).toBeNull();
    expect(filtered.items).toEqual([]);

    const one = makeItem("itm_1", "Acme One", {}, 10, 20);
    const plan = planSpectrumArrange([one], { columns: Number.NaN, gap: Number.NaN });
    expect(plan.moves).toEqual([{ itemId: "itm_1", x: 10, y: 20 }]);
  });
});
