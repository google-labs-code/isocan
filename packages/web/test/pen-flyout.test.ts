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

// @vitest-environment jsdom

import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasTools } from "../src/components/CanvasTools.tsx";
import { useUiStore } from "../src/stores/uiStore.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actor = { id: "usr_acme", name: "Acme Editor", kind: "human" as const };

describe("CanvasTools pen options flyout (OS1 ADR 0359 D7, f1c20d53)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    useUiStore.getState().setActiveTool("select");
    useUiStore.getState().setInkColor(null);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  });

  it("stays closed when selecting pen programmatically (P shortcut), opens on click/hover, and closes on Escape keeping pen active", async () => {
    await act(async () => {
      root.render(h(MemoryRouter, null, h(CanvasTools, { canvasId: "prj_acme", actor })));
    });

    // Programmatic tool change (e.g. pressing P) never auto-opens the ink well.
    await act(async () => {
      useUiStore.getState().setActiveTool("pen");
    });
    const penBtn = host.querySelector<HTMLButtonElement>('.tool-slot[data-tool="pen"] > .tool-btn')!;
    expect(penBtn.getAttribute("aria-pressed")).toBe("true");
    expect(penBtn.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector(".ink-well")).toBeNull();
    // Tooltip stays available while flyout is closed.
    expect(penBtn.getAttribute("data-tip")).toBeTruthy();

    // Clicking the pen button opens the flyout and hides the competing tooltip.
    await act(async () => {
      penBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    expect(host.querySelector(".ink-well")).not.toBeNull();
    expect(penBtn.getAttribute("aria-expanded")).toBe("true");
    expect(penBtn.getAttribute("data-tip")).toBeNull();

    // Capture-phase Escape dismisses the flyout while keeping activeTool === "pen".
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(host.querySelector(".ink-well")).toBeNull();
    expect(useUiStore.getState().activeTool).toBe("pen");

    // Hover opens after 300ms and closes 180ms after pointerleave.
    const slot = host.querySelector<HTMLDivElement>('.tool-slot[data-tool="pen"]')!;
    await act(async () => {
      slot.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      vi.advanceTimersByTime(300);
    });
    expect(host.querySelector(".ink-well")).not.toBeNull();

    await act(async () => {
      slot.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
      vi.advanceTimersByTime(180);
    });
    expect(host.querySelector(".ink-well")).toBeNull();
  });

  it("does not steal focus back to the pen button on outside pointerdown dismiss (a0970f8d)", async () => {
    const outsideBtn = document.createElement("button");
    outsideBtn.textContent = "Outside";
    document.body.appendChild(outsideBtn);

    try {
      await act(async () => {
        root.render(h(MemoryRouter, null, h(CanvasTools, { canvasId: "prj_acme", actor })));
      });
      const penBtn = host.querySelector<HTMLButtonElement>('.tool-slot[data-tool="pen"] > .tool-btn')!;
      // Open via keyboard click (detail === 0).
      await act(async () => {
        penBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
      });
      expect(host.querySelector(".ink-well")).not.toBeNull();

      await act(async () => {
        outsideBtn.focus();
        outsideBtn.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      });
      expect(host.querySelector(".ink-well")).toBeNull();
      expect(document.activeElement).toBe(outsideBtn);
    } finally {
      outsideBtn.remove();
    }
  });
});
