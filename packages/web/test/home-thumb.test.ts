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

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const getCanvasThumb = vi.hoisted(() => vi.fn());
const getSnapshot = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/api.ts")>()),
  getCanvasThumb: (...args: unknown[]) => getCanvasThumb(...args),
  getSnapshot: (...args: unknown[]) => getSnapshot(...args),
}));

const { HomeCanvasThumb } = await import("../src/components/HomeCanvasThumb.tsx");

let host: HTMLDivElement;
let root: Root;
const origIO = globalThis.IntersectionObserver;

beforeEach(() => {
  localStorage.clear();
  getCanvasThumb.mockReset().mockResolvedValue({
    lastSeq: 3,
    blocks: [
      { id: "itm_1", kind: "document", leftPct: 10, topPct: 12, widthPct: 30, heightPct: 24, title: "Hero", blobHash: null },
      { id: "itm_2", kind: "image", leftPct: 50, topPct: 12, widthPct: 25, heightPct: 24, title: "Shot", blobHash: "hash_shot" },
    ],
  });
  getSnapshot.mockReset();
  globalThis.IntersectionObserver = class {
    private cb: IntersectionObserverCallback;
    constructor(cb: IntersectionObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      this.cb([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect() {}
    unobserve() {}
    takeRecords() { return []; }
    root = null;
    rootMargin = "";
    thresholds = [];
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  globalThis.IntersectionObserver = origIO;
});

describe("HomeCanvasThumb", () => {
  it("fetches GET /api/projects/:id/thumb and never requests full snapshots", async () => {
    await act(async () => {
      root.render(
        h(HomeCanvasThumb, {
          canvasId: "prj_acme_thumb",
          title: "Acme",
          updatedAt: "2026-12-08T00:00:00.000Z",
        }),
      );
    });
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(getCanvasThumb).toHaveBeenCalledTimes(1);
    expect(getCanvasThumb).toHaveBeenCalledWith("prj_acme_thumb", expect.any(AbortSignal));
    expect(getSnapshot).not.toHaveBeenCalled();
    expect(host.querySelectorAll(".home-thumb-block")).toHaveLength(2);
    expect(host.querySelector(".home-thumb-block img")?.getAttribute("src")).toContain("hash_shot");
  });
});
