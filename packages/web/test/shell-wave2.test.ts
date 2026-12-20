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

vi.hoisted(() => {
  if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: () => ({
        matches: false,
        media: "",
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent() {
          return false;
        },
      }),
    });
  }
});
import { AREA_KIND, DRAWING_KIND } from "@isocan/core";
import { buildWelcomeItemAddOp, welcomeItemSpec } from "@isocan/core/welcome";
import { PromptPill, PROMPT_FOLD_DELAY_MS, PROMPT_FOLDED_SIZE } from "../src/components/shell/PromptPill.tsx";
import { AgentDock, AGENT_DOCK_GEOMETRY_KEY, isAgentDockIdle } from "../src/components/shell/AgentDock.tsx";
import { NotificationBell } from "../src/components/shell/NotificationBell.tsx";
import {
  SettingsShell,
  rankSettingsSearch,
  registerSettingsSection,
} from "../src/components/shell/SettingsShell.tsx";
import {
  agentDockSideFor,
  clampPanelGeometry,
} from "../src/components/shell/usePanelGeometry.ts";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";
import { useViewportStore } from "../src/stores/viewportStore.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actor = { id: "usr_acme_ada", name: "Ada" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  useCanvasStore.setState({ record: null, canvas: null, sessions: [] });
  useUiStore.setState({ selectedItemIds: [], experiments: [] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
});

