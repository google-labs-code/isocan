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

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor, Canvas } from "@isocan/core";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  shareToggleClicked: vi.fn(),
  identityClicked: vi.fn(),
  agentClicked: vi.fn(),
}));

vi.mock("../src/components/ShareDialog.tsx", () => ({
  ShareDialog: () =>
    h(
      "div",
      { className: "share-menu" },
      h(
        "button",
        {
          type: "button",
          className: "share-link-row",
          onClick: () => mocks.shareToggleClicked(),
        },
        "Anyone with the link",
      ),
    ),
}));

vi.mock("../src/components/IdentityMenu.tsx", () => ({
  IdentityMenu: () =>
    h(
      "div",
      { className: "identity-menu" },
      h("button", { type: "button", onClick: () => mocks.identityClicked() }, "Rename"),
    ),
}));

vi.mock("../src/components/AgentInviteMenu.tsx", () => ({
  AgentInviteMenu: () =>
    h(
      "div",
      { className: "agent-invite-menu" },
      h("button", { type: "button", onClick: () => mocks.agentClicked() }, "Invite agent"),
    ),
}));

vi.mock("../src/components/Presence.tsx", () => ({
  Presence: () => h("div", { className: "presence" }),
}));

vi.mock("../src/components/ArrivalToasts.tsx", () => ({
  default: () => null,
  ArrivalToasts: () => null,
}));

import { CanvasPresence, ShareButton } from "../src/components/CanvasCrumb.tsx";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";

const actor: Actor = { id: "usr_owner", name: "Acme Owner" };
const canvasRecord: Canvas = {
  id: "prj_deck",
  title: "Acme Deck",
  description: "",
  properties: {},
  createdAt: "2026-12-09T00:00:00Z",
  updatedAt: "2026-12-09T00:00:00Z",
  createdBy: actor,
  updatedBy: actor,
};

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function pressAndClick(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    el.click();
  });
}

describe("FocusHeader vs Toolbar popover ownership", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.shareToggleClicked.mockReset();
    mocks.identityClicked.mockReset();
    mocks.agentClicked.mockReset();
    useCanvasStore.setState({ record: canvasRecord, connection: "live" });
    useUiStore.setState({
      shareOpen: false,
      identityOpen: false,
      agentInviteOpen: false,
      focusHeaderCount: 0,
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    useUiStore.setState({
      shareOpen: false,
      identityOpen: false,
      agentInviteOpen: false,
      focusHeaderCount: 0,
    });
  });

  it("keeps Share, Identity, and AgentInvite popovers open on pointerdown->click in FocusHeader while Toolbar is still mounted behind it", async () => {
    const release = useUiStore.getState().mountFocusHeader();
    try {
      await act(async () => {
        root.render(
          h(
            "div",
            null,
            h(
              "div",
              { className: "toolbar-wrap" },
              h(ShareButton, { actor, surface: "toolbar" }),
              h(CanvasPresence, { actor, onIdentity: () => {}, surface: "toolbar" }),
            ),
            h(
              "div",
              { className: "focus-wrap" },
              h(ShareButton, { actor, surface: "focus" }),
              h(CanvasPresence, { actor, onIdentity: () => {}, surface: "focus" }),
            ),
          ),
        );
      });

      const toolbarWrap = host.querySelector(".toolbar-wrap")!;
      const focusWrap = host.querySelector(".focus-wrap")!;

      // Open Share from FocusHeader: ONLY FocusHeader mounts the popover.
      const focusShareBtn = focusWrap.querySelector<HTMLButtonElement>(".share-pill")!;
      await pressAndClick(focusShareBtn);
      await flush();

      expect(toolbarWrap.querySelector(".share-popover")).toBeNull();
      expect(focusWrap.querySelector(".share-popover")).not.toBeNull();

      // Clicking "Anyone with the link" inside FocusHeader's Share popover must NOT dismiss it.
      const toggleBtn = focusWrap.querySelector<HTMLButtonElement>(".share-link-row")!;
      await pressAndClick(toggleBtn);
      expect(mocks.shareToggleClicked).toHaveBeenCalledTimes(1);
      expect(useUiStore.getState().shareOpen).toBe(true);
      expect(focusWrap.querySelector(".share-popover")).not.toBeNull();

      // Clicking outside DOES dismiss it.
      await act(async () => {
        document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      });
      expect(useUiStore.getState().shareOpen).toBe(false);

      // Same ownership guarantee for IdentityMenu.
      await act(async () => {
        useUiStore.getState().setIdentityOpen(true);
      });
      await flush();
      expect(toolbarWrap.querySelector(".identity-popover")).toBeNull();
      const renameBtn = focusWrap.querySelector<HTMLButtonElement>(".identity-menu button")!;
      await pressAndClick(renameBtn);
      expect(mocks.identityClicked).toHaveBeenCalledTimes(1);
      expect(useUiStore.getState().identityOpen).toBe(true);

      // Same ownership guarantee for AgentInviteMenu.
      await act(async () => {
        useUiStore.getState().setAgentInviteOpen(true);
      });
      await flush();
      expect(toolbarWrap.querySelector(".agent-invite-popover")).toBeNull();
      const agentBtn = focusWrap.querySelector<HTMLButtonElement>(".agent-invite-menu button")!;
      await pressAndClick(agentBtn);
      expect(mocks.agentClicked).toHaveBeenCalledTimes(1);
      expect(useUiStore.getState().agentInviteOpen).toBe(true);
    } finally {
      await act(async () => {
        release();
      });
    }

    // After FocusHeader unmounts, Toolbar resumes popover ownership cleanly.
    expect(useUiStore.getState().focusHeaderCount).toBe(0);
    await act(async () => {
      root.render(
        h(
          "div",
          { className: "toolbar-wrap" },
          h(ShareButton, { actor, surface: "toolbar" }),
        ),
      );
      useUiStore.getState().setShareOpen(true);
    });
    await flush();
    expect(host.querySelector(".toolbar-wrap .share-popover")).not.toBeNull();
  });

  it("resets white-space: normal on popovers inside .focus-header-right and keeps FullScreen chrome awake while a popover is open", () => {
    const stylesCss = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const focusCss = readFileSync(resolve(import.meta.dirname, "../src/components/focus.css"), "utf8");
    const fullScreenTsx = readFileSync(resolve(import.meta.dirname, "../src/components/FullScreen.tsx"), "utf8");

    expect(stylesCss).toMatch(/\.identity-popover\s*\{[\s\S]*?white-space:\s*normal;/);
    expect(focusCss).toMatch(/\.focus-header-right\s+\.identity-popover\s*\{[\s\S]*?white-space:\s*normal;/);
    expect(fullScreenTsx).toContain('document.querySelector(".fs-bar .identity-popover")');
  });
});
