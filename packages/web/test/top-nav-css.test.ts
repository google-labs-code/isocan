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
import { rules } from "./cssrules.ts";

/**
 * Guards OS1 inline TopNav switcher layout: no legacy horizontal `.shell-tab`
 * strip, bounded switcher trigger that shrinks cleanly without squishing the
 * right-hand Share/presence pill, and narrow sticky toolbar height expansion.
 */
describe("TopNav OS1 switcher layout", () => {
  it("replaces legacy tab strip with a bounded switcher pill without squishing Share", () => {
    const topNavCss = readFileSync(
      fileURLToPath(new URL("../src/components/shell/TopNav.css", import.meta.url)),
      "utf8",
    );
    const bySelector = (sheet: ReturnType<typeof rules>, selector: string) =>
      sheet.find((r) => r.selector === selector && r.at.length === 0)?.body ?? "";

    const navRules = rules(topNavCss);
    expect(bySelector(navRules, ".shell-topnav-inline")).toMatch(/max-width:\s*100%/);
    expect(bySelector(navRules, ".shell-switcher-trigger")).toMatch(/min-width:\s*0\b/);
    expect(bySelector(navRules, ".shell-switcher-trigger")).toMatch(/max-width:\s*100%/);
    expect(bySelector(navRules, ".shell-switcher-space")).toMatch(/flex:\s*0 0 auto\b/);
    expect(bySelector(navRules, ".shell-switcher-menu")).toMatch(/position:\s*absolute\b/);
    expect(bySelector(navRules, ".shell-topnav-btn")).toMatch(/flex:\s*none\b/);
    expect(bySelector(navRules, ".shell-topnav-right")).toMatch(/flex:\s*none\b/);
    expect(navRules.some((r) => r.selector === ".shell-tab")).toBe(false);

    const baseRules = rules();
    expect(bySelector(baseRules, ".presence-cluster")).toMatch(/flex-shrink:\s*0\b/);
    expect(bySelector(baseRules, ".canvases-head")).toMatch(/position:\s*relative\b/);
    expect(bySelector(baseRules, ".canvases-head")).toMatch(/z-index:\s*var\(--z-bar\)/);
    expect(bySelector(baseRules, ".btn.share-pill")).toMatch(/background:\s*var\(--accent-wash\)/);
    expect(bySelector(baseRules, ".btn.share-pill")).toMatch(/color:\s*var\(--accent-text\)/);

    const touchCss = readFileSync(
      fileURLToPath(new URL("../src/components/touch-controls.css", import.meta.url)),
      "utf8",
    );
    const touchRules = rules(touchCss);
    const narrowSticky = touchRules.find(
      (r) =>
        r.selector === '.toolbar[data-sticky="true"]' &&
        r.at.some((a) => a.includes("max-width: 639px")),
    );
    expect(narrowSticky?.body ?? "").toMatch(/height:\s*auto\b/);
    expect(narrowSticky?.body ?? "").toMatch(/min-height:\s*44px\b/);

    // DoodleBox-scale 40px chrome pills + overflow containment guards.
    const rootCss = readFileSync(
      fileURLToPath(new URL("../src/styles.css", import.meta.url)),
      "utf8",
    );
    expect(rootCss).toMatch(/--pill-h:\s*40px;/);
    expect(rootCss).toMatch(/--topbar:\s*60px;/);
    expect(rootCss).toMatch(/--r-float:\s*20px;/);
    expect(bySelector(baseRules, ".bar-cluster")).toMatch(/max-width:\s*100%/);
    expect(bySelector(baseRules, ".bar-cluster")).toMatch(/min-width:\s*0\b/);
    expect(bySelector(baseRules, ".canvases-page")).toMatch(/max-width:\s*1280px\b/);
    expect(bySelector(baseRules, ".canvases-page")).toMatch(/box-sizing:\s*border-box\b/);
    expect(bySelector(navRules, ".shell-switcher-menu")).toMatch(/max-width:\s*calc\(100vw - var\(--edge\) \* 2\)/);
    const narrowSwitcher = navRules.find(
      (r) =>
        r.selector === ".shell-switcher" &&
        r.at.some((a) => a.includes("max-width: 639px")),
    );
    expect(narrowSwitcher?.body ?? "").toMatch(/position:\s*static\b/);
    const coarseCluster = touchRules.find(
      (r) =>
        r.selector === ".bar-cluster" &&
        r.at.some((a) => a.includes("pointer: coarse")),
    );
    expect(coarseCluster?.body ?? "").toMatch(/height:\s*auto\b/);

    const listCss = readFileSync(
      fileURLToPath(new URL("../src/components/canvas-list.css", import.meta.url)),
      "utf8",
    );
    const listRules = rules(listCss);
    expect(bySelector(listRules, ".canvas-grid")).toMatch(/minmax\(min\(280px,\s*100%\),\s*1fr\)/);
    expect(bySelector(listRules, ".home-search")).toMatch(/max-width:\s*100%/);
    expect(bySelector(listRules, ".home-search")).toMatch(/min-width:\s*0\b/);
    expect(bySelector(listRules, ".home-toolbar-right")).toMatch(/flex-wrap:\s*wrap\b/);
    expect(bySelector(listRules, ".home-space-badge")).toMatch(/text-overflow:\s*ellipsis\b/);
  });
});

describe("PromptPill OS1 smooth fold/unfold", () => {
  it("keeps a constant corner radius and allows the row to grow for voice states", () => {
    const promptCss = readFileSync(
      fileURLToPath(new URL("../src/components/shell/PromptPill.css", import.meta.url)),
      "utf8",
    );
    const bySelector = (sheet: ReturnType<typeof rules>, selector: string) =>
      sheet.find((r) => r.selector === selector && r.at.length === 0)?.body ?? "";
    const promptRules = rules(promptCss);
    const promptBase = bySelector(promptRules, ".shell-prompt-pill");
    const promptFolded = bySelector(promptRules, '.shell-prompt-pill[data-folded="true"]');
    const promptRow = bySelector(promptRules, ".shell-prompt-row");
    expect(promptBase).toMatch(/border-radius:\s*var\(--r-float\)/);
    expect(promptBase).not.toMatch(/transition:[^;]*border-radius/);
    expect(promptFolded).toMatch(/min-height:\s*var\(--pill-h\)/);
    expect(promptFolded).not.toMatch(/(?:^|[;\s])height:\s*var\(--pill-h\)/);
    expect(promptFolded).not.toMatch(/border-radius:\s*999px/);
    expect(promptFolded).not.toMatch(/min-width:\s*302px/);
    expect(promptRow).toMatch(/min-height:\s*calc\(var\(--pill-h\)/);
    expect(promptRow).not.toMatch(/(?:^|[;\s])height:\s*calc\(var\(--pill-h\)/);
  });
});
