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
import { ApiError } from "../src/lib/api.ts";
import type { Actor, Canvas, SpacesResponse } from "@isocan/core";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  canvases: [] as Canvas[],
  spaces: { spaces: [] } as SpacesResponse,
  listCanvases: null as null | (() => Promise<Canvas[]>),
  listSpaces: null as null | (() => Promise<SpacesResponse>),
  presence: { where: [] as Array<{ canvasId: string; actorId: string; kind?: string; status?: string }> },
  sendOp: vi.fn(),
  renameSpace: vi.fn(),
  addToSpace: vi.fn(),
  removeFromSpace: vi.fn(),
}));

const never = <T,>() => new Promise<T>(() => {});

vi.mock("../src/lib/api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/api.ts")>()),
  listCanvases: () => (mocks.listCanvases ? mocks.listCanvases() : Promise.resolve(mocks.canvases)),
  fetchTakedowns: () => Promise.resolve([]),
  fetchPresenceWhere: () => Promise.resolve(mocks.presence),
  fetchHomes: () => never(),
  sendOp: (...args: unknown[]) => mocks.sendOp(...args),
}));

vi.mock("../src/lib/api-access.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/api-access.ts")>()),
  listSpaces: () => (mocks.listSpaces ? mocks.listSpaces() : Promise.resolve(mocks.spaces)),
  renameSpace: (...args: unknown[]) => mocks.renameSpace(...args),
  addToSpace: (...args: unknown[]) => mocks.addToSpace(...args),
  removeFromSpace: (...args: unknown[]) => mocks.removeFromSpace(...args),
}));

vi.mock("../src/components/PublicCatalogue.tsx", () => ({ PublicCatalogue: () => null }));
vi.mock("../src/components/Inbox.tsx", () => ({ Inbox: () => null }));
vi.mock("../src/components/GroupsPanel.tsx", () => ({ GroupsPanel: () => null }));
vi.mock("../src/components/HomeCanvasThumb.tsx", () => ({
  HomeCanvasThumb: ({ title }: { title: string }) => h("div", { className: "home-card-thumb" }, title || "Untitled"),
}));

const { CanvasListPage } = await import("../src/pages/CanvasListPage.tsx");
const { useUiStore } = await import("../src/stores/uiStore.ts");

const acme: Actor = { id: "usr_acme", name: "Acme" };
const makeCanvas = (id: string, title: string, updatedAt = "2026-12-07T20:00:00.000Z"): Canvas =>
  ({
    id,
    title,
    description: "",
    createdAt: "2026-12-07T19:00:00.000Z",
    updatedAt,
    createdBy: acme,
    updatedBy: acme,
    ownerId: acme.id,
  }) as unknown as Canvas;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  useUiStore.setState({ settingsOpen: false });
  mocks.canvases = [
    makeCanvas("cnv_one", "Acme roadmap", "2026-12-07T21:00:00.000Z"),
    makeCanvas("cnv_two", "Test notes", "2026-12-07T20:00:00.000Z"),
  ];
  mocks.spaces = {
    spaces: [
      {
        id: "spc_design",
        name: "Acme Workspace",
        createdBy: acme.id,
        canvasIds: ["cnv_one"],
        createdAt: "2026-12-07T18:00:00.000Z",
      },
    ],
  } as unknown as SpacesResponse;
  mocks.presence = { where: [{ canvasId: "cnv_one", actorId: "cli_bot", kind: "cli", status: "editing" }] };
  mocks.sendOp.mockReset().mockResolvedValue(undefined);
  mocks.renameSpace.mockReset().mockResolvedValue(undefined);
  mocks.listCanvases = null;
  mocks.listSpaces = null;
  mocks.addToSpace.mockReset().mockResolvedValue(undefined);
  mocks.removeFromSpace.mockReset().mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

const renderPage = async () => {
  await act(async () => {
    root.render(h(MemoryRouter, null, h(CanvasListPage, { actor: acme, onIdentity: () => {} })));
  });
  await flush();
};

