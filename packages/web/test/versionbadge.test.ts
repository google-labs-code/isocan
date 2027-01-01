// @vitest-environment jsdom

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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { CanvasContents, Item } from "@isocan/core";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";
import { useSettledScaleStore } from "../src/stores/viewportStore.ts";
import { ItemView } from "../src/components/ItemView.tsx";
import { CHROME_LEFT_ROOM_CSS, nameRoomCss, titleRow } from "../src/lib/chrome.ts";

/**
 * **The version count lives beside the name in `.item-titlebar > .chrome-left`**
 * (ui-refresh phase 5).
 *
 * Rendered through the real `ItemView` under jsdom so DOM placement, the four
 * zoom rungs of `titleRow`, and click-to-fan-out (without dragging or starting
 * an inline rename) are all exercised on the real component rather than read
 * only from source text.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actor = { id: "usr_acme", name: "Acme" };
const stamp = {
  createdAt: "2026-12-20T00:00:00.000Z",
  createdBy: actor,
  updatedAt: "2026-12-20T00:00:00.000Z",
  updatedBy: actor,
};

function makeItem(id: string, versionCount: number, extra: Partial<Item> = {}): Item {
  const versions = Array.from({ length: versionCount }, (_, i) => ({
    id: `ver_${id}_${i + 1}`,
    blobHash: `${i + 1}`.repeat(64).slice(0, 64),
    mimeType: "image/png",
    filename: `${id}-v${i + 1}.png`,
    size: 12,
    ...stamp,
  }));
  return {
    id,
    title: `Acme ${id}`,
    description: "",
    x: 80,
    y: 120,
    width: 480,
    height: 320,
    properties: {},
    currentVersionId: versions[versions.length - 1]!.id,
    versions,
    ...stamp,
    ...extra,
  } as Item;
}

const canvasOf = (items: Item[]): CanvasContents =>
  ({
    items: Object.fromEntries(items.map((one) => [one.id, one])),
    threads: {},
    trash: [],
  }) as unknown as CanvasContents;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  useSettledScaleStore.setState({ scale: 1 });
  useUiStore.setState({
    selectedItemIds: [],
    fannedItemId: null,
    renamingItemId: null,
    hoveredItemId: null,
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useCanvasStore.setState({ canvas: null, past: null });
  useSettledScaleStore.setState({ scale: 1 });
  useUiStore.setState({
    selectedItemIds: [],
    fannedItemId: null,
    renamingItemId: null,
    hoveredItemId: null,
  });
});

function draw(...items: Item[]) {
  useCanvasStore.setState({ canvas: canvasOf(items), past: null });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    act(() =>
      root.render(
        h(
          MemoryRouter,
          null,
          ...items.map((item) => h(ItemView, { key: item.id, item, canvasId: "prj_acme", actor })),
        ),
      ),
    );
  } finally {
    errors.mockRestore();
  }
}

describe("version count beside the name in ItemView", () => {
  it("renders ×N inside .item-titlebar > .chrome-left right after .name, and omits it on single-version items", () => {
    const stacked = makeItem("itm_stacked", 3);
    const single = makeItem("itm_single", 1, { x: 640 });
    draw(stacked, single);

    const stackedEl = host.querySelector<HTMLElement>('[data-item-id="itm_stacked"]')!;
    const left = stackedEl.querySelector<HTMLElement>(".item-titlebar > .chrome-left")!;
    const name = left.querySelector<HTMLElement>(".name")!;
    const badge = left.querySelector<HTMLButtonElement>(".version-badge")!;

    expect(badge).not.toBeNull();
    expect(badge.textContent).toBe("×3");
    expect(stackedEl.querySelectorAll(".version-badge")).toHaveLength(1);
    expect(badge.classList.contains("version-badge-ne")).toBe(false);
    expect(name.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const singleEl = host.querySelector<HTMLElement>('[data-item-id="itm_single"]')!;
    expect(singleEl.querySelector(".version-badge")).toBeNull();
  });

  it("toggles version fan-out on click without starting inline rename", () => {
    const stacked = makeItem("itm_fan", 4);
    draw(stacked);

    const badge = host.querySelector<HTMLButtonElement>('[data-item-id="itm_fan"] .version-badge')!;
    act(() => {
      badge.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      badge.click();
    });
    expect(useUiStore.getState().selectedItemIds).toEqual(["itm_fan"]);
    expect(useUiStore.getState().fannedItemId).toBe("itm_fan");
    expect(useUiStore.getState().renamingItemId).toBeNull();

    // A second quick click toggles fan-out shut and still never triggers rename.
    act(() => {
      badge.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      badge.click();
    });
    expect(useUiStore.getState().fannedItemId).toBeNull();
    expect(useUiStore.getState().renamingItemId).toBeNull();
  });

  it.each(["spread", "stack"] as const)("keeps a group's version control in its visible %s header", async (display) => {
    const group = makeItem("itm_group", 3, {
      properties: { kind: "group" },
      groupLayout: { display },
    });
    const single = makeItem("itm_single_group", 1, {
      properties: { kind: "group" },
      groupLayout: { display },
      x: 640,
    });
    // Resolve the real lazy group header components before inspecting the DOM.
    await act(async () => {
      draw(group, single);
      await import("../src/components/GroupBand.tsx");
      await import("../src/components/GroupStack.tsx");
    });
    const groupEl = host.querySelector<HTMLElement>('[data-item-id="itm_group"]')!;
    const header = display === "stack" ? ".stack-band" : ".area-title";
    const inspect = () => {
      const badge = groupEl.querySelector<HTMLButtonElement>(`${header} > .version-badge`)!;
      expect(badge).not.toBeNull();
      expect(badge.textContent).toBe("×3");
      expect(groupEl.querySelectorAll(".version-badge")).toHaveLength(1);
      expect(groupEl.querySelector(".item-titlebar .version-badge")).toBeNull();
      expect(host.querySelector('[data-item-id="itm_single_group"] .version-badge')).toBeNull();
      return badge;
    };
    inspect();
    act(() => useUiStore.setState({ hoveredItemId: group.id }));
    inspect();
    act(() => useUiStore.setState({ selectedItemIds: [group.id] }));
    inspect();
    // Renaming reveals the ordinary titlebar, but must not duplicate the badge.
    act(() => useUiStore.setState({ renamingItemId: group.id }));
    inspect();
    act(() => useUiStore.setState({ renamingItemId: null, selectedItemIds: [] }));
    for (const expected of [group.id, null]) {
      const badge = inspect();
      act(() => {
        badge.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
        badge.click();
      });
      expect(useUiStore.getState().selectedItemIds).toEqual([group.id]);
      expect(useUiStore.getState().fannedItemId).toBe(expected);
      expect(useUiStore.getState().renamingItemId).toBeNull();
    }
  });

  it("walks all four yield-ladder rungs as zoom shrinks, never dropping the name before the version count", () => {
    const stacked = makeItem("itm_zoom", 3, { width: 480, height: 320 });
    draw(stacked);

    const inspect = () => {
      const left = host.querySelector<HTMLElement>('[data-item-id="itm_zoom"] .item-titlebar > .chrome-left')!;
      return {
        icon: !!left.querySelector(".kind-icon"),
        name: !!left.querySelector(".name"),
        version: !!left.querySelector(".version-badge"),
      };
    };

    // Rung 4: 480 × 1.00 = 480px -> icon + name + version
    expect(inspect()).toEqual({ icon: true, name: true, version: true });

    // Rung 3: 480 × 0.25 = 120px (available = 94 >= 48 + 40, < 48 + 40 + 19) -> icon yields, name + version stay
    act(() => useSettledScaleStore.setState({ scale: 0.25 }));
    expect(inspect()).toEqual({ icon: false, name: true, version: true });

    // Rung 2: 480 × 0.18 = 86.4px (available = 60.4 >= 48, < 48 + 40) -> version yields, name stays
    act(() => useSettledScaleStore.setState({ scale: 0.18 }));
    expect(inspect()).toEqual({ icon: false, name: true, version: false });

    // Rung 1: 480 × 0.13 = 62.4px (available = 36.4 < 48, >= 19) -> name yields, icon returns
    act(() => useSettledScaleStore.setState({ scale: 0.13 }));
    expect(inspect()).toEqual({ icon: true, name: false, version: false });
  });

  it("budgets .chrome-left and .name separately when not reaching (multi-selected)", () => {
    const first = makeItem("itm_a", 3, { width: 480, height: 320 });
    const second = makeItem("itm_b", 2, { x: 640, width: 480, height: 320 });
    useUiStore.setState({ selectedItemIds: ["itm_a", "itm_b"] });
    draw(first, second);

    const left = host.querySelector<HTMLElement>('[data-item-id="itm_a"] .item-titlebar > .chrome-left')!;
    const name = left.querySelector<HTMLElement>(".name")!;
    expect(left.style.maxWidth).toBe(CHROME_LEFT_ROOM_CSS);
    expect(name.style.maxWidth).toBe(nameRoomCss(titleRow(480, 1, true)));
  });
});
