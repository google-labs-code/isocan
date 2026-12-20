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

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasContents, Item } from "@isocan/core";

const mocks = vi.hoisted(() => ({
  getCanvasThumb: vi.fn(),
  getSnapshot: vi.fn(),
  peekCanvasPreview: vi.fn(),
  readCanvasPreview: vi.fn(),
}));

vi.mock("../src/lib/api.ts", () => ({
  blobUrl: (canvasId: string, hash: string) => `/api/canvases/${canvasId}/blobs/${hash}`,
  getCanvasThumb: (...args: unknown[]) => mocks.getCanvasThumb(...args),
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
    mocks.getCanvasThumb.mockReset();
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

  it("renders a visited-canvas raster preview and skips getCanvasThumb on exact match", async () => {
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
    expect(mocks.getCanvasThumb).not.toHaveBeenCalled();
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
  });

  it("falls back to wireframe blocks with screen and paper classes when unvisited", async () => {
    mocks.getCanvasThumb.mockResolvedValue({
      lastSeq: 2,
      blocks: [
        { id: "it-screen", kind: "screen", leftPct: 8, topPct: 12, widthPct: 38, heightPct: 48, title: "Acme App", blobHash: null, paper: null },
        { id: "it-note", kind: "document", leftPct: 52, topPct: 12, widthPct: 36, heightPct: 42, title: "Acme Note", blobHash: null, paper: "yellow" },
      ],
    });

    await act(async () => {
      root.render(
        createElement(HomeCanvasThumb, {
          canvasId: "cv-unvisited",
          title: "Acme Board",
          updatedAt: "2026-12-08T10:00:00Z",
        }),
      );
    });

    expect(mocks.getCanvasThumb).toHaveBeenCalledTimes(1);
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
    expect(host.querySelector("img.home-thumb-preview")).toBeNull();
    expect(host.querySelector(".home-thumb-block.kind-screen")).not.toBeNull();
    expect(host.querySelector(".home-thumb-block.paper-yellow")).not.toBeNull();
  });

  it("re-evaluates preview theme when data-theme flips on <html>", async () => {
    mocks.peekCanvasPreview.mockImplementation((_id: string, _ts: string, theme: string) =>
      theme === "light" ? "blob:https://test.invalid/light" : null,
    );
    mocks.getCanvasThumb.mockResolvedValue({
      lastSeq: 1,
      blocks: [
        { id: "it-1", kind: "screen", leftPct: 10, topPct: 10, widthPct: 40, heightPct: 40, title: "Acme Screen", blobHash: null, paper: null },
      ],
    });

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
    expect(mocks.getCanvasThumb).toHaveBeenCalledTimes(1);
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
    mocks.getCanvasThumb.mockResolvedValue({
      lastSeq: 1,
      blocks: [
        { id: "it-1", kind: "screen", leftPct: 10, topPct: 10, widthPct: 40, heightPct: 40, title: "Acme Screen", blobHash: null, paper: null },
      ],
    });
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
    expect(mocks.getCanvasThumb).toHaveBeenCalledTimes(1);
  });

  it("recovers to wireframe fallback when readCanvasPreview rejects", async () => {
    const origIdb = globalThis.indexedDB;
    Object.defineProperty(globalThis, "indexedDB", { value: {}, configurable: true });
    mocks.readCanvasPreview.mockRejectedValue(new Error("idb failed"));
    mocks.getCanvasThumb.mockResolvedValue({
      lastSeq: 1,
      blocks: [
        { id: "it-1", kind: "screen", leftPct: 10, topPct: 10, widthPct: 40, heightPct: 40, title: "Acme Screen", blobHash: null, paper: null },
      ],
    });
    try {
      await act(async () => {
        root.render(
          createElement(HomeCanvasThumb, {
            canvasId: "cv-reject",
            title: "Test Reject",
            updatedAt: "2026-12-08T14:00:00Z",
          }),
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(host.querySelector("img.home-thumb-preview")).toBeNull();
      expect(mocks.getCanvasThumb).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(globalThis, "indexedDB", { value: origIdb, configurable: true });
    }
  });

  it("uses warmIdleHtmlSnapshot (never eager warmHtmlSnapshot) and handles IndexedDB round-trip, stale guard, and LRU", async () => {
    const src = readFileSync(resolve(import.meta.dirname, "../src/lib/homepreview.ts"), "utf8");
    expect(src).toContain("warmIdleHtmlSnapshot");
    expect(src).not.toMatch(/\bwarmHtmlSnapshot\b/);

    type Row = { canvasId: string; updatedAt: string; theme: string; capturedAt: number; blob: Blob };
    const rows = new Map<string, Row>();
    const indexes = new Set<string>();
    const makeReq = <T,>(run: () => T) => {
      const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
      queueMicrotask(() => {
        req.result = run();
        req.onsuccess?.();
      });
      return req;
    };
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      close: vi.fn(),
      onversionchange: null as null | (() => void),
      transaction: (_name: string, _mode: string) => {
        const tx: {
          oncomplete?: () => void;
          onerror?: () => void;
          onabort?: () => void;
          objectStore: () => unknown;
        } = {
          objectStore: () => ({
            indexNames: { contains: (n: string) => indexes.has(n) },
            createIndex: (n: string) => {
              indexes.add(n);
            },
            get: (id: string) => makeReq(() => rows.get(id)),
            put: (row: Row) => {
              rows.set(row.canvasId, row);
            },
            delete: (id: string) => {
              rows.delete(id);
            },
            count: () => makeReq(() => rows.size),
            index: () => ({
              openKeyCursor: () => {
                const sorted = [...rows.values()].sort((a, b) => a.capturedAt - b.capturedAt);
                let i = 0;
                const req: { result?: { primaryKey: string; continue: () => void } | null; onsuccess?: () => void } = {};
                const emit = () => {
                  queueMicrotask(() => {
                    const entry = sorted[i];
                    if (!entry) {
                      req.result = null;
                    } else {
                      req.result = {
                        primaryKey: entry.canvasId,
                        continue: () => {
                          i += 1;
                          emit();
                        },
                      };
                    }
                    req.onsuccess?.();
                  });
                };
                emit();
                return req;
              },
            }),
          }),
        };
        setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      },
    };
    const fakeIdb = {
      open: () => {
        const req: {
          result?: typeof fakeDb;
          transaction?: { objectStore: () => { indexNames: { contains: (n: string) => boolean }; createIndex: (n: string) => void } };
          onupgradeneeded?: () => void;
          onsuccess?: () => void;
          onerror?: () => void;
          onblocked?: () => void;
        } = {
          result: fakeDb,
          transaction: {
            objectStore: () => ({
              indexNames: { contains: (n: string) => indexes.has(n) },
              createIndex: (n: string) => {
                indexes.add(n);
              },
            }),
          },
        };
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    };
    const origIdb = globalThis.indexedDB;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    let urlSeq = 0;
    const revoked: string[] = [];
    Object.defineProperty(globalThis, "indexedDB", { value: fakeIdb, configurable: true });
    URL.createObjectURL = vi.fn(() => `blob:https://test.invalid/u-${++urlSeq}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u);
    });
    const fakeCtx = new Proxy(
      {},
      {
        get: (_target, prop) => (prop === "fillStyle" || prop === "strokeStyle" || prop === "lineWidth" ? "" : () => {}),
        set: () => true,
      },
    );
    const origCreateEl = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = origCreateEl(tag);
      if (tag === "canvas") {
        (el as HTMLCanvasElement).getContext = (() => fakeCtx) as unknown as HTMLCanvasElement["getContext"];
        (el as HTMLCanvasElement).toBlob = (cb) => cb(new Blob(["ok"], { type: "image/webp" }));
      }
      return el;
    }) as typeof document.createElement);

    try {
      vi.resetModules();
      const fresh = await vi.importActual<typeof import("../src/lib/homepreview.ts")>(
        "../src/lib/homepreview.ts",
      );
      const canvas = makeCanvas([makeItem({ mimeType: "text/markdown", properties: { paper: "blue" } })]);
      const okNew = await fresh.captureCanvasPreview("cv-idb", "2026-12-08T15:00:00Z", canvas);
      expect(okNew).toBe(true);
      expect(indexes.has("by_capturedAt")).toBe(true);
      expect(rows.get("cv-idb")?.updatedAt).toBe("2026-12-08T15:00:00Z");

      // Stale older revision must not overwrite newer row.
      const okStale = await fresh.captureCanvasPreview("cv-idb", "2026-12-08T14:00:00Z", canvas);
      expect(okStale).toBe(false);
      expect(rows.get("cv-idb")?.updatedAt).toBe("2026-12-08T15:00:00Z");

      // Theme mismatch misses; exact match hits.
      expect(await fresh.readCanvasPreview("cv-idb", "2026-12-08T15:00:00Z", "dark")).toBeNull();
      expect(await fresh.readCanvasPreview("cv-idb", "2026-12-08T15:00:00Z", "light")).toMatch(/^blob:/);

      // Newer revision evicts and revokes the previous in-memory object URL for the same canvas.
      await fresh.captureCanvasPreview("cv-idb", "2026-12-08T16:00:00Z", canvas);
      expect(revoked.length).toBeGreaterThanOrEqual(1);

      // LRU trims IndexedDB to 20 entries.
      const nowSpy = vi.spyOn(Date, "now");
      for (let i = 1; i <= 22; i += 1) {
        nowSpy.mockReturnValue(1_800_000_000_000 + i * 1000);
        await fresh.captureCanvasPreview(`cv-lru-${i}`, "2026-12-08T16:00:00Z", canvas);
      }
      expect(rows.size).toBe(20);
      expect(rows.has("cv-idb")).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "indexedDB", { value: origIdb, configurable: true });
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });
});
