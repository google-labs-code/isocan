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
import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor, Space } from "@isocan/core";
import type { CopyCanvasResult } from "@isocan/api/canvas-copy";
import type { MenuAction } from "../src/components/ContextMenu.tsx";
import { chromeMenu } from "../src/lib/menuentries.tsx";
import { availableActions } from "../src/lib/actions.ts";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";

const copyMocks = vi.hoisted(() => ({
  copyCanvasInBrowser: vi.fn(),
}));

const spaceMocks = vi.hoisted(() => ({
  listSpaces: vi.fn(),
}));

vi.mock("../src/lib/canvascopy.ts", () => copyMocks);
vi.mock("../src/lib/api-access.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api-access.ts")>();
  return { ...actual, listSpaces: spaceMocks.listSpaces };
});

import { CopyCanvasDialog } from "../src/components/CopyCanvasDialog.tsx";

const actor: Actor = { id: "act_ada", name: "Ada" };

describe("copy canvas entry points and dialog", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    copyMocks.copyCanvasInBrowser.mockReset();
    spaceMocks.listSpaces.mockReset().mockResolvedValue({ spaces: [] });
    useUiStore.setState({ copyCanvasTarget: null });
    useCanvasStore.setState({
      canvasId: "prj_1",
      capability: "view",
      record: {
        id: "prj_1",
        title: "Acme Kit",
        description: "",
        properties: {},
        createdAt: "2026-12-01T00:00:00.000Z",
        createdBy: actor,
        updatedAt: "2026-12-01T00:00:00.000Z",
        updatedBy: actor,
      },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    useUiStore.setState({ copyCanvasTarget: null });
  });

  it("offers Copy canvas… in the canvas drawer even for a read-only viewer", () => {
    const onCopy = vi.fn();
    const entries = chromeMenu({
      canvasId: "prj_1",
      filesOpen: false,
      agentsOpen: false,
      contextOpen: false,
      personasOpen: false,
      mainOpen: false,
      trashOpen: false,
      trashCount: 0,
      historyOpen: false,
      unreadNews: 0,
      theme: null,
      ownGround: false,
      pickGround: () => {},
      cursor: null,
      setCursor: () => {},
      anchor: "world",
      toggleAnchor: () => {},
      openSwitcher: () => {},
      copyCanvas: onCopy,
      setTheme: () => {},
      toWorkbench: () => {},
      canEdit: false,
    });
    const row = entries.find((e): e is MenuAction => "label" in e && e.label === "Copy canvas…");
    expect(row).toBeTruthy();
    expect(row?.writes).toBeFalsy();
    row!.run();
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it("offers Copy canvas… in the command palette on a read-only canvas and opens the target", () => {
    const actions = availableActions({
      canvasId: "prj_1",
      actor,
      navigate: vi.fn(),
      selection: [],
    });
    const action = actions.find((a) => a.id === "copy-canvas");
    expect(action).toBeTruthy();
    expect(action?.writes).toBeFalsy();
    void action!.run({ canvasId: "prj_1", actor, navigate: vi.fn(), selection: [] });
    expect(useUiStore.getState().copyCanvasTarget).toEqual({
      canvasId: "prj_1",
      title: "Acme Kit",
    });
  });

  it("prompts for a new name, defaults to the owned source workspace, and submits the copy", async () => {
    const spaces: Space[] = [
      {
        id: "spc_design",
        name: "Design",
        canvasIds: ["prj_1"],
        at: "2026-12-01T00:00:00.000Z",
        createdBy: actor.id,
        capability: "own",
      },
      {
        id: "spc_other",
        name: "Shared Team",
        canvasIds: [],
        at: "2026-12-01T00:00:00.000Z",
        createdBy: "act_other",
        capability: "edit",
      },
    ];
    const fakeResult: CopyCanvasResult = {
      sourceCanvasId: "prj_1",
      canvasId: "prj_copy_1",
      title: "Acme Launch v2",
      groupMode: "groups",
      spaceId: "spc_design",
      copiedCount: 4,
      blobCount: 4,
      skipped: [],
      groundCopied: false,
      groundSkipped: false,
      dryRun: false,
    };
    copyMocks.copyCanvasInBrowser.mockResolvedValue(fakeResult);
    const onCopied = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          undefined,
          h(CopyCanvasDialog, {
            target: { canvasId: "prj_1", title: "Acme Kit", sourceSpaceId: "spc_design" },
            actor,
            spaces,
            onClose,
            onCopied,
          }),
        ),
      );
    });

    const input = host.querySelector<HTMLInputElement>('input[aria-label="New canvas name"]')!;
    expect(input.value).toBe("Copy of Acme Kit");

    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Destination workspace"]')!;
    expect(select.value).toBe("spc_design");
    expect([...select.options].map((o) => o.textContent)).toEqual(["Personal", "Design"]);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Acme Launch v2");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      host.querySelector<HTMLFormElement>("form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

    expect(copyMocks.copyCanvasInBrowser).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceCanvasId: "prj_1",
        title: "Acme Launch v2",
        actor,
        spaceId: "spc_design",
      }),
    );
    expect(onCopied).toHaveBeenCalledWith(fakeResult);
  });

  it("shows an honest error alert when copying fails", async () => {
    copyMocks.copyCanvasInBrowser.mockRejectedValue(new Error("The home could not be reached."));

    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          undefined,
          h(CopyCanvasDialog, {
            target: { canvasId: "prj_1", title: "Acme Kit" },
            actor,
            spaces: [],
            onClose: vi.fn(),
          }),
        ),
      );
    });

    await act(async () => {
      host.querySelector<HTMLFormElement>("form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("The home could not be reached.");
  });
});
