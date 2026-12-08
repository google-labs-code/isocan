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

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasContents, Item } from "@isocan/core";

const mocks = vi.hoisted(() => ({
  getSnapshot: vi.fn(),
  peekCanvasPreview: vi.fn(),
  readCanvasPreview: vi.fn(),
}));

vi.mock("../src/lib/api.ts", () => ({
  blobUrl: (canvasId: string, hash: string) => `/api/canvases/${canvasId}/blobs/${hash}`,
  getSnapshot: (...args: unknown[]) => mocks.getSnapshot(...args),
}));

vi.mock("../src/lib/homepreview.ts", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/homepreview.ts")>(
    "../src/lib/homepreview.ts",
  );
  return {
    ...actual,
    peekCanvasPreview: (...args: Parameters<typeof actual.peekCanvasPreview>) =>
      mocks.peekCanvasPreview(...args),
    readCanvasPreview: (...args: Parameters<typeof actual.readCanvasPreview>) =>
      mocks.readCanvasPreview(...args),
  };
});

import { HomeCanvasThumb } from "../src/components/HomeCanvasThumb.tsx";
import {
  captureCanvasPreview,
  itemPaperTint,
  normalizePaperTint,
  orderPreviewItems,
} from "../src/lib/homepreview.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeItem(overrides: Partial<Item> & { mimeType?: string } = {}): Item {
  const { mimeType = "text/html", ...rest } = overrides;
  return {
    id: "it-1",
    title: "Acme Screen",
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    currentVersionId: "v-1",
    versions: [
      {
        id: "v-1",
        blobHash: "hash-1",
        mimeType,
        createdAt: "2026-12-08T00:00:00Z",
        createdBy: "u-1",
      },
    ],
    properties: {},
    ...rest,
  } as unknown as Item;
}

function makeCanvas(items: Item[]): CanvasContents {
  return {
    items: Object.fromEntries(items.map((item) => [item.id, item])),
    edges: {},
    comments: {},
  } as unknown as CanvasContents;
}

