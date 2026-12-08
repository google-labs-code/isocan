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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Actor, Canvas, Space } from "@isocan/core";
import { buildHomeInbox, type InlineReplyPayload } from "@isocan/core/inbox-model";
import { TopNav } from "../src/components/shell/TopNav.tsx";
import { HomeInbox } from "../src/components/shell/HomeInbox.tsx";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actor: Actor = { id: "usr_tester", name: "Acme Tester" };

function makeCanvas(id: string, title: string, updatedAt = "2026-12-07T12:00:00.000Z"): Canvas {
  return {
    id,
    title,
    description: "",
    properties: {},
    createdAt: updatedAt,
    createdBy: actor,
    updatedAt,
    updatedBy: actor,
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  useUiStore.setState({ uiHidden: false, settingsOpen: false });
  useCanvasStore.setState({ record: null, queue: [], sessions: [], capability: "edit" });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

describe("TopNav OS1 workspace & canvas switcher pill", () => {
  const spaces: Space[] = [
    { id: "spc_design", name: "Design", createdBy: actor.id, canvasIds: ["prj_beta"], at: "2026-12-01T00:00:00.000Z" },
  ];
  const canvases: Canvas[] = [
    makeCanvas("prj_alpha", "Acme Alpha", "2026-12-07T12:00:00.000Z"),
    makeCanvas("prj_beta", "Acme Beta", "2026-12-07T11:00:00.000Z"),
  ];

  it("replaces top tabs with a single workspace + canvas pill and groups canvases in a dropdown", async () => {
    const visited: string[] = [];
    useCanvasStore.setState({ record: canvases[0]! });
    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/p/prj_alpha"] },
          h(TopNav, {
            inline: true,
            actor,
            spaces,
            canvases,
            moreSlot: h("button", { type: "button", className: "btn drawer-handle", "aria-label": "More" }, "≡"),
            onNavigate: (path) => visited.push(path),
          }),
        ),
      );
    });

    expect(host.querySelector('[role="tablist"]')).toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>(".shell-switcher-trigger")!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toContain("Personal");
    expect(trigger.textContent).toContain("Acme Alpha");

    // Menu slot sits between Home and the switcher trigger.
    const navChildren = Array.from(host.querySelector(".shell-topnav-inline")!.children);
    expect(navChildren[0]!.getAttribute("aria-label")).toBe("Home");
    expect(navChildren[1]!.getAttribute("aria-label")).toBe("More");
    expect(navChildren[2]!.classList.contains("shell-switcher")).toBe(true);

    // Opening the dropdown reveals Personal + Design workspace groups and filters cleanly.
    await act(async () => {
      trigger.click();
    });
    expect(host.querySelector(".shell-switcher-menu")).not.toBeNull();
    expect(host.textContent).toContain("Personal");
    expect(host.textContent).toContain("Design");
    expect(host.textContent).toContain("New workspace");

    // Active canvas carries active pill styling and checkmark.
    const activeRow = host.querySelector(".shell-switcher-row.active")!;
    expect(activeRow.textContent).toContain("Acme Alpha");
    expect(activeRow.querySelector(".shell-switcher-check svg")).not.toBeNull();

    // Selecting another canvas navigates and closes the menu.
    const betaBtn = Array.from(host.querySelectorAll<HTMLButtonElement>(".shell-switcher-row-btn")).find((b) =>
      b.textContent?.includes("Acme Beta"),
    )!;
    await act(async () => {
      betaBtn.click();
    });
    expect(visited).toEqual(["/p/prj_beta"]);
    expect(host.querySelector(".shell-switcher-menu")).toBeNull();
  });

  it("supports inline filter-or-create and creating Untitled inside a workspace", async () => {
    const created: Array<{ title?: string; spaceId?: string | null }> = [];
    const visited: string[] = [];
    useCanvasStore.setState({ record: canvases[1]! });
    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/p/prj_beta"] },
          h(TopNav, {
            inline: true,
            actor,
            spaces,
            canvases,
            onNavigate: (p) => visited.push(p),
            onCreateCanvas: async (opts) => {
              created.push(opts ?? {});
              return { id: "prj_new", title: opts?.title ?? "Untitled" };
            },
          }),
        ),
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>(".shell-switcher-trigger")!;
    expect(trigger.textContent).toContain("Design");
    expect(trigger.textContent).toContain("Acme Beta");

    await act(async () => {
      trigger.click();
    });

    // Click `+` on the Design workspace heading -> creates Untitled in spc_design.
    const addDesign = host.querySelector<HTMLButtonElement>('button[aria-label="New canvas in Design"]')!;
    await act(async () => {
      addDesign.click();
    });
    expect(created[0]).toEqual({ title: "Untitled", spaceId: "spc_design" });
    expect(visited[0]).toBe("/p/prj_new");

    // Reopen and type a brand-new title -> offers `+ Create “Roadmap”`.
    await act(async () => {
      trigger.click();
    });
    const input = host.querySelector<HTMLInputElement>(".shell-switcher-input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Roadmap");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const createBtn = host.querySelector<HTMLButtonElement>(".shell-switcher-create")!;
    expect(createBtn.textContent).toContain("Roadmap");
    await act(async () => {
      createBtn.click();
    });
    expect(created[1]).toEqual({ title: "Roadmap", spaceId: "spc_design" });
  });

  it("stays visible for view-only visitors without write buttons and renders the Hide-UI restore pill", async () => {
    useCanvasStore.setState({ record: canvases[0]!, capability: "view" });
    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/p/prj_alpha"] },
          h(TopNav, { inline: true, actor, spaces, canvases }),
        ),
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>(".shell-switcher-trigger")!;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
    });
    expect(host.querySelector(".shell-switcher-new-space")).toBeNull();

    // Hide UI reveals the restore button and hides the switcher.
    await act(async () => {
      useUiStore.setState({ uiHidden: true });
    });
    const restore = document.body.querySelector<HTMLButtonElement>(".shell-restore-ui");
    expect(restore).not.toBeNull();
    await act(async () => {
      restore!.click();
    });
    expect(useUiStore.getState().uiHidden).toBe(false);
  });

  it("uses dialog semantics with a separate keyboard-focusable collapse button on Home", async () => {
    const selectedSpaces: string[] = [];
    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/"] },
          h(TopNav, {
            inline: true,
            actor,
            spaces,
            canvases,
            activeSpace: "all",
            onSelectSpace: (id) => selectedSpaces.push(id),
          }),
        ),
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>(".shell-switcher-trigger")!;
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    await act(async () => {
      trigger.click();
    });

    const dialog = host.querySelector(".shell-switcher-menu")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.querySelector('[role="menuitem"]')).toBeNull();
    expect(dialog.querySelector("button .shell-switcher-fold")).toBeNull();

    const collapseBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Collapse Design"]')!;
    expect(collapseBtn).not.toBeNull();
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      collapseBtn.click();
    });
    expect(selectedSpaces).toEqual([]);
    expect(host.querySelector(".shell-switcher-menu")).not.toBeNull();
    expect(dialog.querySelector('button[aria-label="Expand Design"]')?.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("HomeInbox collapsible waiting inbox", () => {
  it("renders waiting items, collapses/expands, and submits an inline comment.add reply", async () => {
    const replies: InlineReplyPayload[] = [];
    const model = buildHomeInbox({
      canvases: [
        {
          canvasId: "prj_alpha",
          canvasTitle: "Acme Alpha",
          askedAgents: [
            {
              canvasId: "prj_alpha",
              canvasTitle: "Acme Alpha",
              sessionId: "ses_1",
              actorId: "usr_bot",
              actorName: "Acme Bot",
              question: "Ready to finalize layout?",
              threadId: "thr_ask",
              createdAt: "2026-11-19T12:00:00.000Z",
            },
          ],
        },
      ],
    });

    await act(async () => {
      root.render(
        h(HomeInbox, {
          actor,
          model,
          onReply: (payload) => {
            replies.push(payload);
          },
        }),
      );
    });

    expect(host.textContent).toContain("Waiting on you");
    expect(host.textContent).toContain("Ready to finalize layout?");

    const input = host.querySelector<HTMLInputElement>(".shell-home-inbox-input")!;
    const form = host.querySelector<HTMLFormElement>(".shell-home-inbox-reply")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Yes, ship it");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(replies).toHaveLength(1);
    expect(replies[0]!.canvasId).toBe("prj_alpha");
    expect(replies[0]!.op.type).toBe("thread.reply");
    expect(replies[0]!.op.comment.body).toBe("Yes, ship it");

    const toggle = host.querySelector<HTMLButtonElement>(".shell-home-inbox-head")!;
    await act(async () => {
      toggle.click();
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector(".shell-home-inbox-list")).toBeNull();
  });
});