describe("PromptPill (OS1 ADR 0214)", () => {
  it("folds to a compact 270x42 pill 3s after idle, expands on click, shows chips, persists dock, and submits", async () => {
    vi.useFakeTimers();
    const submitted: Array<{ body: string; attachedIds: string[] }> = [];

    await act(async () => {
      root.render(
        h(PromptPill, {
          canvasId: "prj_acme",
          actor,
          selectedItems: [
            { id: "itm_1", title: "Acme Hero" },
            { id: "itm_2", title: "Acme Pricing" },
          ],
          onSubmit: (payload) => {
            submitted.push(payload);
          },
        }),
      );
    });

    const pill = () => host.querySelector<HTMLElement>(".shell-prompt-pill")!;
    expect(pill().dataset.folded).toBe("false");
    expect(pill().dataset.size).toBe("compact");

    // Selection chips appear above the input row and can be dismissed.
    expect(host.querySelectorAll(".shell-prompt-chip")).toHaveLength(2);
    const removeSecond = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Acme Pricing from prompt"]',
    )!;
    await act(async () => {
      removeSecond.click();
    });
    expect(host.querySelectorAll(".shell-prompt-chip")).toHaveLength(1);

    // Idle for 3s folds into the compact pill.
    await act(async () => {
      vi.advanceTimersByTime(PROMPT_FOLD_DELAY_MS);
    });
    expect(pill().dataset.folded).toBe("true");
    expect(pill().dataset.size).toBe("pill");
    expect(PROMPT_FOLDED_SIZE.width).toBe(302);

    // Resting pill shows compact controls (no "Ask the canvas" label) and unfolds on mouseover.
    expect(host.querySelector(".shell-prompt-mode-btn")?.textContent).toBe("Default");
    expect(host.querySelector(".shell-prompt-input")).toBeNull();
    await act(async () => {
      pill().dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(80);
    });
    expect(pill().dataset.folded).toBe("false");
    expect(pill().dataset.size).toBe("compact");
    expect(host.querySelector<HTMLTextAreaElement>(".shell-prompt-input")?.placeholder).toBe(
      "Ask, brainstorm, or describe what to make",
    );

    // Auto-widens to 640px once draft exceeds 72 chars (manual 480px/640px and dock buttons moved out).
    expect(host.querySelector('button[aria-label="Wide width"]')).toBeNull();
    expect(host.querySelector('button[title="Dock prompt on right"]')).toBeNull();
    const input = host.querySelector<HTMLTextAreaElement>(".shell-prompt-input")!;
    const form = host.querySelector<HTMLFormElement>(".shell-prompt-form")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(input, "a".repeat(80));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(pill().dataset.size).toBe("wide");

    // Type a short message and submit -> calls onSubmit with attached chip id, then folds after blur/idle.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(input, "Tidy the Acme Hero card");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(pill().dataset.size).toBe("compact");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(submitted).toEqual([{ body: "Tidy the Acme Hero card", attachedIds: ["itm_1"] }]);
    expect(pill().dataset.folded).toBe("false");

    await act(async () => {
      vi.advanceTimersByTime(PROMPT_FOLD_DELAY_MS);
    });
    expect(pill().dataset.folded).toBe("true");
  });

  it("attaches only non-drawing, non-area items intersecting stageRect when viewport attach is enabled", async () => {
    const submitted: Array<{ body: string; attachedIds: string[] }> = [];
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    useViewportStore.setState({ viewport: { tx: 0, ty: 0, scale: 1 } });
    useUiStore.setState({ mainPanelOpen: true, panelWidth: 360, selectedItemIds: [] });
    const item = (id: string, x: number, y: number, kind?: string) => ({
      id,
      title: id,
      description: "",
      x,
      y,
      width: 120,
      height: 80,
      properties: kind ? { kind } : {},
      versions: [],
      currentVersionId: "",
      createdAt: "2026-12-07T00:00:00.000Z",
      createdBy: actor,
      updatedAt: "2026-12-07T00:00:00.000Z",
      updatedBy: actor,
    });
    useCanvasStore.setState({
      canvas: {
        items: {
          itm_under_dock: item("itm_under_dock", 20, 200),
          itm_visible: item("itm_visible", 520, 220),
          itm_drawing: item("itm_drawing", 540, 240, DRAWING_KIND),
          itm_area: item("itm_area", 500, 180, AREA_KIND),
          itm_offstage: item("itm_offstage", 3000, 220),
        },
        threads: {},
        trash: [],
      } as unknown as NonNullable<ReturnType<typeof useCanvasStore.getState>["canvas"]>,
    });

    await act(async () => {
      root.render(
        h(PromptPill, {
          canvasId: "prj_acme",
          actor,
          initialFolded: false,
          onSubmit: (payload) => {
            submitted.push({ body: payload.body, attachedIds: payload.attachedIds });
          },
        }),
      );
    });

    const eyeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Attach visible items in viewport"]')!;
    await act(async () => eyeBtn.click());
    expect(eyeBtn.getAttribute("aria-pressed")).toBe("true");

    const input = host.querySelector<HTMLTextAreaElement>(".shell-prompt-input")!;
    const form = host.querySelector<HTMLFormElement>(".shell-prompt-form")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(input, "Review visible stage");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(submitted).toEqual([{ body: "Review visible stage", attachedIds: ["itm_visible"] }]);
  });

  it("skips unselected groups, ranks visible items by stage-center proximity, caps at 12, and shows overflow notice", async () => {
    const submitted: Array<{ body: string; attachedIds: string[] }> = [];
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    useViewportStore.setState({ viewport: { tx: 0, ty: 0, scale: 1 } });
    useUiStore.setState({ mainPanelOpen: false, selectedItemIds: [] });
    const make = (id: string, x: number, y: number, kind?: string) => ({
      id,
      title: id,
      description: "",
      x,
      y,
      width: 40,
      height: 40,
      properties: kind ? { kind } : {},
      versions: [],
      currentVersionId: "",
      createdAt: "2026-12-08T00:00:00.000Z",
      createdBy: actor,
      updatedAt: "2026-12-08T00:00:00.000Z",
      updatedBy: actor,
    });
    const items: Record<string, ReturnType<typeof make>> = {
      itm_group: make("itm_group", 580, 380, "group"),
      itm_far_a: make("itm_far_a", 120, 140),
      itm_far_b: make("itm_far_b", 1020, 140),
      itm_far_c: make("itm_far_c", 120, 620),
    };
    for (let i = 0; i < 12; i += 1) {
      items[`itm_near_${i}`] = make(`itm_near_${i}`, 560 + (i % 4) * 20, 360 + Math.floor(i / 4) * 20);
    }
    useCanvasStore.setState({
      canvas: {
        items,
        threads: {},
        trash: [],
      } as unknown as NonNullable<ReturnType<typeof useCanvasStore.getState>["canvas"]>,
    });

    await act(async () => {
      root.render(
        h(PromptPill, {
          canvasId: "prj_acme",
          actor,
          initialFolded: false,
          onSubmit: (payload) => {
            submitted.push({ body: payload.body, attachedIds: payload.attachedIds });
          },
        }),
      );
    });

    const eyeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Attach visible items in viewport"]')!;
    await act(async () => eyeBtn.click());
    expect(host.querySelector(".shell-prompt-notice")?.textContent).toContain("+3 more not attached");

    const input = host.querySelector<HTMLTextAreaElement>(".shell-prompt-input")!;
    const form = host.querySelector<HTMLFormElement>(".shell-prompt-form")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(input, "Focus center");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.attachedIds).toHaveLength(12);
    expect(submitted[0]!.attachedIds).not.toContain("itm_group");
    expect(submitted[0]!.attachedIds).not.toContain("itm_far_a");
    expect(submitted[0]!.attachedIds).not.toContain("itm_far_b");
    expect(submitted[0]!.attachedIds).not.toContain("itm_far_c");
  });
});

