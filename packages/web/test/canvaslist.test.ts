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

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { loadedWith, rules } from "./cssrules.ts";

/**
 * **The home screen, at ten canvases and at a hundred.**
 *
 * It showed a date and a name — `8/17/2026 · Admiral One` — which says when
 * somebody was here and nothing about what they did. And the date was wrong:
 * `updatedAt` moved only on a RENAME, so a canvas worked on all week reported
 * the day it was last retitled. Sorting by "recent activity" on that field
 * would have ordered the list by something nobody was thinking about, quietly,
 * which is the worst way to be wrong.
 */
const page = readFileSync(
  fileURLToPath(new URL("../src/pages/CanvasListPage.tsx", import.meta.url)),
  "utf8",
);
const bare = page
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
  .replace(/\/\/.*$/gm, "");

describe("what a card says", () => {
  it("names the act, not just the actor", () => {
    expect(bare).toMatch(/opWords\(canvas\.lastOp\)/);
  });

  it("says how long ago, and keeps the exact time within reach", () => {
    /* Relative is what a person reads; the stamp is what they check. Losing
       the second to gain the first would be a trade nobody asked for. */
    expect(bare).toMatch(/ago\(canvas\.updatedAt, nowMs\)/);
    expect(bare).toMatch(/new Date\(canvas\.updatedAt\)\.toLocaleString\(\)/);
  });

  it("keeps the clock running", () => {
    /* "8m ago" is a lie the moment it is painted. A stamp needs no clock,
       which is exactly what this screen used to be. */
    expect(bare).toMatch(/setInterval\(\(\) => setNowMs/);
  });

  it("takes its words from core, not from a list of its own", () => {
    /* The card, a timeline tick and `isocan canvas list` describe one event
       with one set of words, or they drift. */
    expect(bare).not.toMatch(/"added something"|"moved something"/);
  });
});

describe("browsing a hundred", () => {
  it("sorts and filters with the shared functions", () => {
    /* A home screen and `isocan canvas list` disagreeing about which canvas is
       most recent is the drift core exists to prevent. */
    expect(bare).toMatch(/sortCanvases\(/);
    expect(bare).toMatch(/filterCanvases\(/);
  });

  it("filters before it sorts, with the shelf narrowed before either", () => {
    /* Ordering what is about to be discarded is work nobody sees, and at a
       hundred canvases it is real. The archive scope (#194) narrows first for
       the same reason, and because the count on screen must describe the set
       on screen. Asserted as nesting rather than adjacency: `sortCanvases(`
       must OPEN before `filterCanvases(` does, which is what "sorts the
       filtered list" means however many scopes sit between them. */
    const sortAt = bare.indexOf("sortCanvases(");
    const filterAt = bare.indexOf("filterCanvases(");
    const scopeAt = bare.indexOf("inScope(");
    expect(sortAt).toBeGreaterThan(-1);
    expect(sortAt).toBeLessThan(filterAt);
    expect(filterAt).toBeLessThan(scopeAt);
  });

  it("always keeps filter chips, search, and archived reachable regardless of canvas count", () => {
    expect(bare).toContain("HOME_FILTERS.map");
    expect(bare).toContain('className="canvas-filter"');
    expect(bare).toContain("fetchPresenceWhere");
    expect(bare).not.toMatch(/shown\.length > BROWSE_FROM/);
  });

  it("says so when a filter matches nothing", () => {
    expect(bare).toMatch(/Nothing matches/);
  });

  it("remembers the grid/list view mode and survives a browser that refuses storage", () => {
    expect(bare).toMatch(/localStorage\.setItem\(VIEW_MODE_KEY/);
    expect(bare).toMatch(/catch \{/);
  });
});

describe("the shelf's control is never hidden behind a size gate", () => {
  it("always offers Archived in the OS1 quick-filter chip row and never drops card thumbnails into hover-peek", () => {
    expect(bare).toContain('activeChip === "archived" ? "all" : "live"');
    expect(bare).not.toContain("CardPeek");
  });
});

describe("the browse controls' stylesheet", () => {
  const sheet = rules(loadedWith("canvas-list.css")).filter((r) => /\.canvas-(browse|filter|sorts|none)/.test(r.selector));

  it("exists", () => {
    expect(sheet.length).toBeGreaterThan(0);
  });

  it("takes every colour from a token", () => {
    for (const r of sheet) expect(r.body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("lets the filter shrink rather than pushing the row apart", () => {
    const filter = sheet.find((r) => r.selector.includes(".canvas-filter"));
    expect(filter?.body).toMatch(/min-width:\s*0/);
  });

  it("falls back to recentCanvases() when listCanvases() fails offline instead of wiping the list", () => {
    expect(bare).toContain("const fallback = recentCanvases();");
    expect(bare).toContain("setCanvases((prev) => (prev && prev.length > 0 ? prev : fallback));");
    expect(bare).not.toContain("setCanvases([]);");
  });
});

