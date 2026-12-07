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
 * Guards inline TopNav canvas tab sizing against artificial fixed ceilings so
 * long canvas titles spell out when the toolbar has horizontal room, shrink
 * gracefully (with active-tab priority and shrink sum >= 1) when crowded, and
 * never squish the right-hand Share/presence pill.
 */
describe("TopNav inline tab sizing", () => {
  it("uses available toolbar width without fixed pixel caps or squishing Share", () => {
    const topNavCss = readFileSync(
      fileURLToPath(new URL("../src/components/shell/TopNav.css", import.meta.url)),
      "utf8",
    );
    const bySelector = (sheet: ReturnType<typeof rules>, selector: string) =>
      sheet.find((r) => r.selector === selector && r.at.length === 0)?.body ?? "";

    const navRules = rules(topNavCss);
    const activeIdx = navRules.findIndex((r) => r.selector === ".shell-tab.active" && r.at.length === 0);
    const renameTabIdx = navRules.findIndex(
      (r) => r.selector === ".shell-tab:has(> .shell-tab-rename)" && r.at.length === 0,
    );
    expect(bySelector(navRules, ".shell-topnav-inline")).toMatch(/max-width:\s*100%/);
    expect(bySelector(navRules, ".shell-tab")).toMatch(/max-width:\s*100%/);
    expect(bySelector(navRules, ".shell-tab")).toMatch(/flex:\s*0\s+2\s+auto/);
    // Keep min-width unit-only (no `%`), so Blink resolves it during inline-flex max-content sizing.
    expect(bySelector(navRules, ".shell-tab")).toMatch(/min-width:\s*96px\b/);
    expect(bySelector(navRules, ".shell-tab.active")).toMatch(/flex-shrink:\s*1\b/);
    // Keep `:has(> .shell-tab-rename)` after `.shell-tab.active` to win the (0,2,0) tie.
    expect(renameTabIdx).toBeGreaterThan(activeIdx);
    expect(bySelector(navRules, ".shell-tab:has(> .shell-tab-rename)")).toMatch(/flex-shrink:\s*0\b/);
    expect(bySelector(navRules, ".shell-tab-rename")).toMatch(/flex:\s*1\s+1\s+112px/);
    expect(bySelector(navRules, ".shell-tab-rename")).toMatch(/min-width:\s*0\b/);
    expect(bySelector(navRules, ".shell-topnav-btn")).toMatch(/flex:\s*none\b/);
    expect(bySelector(navRules, ".shell-tab-close")).toMatch(/flex:\s*none\b/);
    expect(bySelector(navRules, ".shell-topnav-right")).toMatch(/flex:\s*none\b/);

    expect(bySelector(rules(), ".presence-cluster")).toMatch(/flex-shrink:\s*0\b/);

    const touchCss = readFileSync(
      fileURLToPath(new URL("../src/components/touch-controls.css", import.meta.url)),
      "utf8",
    );
    const touchRules = rules(touchCss);
    const coarseTab = touchRules.find(
      (r) =>
        r.selector === ".toolbar .shell-tab" &&
        r.at.some((a) => a.includes("pointer: coarse") && a.includes("max-width: 639px")),
    );
    expect(coarseTab?.body ?? "").toMatch(/min-width:\s*124px\b/);

    const narrowSticky = touchRules.find(
      (r) =>
        r.selector === '.toolbar[data-sticky="true"]' &&
        r.at.some((a) => a.includes("max-width: 639px")),
    );
    expect(narrowSticky?.body ?? "").toMatch(/height:\s*auto\b/);
    expect(narrowSticky?.body ?? "").toMatch(/min-height:\s*44px\b/);

    const canvasListCss = readFileSync(
      fileURLToPath(new URL("../src/components/canvas-list.css", import.meta.url)),
      "utf8",
    );
    expect(
      rules(canvasListCss).some((r) => r.selector === ".canvases-head-nav .shell-topnav-inline"),
    ).toBe(false);
  });
});