describe("AgentDock & usePanelGeometry (OS1 ADR 0256 / ADR 0362 R3)", () => {
  it("anchors opposite a side-docked prompt, toggles agent roster without Notifications drawer, and persists dragged geometry", async () => {
    expect(agentDockSideFor("bottom")).toBe("right");
    expect(agentDockSideFor("left")).toBe("right");
    expect(agentDockSideFor("right")).toBe("left");

    expect(
      clampPanelGeometry(
        { x: -50, y: 2000, width: 100, height: 900 },
        { viewportWidth: 1000, viewportHeight: 700, minWidth: 240, minHeight: 140 },
      ),
    ).toEqual({ x: 12, y: 12, width: 240, height: 676 });

    await act(async () => {
      root.render(
        h(AgentDock, {
          canvasId: "prj_acme",
          actor,
          orientationTitle: "Acme Board",
          promptDock: "right",
          rows: [
            {
              actorId: "usr_bot",
              name: "Acme Bot",
              state: "working",
              primary: { status: "drafting hero" },
              others: [],
              recent: [],
              ask: null,
            } as never,
          ],
        }),
      );
    });

    const dock = host.querySelector<HTMLElement>(".shell-agent-dock")!;
    expect(dock.dataset.side).toBe("left");
    expect(dock.dataset.openSection).toBe("none");

    // Notifications accordion is retired to top-bar NotificationBell (ADR 0362 R3).
    expect(host.querySelector('[aria-label="Notifications"]')).toBeNull();

    // Open Agents accordion.
    const triggers = host.querySelectorAll<HTMLButtonElement>(".shell-agent-dock-trigger");
    expect(triggers).toHaveLength(1);
    await act(async () => {
      triggers[0]!.click();
    });
    expect(dock.dataset.openSection).toBe("agents");
    expect(host.querySelector('[data-section="notifications"]')).toBeNull();
    expect(host.textContent).toContain("Acme Bot");

    // Clicking Agents again collapses back to null.
    await act(async () => {
      triggers[0]!.click();
    });
    expect(dock.dataset.openSection).toBe("none");

    // Pointer-capture drag persists geometry in localStorage.
    const header = host.querySelector<HTMLElement>(".shell-agent-dock-header")!;
    await act(async () => {
      header.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 200, clientY: 100 }));
      window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 260, clientY: 140 }));
      window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 260, clientY: 140 }));
    });
    expect(dock.dataset.customGeometry).toBe("true");
    expect(localStorage.getItem(AGENT_DOCK_GEOMETRY_KEY)).toBeTruthy();

    // Reset restores anchored dock layout.
    const resetBtn = host.querySelector<HTMLButtonElement>(".shell-agent-dock-reset")!;
    await act(async () => {
      resetBtn.click();
    });
    expect(dock.dataset.customGeometry).toBe("false");
    expect(localStorage.getItem(AGENT_DOCK_GEOMETRY_KEY)).toBeNull();
  });

  it("hides itself when idle by default and renders when forceOpen is true (OS1 ADR 0350 Q2)", async () => {
    expect(
      isAgentDockIdle({ rowCount: 0, hasAuthWarning: false, openSection: null }),
    ).toBe(true);

    await act(async () => {
      root.render(
        h(AgentDock, {
          canvasId: "prj_acme",
          actor,
          rows: [],
        }),
      );
    });
    expect(host.querySelector(".shell-agent-dock")).toBeNull();

    await act(async () => {
      root.render(
        h(AgentDock, {
          canvasId: "prj_acme",
          actor,
          rows: [],
          forceOpen: true,
        }),
      );
    });
    expect(host.querySelector(".shell-agent-dock")).toBeTruthy();
  });
});