class ImmediateObserver {
  private readonly cb: IntersectionObserverCallback;
  constructor(cb: IntersectionObserverCallback) {
    this.cb = cb;
  }
  observe(target: Element): void {
    this.cb([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  disconnect(): void {}
  unobserve(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

describe("homepreview & HomeCanvasThumb", () => {
  let host: HTMLDivElement;
  let root: Root;
  const origIO = globalThis.IntersectionObserver;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.dataset.theme = "light";
    mocks.getSnapshot.mockReset();
    mocks.peekCanvasPreview.mockReset().mockReturnValue(null);
    mocks.readCanvasPreview.mockReset().mockResolvedValue(null);
    globalThis.IntersectionObserver = ImmediateObserver as unknown as typeof IntersectionObserver;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    globalThis.IntersectionObserver = origIO;
    vi.restoreAllMocks();
  });

  it("normalizes paper tints and tolerates missing properties", () => {
    expect(normalizePaperTint("yellow")).toBe("yellow");
    expect(normalizePaperTint("grey")).toBe("grey");
    expect(normalizePaperTint("magenta")).toBeNull();
    expect(normalizePaperTint(42)).toBeNull();
    expect(itemPaperTint(makeItem({ properties: { paper: "pink" } }))).toBe("pink");
    expect(itemPaperTint({ ...makeItem(), properties: undefined } as unknown as Item)).toBeNull();
  });

  it("orders containers before regular items in miniature previews", () => {
    const screen = makeItem({ id: "it-screen" });
    const area = makeItem({
      id: "it-area",
      mimeType: "application/x-isocan-area",
      properties: { kind: "area" },
    });
    const canvas = makeCanvas([screen, area]);
    const ordered = orderPreviewItems(canvas, [screen, area]);
    expect(ordered[0]?.id).toBe("it-area");
    expect(ordered[1]?.id).toBe("it-screen");
  });

  it("renders a visited-canvas raster preview and skips getSnapshot on exact match", async () => {
    mocks.peekCanvasPreview.mockReturnValue("blob:https://test.invalid/preview-1");
    await act(async () => {
      root.render(
        createElement(HomeCanvasThumb, {
          canvasId: "cv-visited",
          title: "Acme Board",
          updatedAt: "2026-12-08T10:00:00Z",
        }),
      );
    });
    const img = host.querySelector<HTMLImageElement>("img.home-thumb-preview");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("blob:https://test.invalid/preview-1");
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
  });

  it("falls back to wireframe blocks with screen and paper classes when unvisited", async () => {
    const screen = makeItem({ id: "it-screen", title: "Acme App", mimeType: "text/html" });
    const note = makeItem({
      id: "it-note",
      title: "Acme Note",
      mimeType: "text/markdown",
      x: 460,
      properties: { paper: "yellow" },
    });
    mocks.getSnapshot.mockResolvedValue({ canvas: makeCanvas([screen, note]) });

    await act(async () => {
      root.render(
        createElement(HomeCanvasThumb, {
          canvasId: "cv-unvisited",
          title: "Acme Board",
          updatedAt: "2026-12-08T10:00:00Z",
        }),
      );
    });

    expect(mocks.getSnapshot).toHaveBeenCalledTimes(1);
    expect(host.querySelector("img.home-thumb-preview")).toBeNull();
    expect(host.querySelector(".home-thumb-block.kind-screen")).not.toBeNull();
    expect(host.querySelector(".home-thumb-block.paper-yellow")).not.toBeNull();
  });

  it("re-evaluates preview theme when data-theme flips on <html>", async () => {
    mocks.peekCanvasPreview.mockImplementation((_id: string, _ts: string, theme: string) =>
      theme === "light" ? "blob:https://test.invalid/light" : null,
    );
    mocks.getSnapshot.mockResolvedValue({ canvas: makeCanvas([makeItem()]) });

    await act(async () => {
      root.render(
        createElement(HomeCanvasThumb, {
          canvasId: "cv-theme",
          title: "Test Theme",
          updatedAt: "2026-12-08T12:00:00Z",
        }),
      );
    });
    expect(host.querySelector("img.home-thumb-preview")?.getAttribute("src")).toBe(
      "blob:https://test.invalid/light",
    );

    await act(async () => {
      document.documentElement.dataset.theme = "dark";
      await Promise.resolve();
    });
    expect(host.querySelector("img.home-thumb-preview")).toBeNull();
    expect(mocks.getSnapshot).toHaveBeenCalledTimes(1);
  });

  it("returns false / null gracefully when IndexedDB is unavailable", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/homepreview.ts")>(
      "../src/lib/homepreview.ts",
    );
    expect(typeof globalThis.indexedDB).toBe("undefined");
    expect(await actual.readCanvasPreview("cv-none", "2026-12-08T00:00:00Z")).toBeNull();
    expect(await captureCanvasPreview("cv-none", "2026-12-08T00:00:00Z", makeCanvas([makeItem()]))).toBe(
      false,
    );
  });

  it("falls back to wireframe blocks if the cached preview image fails to load", async () => {
    mocks.peekCanvasPreview.mockReturnValue("blob:https://test.invalid/broken");
    mocks.getSnapshot.mockResolvedValue({ canvas: makeCanvas([makeItem()]) });
    await act(async () => {
      root.render(
        createElement(HomeCanvasThumb, {
          canvasId: "cv-broken",
          title: "Test Broken",
          updatedAt: "2026-12-08T13:00:00Z",
        }),
      );
    });
    const img = host.querySelector<HTMLImageElement>("img.home-thumb-preview");
    expect(img).not.toBeNull();
    await act(async () => {
      img!.dispatchEvent(new Event("error"));
      await Promise.resolve();
    });
    expect(host.querySelector("img.home-thumb-preview")).toBeNull();
    expect(mocks.getSnapshot).toHaveBeenCalledTimes(1);
  });
});