const setInputValue = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("OS1 Home view", () => {
  it("shows always-visible filter chips with live Working now count, filters by search, and toggles Grid/List", async () => {
    await renderPage();

    const chips = [...host.querySelectorAll(".home-filter-chip")].map((el) => el.textContent?.trim());
    expect(chips).toEqual(["All", "Working now (1)", "Needs you (0)", "Shared with me", "Archived"]);

    const workingChip = [...host.querySelectorAll<HTMLButtonElement>(".home-filter-chip")].find((b) =>
      b.textContent?.includes("Working now"),
    )!;
    await act(async () => workingChip.click());
    expect(host.querySelectorAll(".canvas-space h3").length).toBe(1);
    expect(host.querySelector(".canvas-space h3")?.textContent).toContain("Acme roadmap");

    const allChip = host.querySelector<HTMLButtonElement>(".home-filter-chip")!;
    await act(async () => allChip.click());

    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search canvases"]')!;
    await act(async () => setInputValue(search, "Test"));
    expect([...host.querySelectorAll(".canvas-space h3")].map((n) => n.textContent)).toEqual(["Test notes"]);
    await act(async () => setInputValue(search, ""));

    const listBtn = host.querySelector<HTMLButtonElement>('button[aria-label="List view"]')!;
    await act(async () => listBtn.click());
    expect(localStorage.getItem("isocan.home.view.v1")).toBe("list");
    expect(host.querySelector(".canvas-grid.is-list")).not.toBeNull();
  });

  it("reveals the bulk bar on multi-select, opens the card menu without hover-peek, and opens Settings from the corner button", async () => {
    await renderPage();

    expect(host.querySelector(".card-peek")).toBeNull();
    const checkbox = host.querySelector<HTMLInputElement>('input[aria-label="Select Acme roadmap"]')!;
    await act(async () => checkbox.click());
    const bulkBar = host.querySelector('[aria-label="Selected canvases actions"]');
    expect(bulkBar?.textContent).toContain("1 selected");

    const menuBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Actions for Acme roadmap"]')!;
    await act(async () => menuBtn.click());
    const menu = host.querySelector('.home-card-menu[role="menu"]');
    expect(menu?.textContent).toContain("Copy…");
    expect(menu?.textContent).toContain("Archive");
    expect(menu?.textContent).toContain("Delete");

    const copyBtn = [...(menu?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (b) => b.textContent?.trim() === "Copy…",
    )!;
    await act(async () => {
      copyBtn.click();
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await flush();
    const copyDialog = host.querySelector('[role="dialog"][aria-label="Copy canvas"]');
    expect(copyDialog).not.toBeNull();
    expect(copyDialog?.querySelector<HTMLInputElement>('input[aria-label="New canvas name"]')?.value).toBe(
      "Copy of Acme roadmap",
    );
    await act(async () => {
      copyDialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click();
    });

    const settingsFab = host.querySelector<HTMLButtonElement>('button.home-settings-fab[aria-label="Settings"]')!;
    await act(async () => settingsFab.click());
    expect(useUiStore.getState().settingsOpen).toBe(true);
  });

  it("renames a workspace inline and creates an Untitled canvas inside that workspace", async () => {
    await renderPage();

    const renameBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Rename Acme Workspace"]')!;
    await act(async () => renameBtn.click());
    const renameInput = host.querySelector<HTMLInputElement>('input[aria-label="Rename workspace"]')!;
    await act(async () => setInputValue(renameInput, "Test Studio"));
    const form = renameInput.closest("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(mocks.renameSpace).toHaveBeenCalledWith("spc_design", "Test Studio", acme.id);

    const workspaceSection = [...host.querySelectorAll(".canvas-space")].find(
      (sec) => sec.querySelector("h2")?.textContent === "Acme Workspace",
    )!;
    const newBtn = [...workspaceSection.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("New canvas"),
    )!;
    await act(async () => newBtn.click());
    await flush();
    expect(mocks.sendOp).toHaveBeenCalledWith(
      null,
      acme,
      expect.objectContaining({ type: "project.create", title: "Untitled" }),
      undefined,
      undefined,
      "spc_design",
    );
  });

  it("requires two-step confirmation for bulk Delete, skips non-owned canvases, handles per-item errors, and clears selection on filter change", async () => {
    const peer: Actor = { id: "usr_peer", name: "Test Peer" };
    mocks.canvases = [
      makeCanvas("cnv_one", "Acme roadmap", "2026-12-07T21:00:00.000Z"),
      makeCanvas("cnv_two", "Test notes", "2026-12-07T20:00:00.000Z"),
      {
        id: "cnv_shared",
        title: "Shared deck",
        createdAt: "2026-12-07T19:00:00.000Z",
        updatedAt: "2026-12-07T19:30:00.000Z",
        createdBy: peer,
        updatedBy: peer,
      } as unknown as Canvas,
    ];
    await renderPage();

    // Selecting then changing search clears selection so hidden canvases cannot be deleted.
    const boxOne = host.querySelector<HTMLInputElement>('input[aria-label="Select Acme roadmap"]')!;
    await act(async () => boxOne.click());
    expect(host.querySelector('[aria-label="Selected canvases actions"]')).not.toBeNull();
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search canvases"]')!;
    await act(async () => setInputValue(search, "Test"));
    expect(host.querySelector('[aria-label="Selected canvases actions"]')).toBeNull();
    await act(async () => setInputValue(search, ""));

    // Select 2 owned + 1 non-owned canvas.
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Select Acme roadmap"]')!.click());
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Select Test notes"]')!.click());
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Select Shared deck"]')!.click());

    const bulkBar = () => host.querySelector('[aria-label="Selected canvases actions"]')!;
    const findBtn = (label: string) =>
      [...bulkBar().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

    // First click asks for confirmation without calling sendOp.
    await act(async () => findBtn("Delete")!.click());
    expect(mocks.sendOp).not.toHaveBeenCalled();
    expect(findBtn("Really delete 2?")).toBeDefined();

    // Keep cancels cleanly.
    await act(async () => findBtn("Keep")!.click());
    expect(mocks.sendOp).not.toHaveBeenCalled();
    expect(findBtn("Delete")).toBeDefined();

    // Confirm runs only on owned canvases and reports partial failure cleanly.
    mocks.sendOp
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("boom"));
    await act(async () => findBtn("Delete")!.click());
    await act(async () => findBtn("Really delete 2?")!.click());
    await flush();

    expect(mocks.sendOp).toHaveBeenCalledTimes(2);
    expect(mocks.sendOp).not.toHaveBeenCalledWith("cnv_shared", expect.anything(), expect.anything());
    expect(host.querySelector(".canvases-error")?.textContent).toContain("Deleted 1 of 2");
    expect(host.querySelector(".canvases-error")?.textContent).toContain("skipped 1 you do not own");
  });

  it("excludes cards inside collapsed workspace sections from bulk selection and disarms delete confirmation", async () => {
    mocks.canvases = [
      makeCanvas("cnv_r1", "Recent 1", "2026-12-07T21:05:00.000Z"),
      makeCanvas("cnv_r2", "Recent 2", "2026-12-07T21:04:00.000Z"),
      makeCanvas("cnv_r3", "Recent 3", "2026-12-07T21:03:00.000Z"),
      makeCanvas("cnv_r4", "Recent 4", "2026-12-07T21:02:00.000Z"),
      makeCanvas("cnv_old", "Older workspace doc", "2026-12-07T18:00:00.000Z"),
    ];
    mocks.spaces = {
      spaces: [
        {
          id: "spc_design",
          name: "Acme Workspace",
          createdBy: acme.id,
          canvasIds: ["cnv_old"],
          createdAt: "2026-12-07T17:00:00.000Z",
        },
      ],
    } as unknown as SpacesResponse;
    await renderPage();

    // Select the 5th canvas (only rendered in Acme Workspace, not in the 4-card Recent strip).
    const oldBox = host.querySelector<HTMLInputElement>('input[aria-label="Select Older workspace doc"]')!;
    await act(async () => oldBox.click());
    const deleteBtn = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Selected canvases actions"] button')]
      .find((b) => b.textContent?.trim() === "Delete")!;
    await act(async () => deleteBtn.click());
    expect(host.textContent).toContain("Really delete 1?");

    // Collapse Acme Workspace -> hidden card is excluded from bulk actions & confirmation resets.
    const collapseBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Collapse Acme Workspace"]')!;
    await act(async () => collapseBtn.click());
    expect(host.querySelector('[aria-label="Selected canvases actions"]')).toBeNull();
    expect(host.querySelector(".home-card-check.visible")).toBeNull();

    // Re-expand -> selection is still there, confirmation stays disarmed ("Delete", not "Really delete 1?").
    const expandBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Expand Acme Workspace"]')!;
    await act(async () => expandBtn.click());
    const bar = host.querySelector('[aria-label="Selected canvases actions"]')!;
    expect(bar.textContent).toContain("1 selected");
    expect(bar.textContent).not.toContain("Really delete");
  });

  it("paints cached canvases and workspace headings immediately on reload and updates when refresh resolves", async () => {
    let resolveCanvases!: (rows: Canvas[]) => void;
    let resolveSpaces!: (res: SpacesResponse) => void;
    mocks.listCanvases = () => new Promise<Canvas[]>((r) => { resolveCanvases = r; });
    mocks.listSpaces = () => new Promise<SpacesResponse>((r) => { resolveSpaces = r; });

    localStorage.setItem(
      `isocan.home.cache.v1:${acme.id}`,
      JSON.stringify({
        canvases: [makeCanvas("cnv_cached", "Cached Roadmap", "2026-12-07T19:00:00.000Z")],
        spaces: [
          {
            id: "spc_cached",
            name: "Cached Space",
            createdBy: acme.id,
            canvasIds: ["cnv_cached"],
            createdAt: "2026-12-07T17:00:00.000Z",
          },
        ],
      }),
    );
    await act(async () => {
      root.render(h(MemoryRouter, null, h(CanvasListPage, { actor: acme, onIdentity: () => {} })));
    });
    // Painted immediately while network reads are still pending — zero Loading… wait.
    expect(host.querySelector(".canvases-loading")).toBeNull();
    expect(host.textContent).toContain("Cached Roadmap");
    expect(host.textContent).toContain("Cached Space");

    // Background revalidation swaps in the fresh server response and updates cache.
    await act(async () => {
      resolveCanvases(mocks.canvases);
      resolveSpaces(mocks.spaces);
    });
    await flush();
    expect(host.textContent).toContain("Acme roadmap");
    expect(host.textContent).toContain("Acme Workspace");
    expect(localStorage.getItem(`isocan.home.cache.v1:${acme.id}`)).toContain("Acme roadmap");
  });

  it("clears both stored and in-memory cached canvases on 401/403", async () => {
    localStorage.setItem(
      `isocan.home.cache.v1:${acme.id}`,
      JSON.stringify({
        canvases: [makeCanvas("cnv_cached_auth", "Cached Board", "2026-12-07T19:00:00.000Z")],
        spaces: [],
      }),
    );
    mocks.listCanvases = () => Promise.reject(new ApiError(401, "unauthorized"));
    mocks.listSpaces = () => Promise.reject(new ApiError(401, "unauthorized"));

    await act(async () => {
      root.render(h(MemoryRouter, null, h(CanvasListPage, { actor: acme, onIdentity: () => {} })));
    });
    await flush();

    expect(localStorage.getItem(`isocan.home.cache.v1:${acme.id}`)).toBeNull();
    expect(host.textContent).not.toContain("Cached Board");
  });

  it("rolls a canvas back into its original workspace and reports it when addToSpace fails", async () => {
    mocks.spaces = {
      spaces: [
        {
          id: "spc_design",
          name: "Acme Workspace",
          createdBy: acme.id,
          canvasIds: ["cnv_one"],
          createdAt: "2026-12-07T18:00:00.000Z",
        },
        {
          id: "spc_target",
          name: "Test Studio",
          createdBy: acme.id,
          canvasIds: [],
          createdAt: "2026-12-07T18:05:00.000Z",
        },
      ],
    } as unknown as SpacesResponse;
    mocks.addToSpace
      .mockRejectedValueOnce(new Error("target gone"))
      .mockResolvedValueOnce(undefined);
    await renderPage();

    const menuBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Actions for Acme roadmap"]')!;
    await act(async () => menuBtn.click());
    const moveBtn = [...host.querySelectorAll<HTMLButtonElement>(".home-card-menu button")].find((b) =>
      b.textContent?.includes("Move to workspace"),
    )!;
    await act(async () => moveBtn.click());
    const targetBtn = [...host.querySelectorAll<HTMLButtonElement>(".home-card-move-list button")].find(
      (b) => b.textContent?.trim() === "Test Studio",
    )!;
    await act(async () => targetBtn.click());
    await flush();

    expect(mocks.removeFromSpace).toHaveBeenCalledWith("spc_design", "cnv_one", acme.id);
    expect(mocks.addToSpace).toHaveBeenNthCalledWith(1, "spc_target", "cnv_one", acme.id);
    expect(mocks.addToSpace).toHaveBeenNthCalledWith(2, "spc_design", "cnv_one", acme.id);
    expect(host.querySelector(".canvases-error")?.textContent).toContain("put it back in Acme Workspace");
  });

  it("keeps the Recent card menu open on pointerdown->click so Move to workspace works when the canvas also renders in a section below", async () => {
    await renderPage();

    // Both Recent and Personal render cnv_two ("Test notes").
    const recentSection = host.querySelector('section[aria-label="Recent canvases"]')!;
    const allTriggers = host.querySelectorAll<HTMLButtonElement>('button[aria-label="Actions for Test notes"]');
    expect(allTriggers.length).toBe(2);

    const recentTrigger = recentSection.querySelector<HTMLButtonElement>('button[aria-label="Actions for Test notes"]')!;
    const pressAndClick = async (el: HTMLElement) => {
      await act(async () => {
        el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        el.click();
      });
    };

    await pressAndClick(recentTrigger);
    // Only the Recent card's menu opens — the duplicate Personal card stays closed.
    expect(host.querySelectorAll('.home-card-menu[role="menu"]')).toHaveLength(1);
    expect(recentSection.querySelector('.home-card-menu[role="menu"]')).not.toBeNull();

    const moveBtn = [...recentSection.querySelectorAll<HTMLButtonElement>(".home-card-menu button")].find((b) =>
      b.textContent?.includes("Move to workspace"),
    )!;
    // Real pointerdown before click must NOT dismiss the menu via useDismissOnOutside.
    await pressAndClick(moveBtn);
    const moveList = recentSection.querySelector(".home-card-move-list");
    expect(moveList).not.toBeNull();

    const targetBtn = [...moveList!.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Acme Workspace",
    )!;
    await pressAndClick(targetBtn);
    await flush();
    expect(mocks.addToSpace).toHaveBeenCalledWith("spc_design", "cnv_two", acme.id);

    // Clicking outside the open menu still dismisses it.
    await pressAndClick(recentTrigger);
    expect(host.querySelectorAll('.home-card-menu[role="menu"]')).toHaveLength(1);
    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(host.querySelectorAll('.home-card-menu[role="menu"]')).toHaveLength(0);

    // Rename from Recent opens only a single inline editor on that card, not on the Personal duplicate.
    await pressAndClick(recentTrigger);
    const renameBtn = [...recentSection.querySelectorAll<HTMLButtonElement>(".home-card-menu button")].find(
      (b) => b.textContent?.trim() === "Rename",
    )!;
    await pressAndClick(renameBtn);
    expect(host.querySelectorAll(".home-card-edit")).toHaveLength(1);
    expect(recentSection.querySelector(".home-card-edit")).not.toBeNull();
  });

  it("hides Move to workspace when the user owns no workspaces and the canvas is in Personal", async () => {
    const peer: Actor = { id: "usr_peer", name: "Test Peer" };
    mocks.spaces = {
      spaces: [
        {
          id: "spc_shared",
          name: "Shared Studio",
          createdBy: peer.id,
          canvasIds: [],
          createdAt: "2026-12-07T18:00:00.000Z",
        },
      ],
    } as unknown as SpacesResponse;
    await renderPage();

    const recentSection = host.querySelector('section[aria-label="Recent canvases"]')!;
    const trigger = recentSection.querySelector<HTMLButtonElement>('button[aria-label="Actions for Test notes"]')!;
    await act(async () => {
      trigger.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      trigger.click();
    });
    const labels = [...recentSection.querySelectorAll<HTMLButtonElement>(".home-card-menu button")].map((b) =>
      b.textContent?.trim(),
    );
    expect(labels).not.toContain("Move to workspace…");
  });
});