describe("NotificationBell (OS1 ADR 0362 R3)", () => {
  it("peeks urgent needs-you items for 5s, pauses on hover, keeps routine completions silent, and clears unread on open", async () => {
    vi.useFakeTimers();
    const selected: string[] = [];
    const dismissed: string[] = [];

    await act(async () => {
      root.render(
        h(NotificationBell, {
          notifications: [
            { id: "n_urgent", title: "Acme Bot asked a question", detail: "Approve layout?", kind: "needs-you" },
            { id: "n_done", title: "Export complete", kind: "task-complete" },
          ],
          onSelectNotification: (id) => selected.push(id),
          onDismissNotification: (id) => dismissed.push(id),
        }),
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>(".shell-bell-trigger")!;
    expect(trigger.dataset.unread).toBe("2");

    // Urgent needs-you item peeks immediately.
    const peek = host.querySelector<HTMLElement>(".shell-bell-peek")!;
    expect(peek.dataset.peekId).toBe("n_urgent");

    // Hovering pauses the 5s auto-tuck.
    await act(async () => {
      peek.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(6_000);
    });
    expect(host.querySelector(".shell-bell-peek")).toBeTruthy();

    // Leaving resumes timer and tucks after 5s.
    await act(async () => {
      peek.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(host.querySelector(".shell-bell-peek")).toBeNull();

    // Opening the Bell clears unread badges while keeping rows until dismissed.
    await act(async () => {
      trigger.click();
    });
    expect(trigger.dataset.unread).toBe("0");
    expect(host.querySelectorAll(".shell-bell-row")).toHaveLength(2);

    const dismissBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss Export complete"]')!;
    await act(async () => {
      dismissBtn.click();
    });
    expect(dismissed).toEqual(["n_done"]);
  });
});

describe("SettingsShell", () => {
  it("renders all 5 core nav sections plus module-registered sections and closes on Escape", async () => {
    const unregister = registerSettingsSection({
      id: "acme-module",
      label: "Acme Module",
      render: () => h("p", { className: "acme-mod-settings" }, "Module settings body"),
    });
    const onClose = vi.fn();

    try {
      await act(async () => {
        root.render(
          h(SettingsShell, {
            open: true,
            actor,
            onClose,
          }),
        );
      });

      const navButtons = Array.from(host.querySelectorAll<HTMLButtonElement>(".shell-settings-nav-btn"));
      expect(navButtons.map((b) => b.textContent)).toEqual([
        "Preferences",
        "Appearance",
        "API keys",
        "Connections",
        "Experimental",
        "Acme Module",
      ]);

      // Switch to Appearance: dead Stitch preset buttons stay hidden when no handler is wired; ground motion lives here.
      await act(async () => {
        navButtons[1]!.click();
      });
      expect(host.querySelector('[data-settings-section="appearance"]')).toBeTruthy();
      expect(host.textContent).toContain("Living ground motion");
      expect(host.textContent).not.toContain("Frosted");

      // Switch to module-registered section.
      await act(async () => {
        navButtons[5]!.click();
      });
      expect(host.querySelector(".acme-mod-settings")?.textContent).toBe("Module settings body");

      // Escape closes the modal.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it("filters and auto-navigates via left-rail search, clearing query on Escape before closing (OS1 1d67cfbd)", async () => {
    expect(
      rankSettingsSearch("stickers", [
        { sectionId: "experimental", label: "Stickers", description: "Emoji tray" },
        { sectionId: "preferences", label: "Minimap" },
      ])[0]?.sectionId,
    ).toBe("experimental");

    const onClose = vi.fn();
    await act(async () => {
      root.render(h(SettingsShell, { open: true, actor, onClose }));
    });

    const search = host.querySelector<HTMLInputElement>(".shell-settings-search")!;
    expect(search).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "Stickers");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector('[data-settings-section="experimental"]')).toBeTruthy();

    // First Escape clears search and restores Preferences instead of closing Settings.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector('[data-settings-section="preferences"]')).toBeTruthy();

    // Second Escape closes Settings.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("groups sections under Workspace, Agent, and System and focuses search on / (OS1 18816d65)", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(h(SettingsShell, { open: true, actor, onClose }));
    });
    const groups = Array.from(host.querySelectorAll<HTMLElement>("[data-settings-group]")).map(
      (el) => el.dataset.settingsGroup,
    );
    expect(groups).toEqual(["workspace", "agent", "system"]);

    const search = host.querySelector<HTMLInputElement>(".shell-settings-search")!;
    expect(document.activeElement).not.toBe(search);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
    });
    expect(document.activeElement).toBe(search);
  });
});

describe("Welcome item spec (@isocan/core/welcome)", () => {
  it("builds a concise synthetic Welcome to Open Stitch markdown card and standard item.add op", () => {
    const spec = welcomeItemSpec();
    expect(spec.kind).toBe("document");
    expect(spec.title).toBe("Welcome to Open Stitch");
    expect(spec.mimeType).toBe("text/markdown");
    expect(spec.body).toContain("## Try asking");
    expect(spec.body).toContain("## Canvas gestures");
    expect(spec.width).toBe(480);

    const op = buildWelcomeItemAddOp(spec, { blobHash: "sha256:acme", size: spec.body.length }, {
      itemId: "itm_welcome",
      versionId: "ver_welcome",
    });
    expect(op.type).toBe("item.add");
    expect(op.itemId).toBe("itm_welcome");
    expect(op.title).toBe("Welcome to Open Stitch");
    expect(op.properties).toEqual({ role: "welcome" });
    expect(op.version.blobHash).toBe("sha256:acme");
  });
});
