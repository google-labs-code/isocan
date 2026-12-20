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

import { afterEach, describe, expect, it } from "vitest";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChatHandle } from "../src/components/ChatHandle.tsx";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * **The docked Chat's handle finds a header that arrives late** (#2887). The
 * docked panel is lazy, so a Chat opened after the canvas has loaded draws its
 * header after the handle has looked for it. The handle must still attach its
 * Move to bottom and full-screen buttons once the header shows up.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  useUiStore.setState({ mainPanelOpen: false });
  useCanvasStore.setState({ canvas: null });
});

function mountHandle(): void {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(h(ChatHandle, { canvasId: "prj_acme" })));
}

function drawPanel(): HTMLElement {
  const panel = document.body.appendChild(document.createElement("div"));
  panel.className = "main-panel";
  const head = panel.appendChild(document.createElement("header"));
  head.className = "panel-head";
  return head;
}

type Loaded = NonNullable<ReturnType<typeof useCanvasStore.getState>["canvas"]>;
const loaded = { id: "prj_acme", title: "Acme board" } as unknown as Loaded;

describe("ChatHandle", () => {
  it("attaches to a header that is already drawn", () => {
    const head = drawPanel();
    useCanvasStore.setState({ canvas: loaded });
    useUiStore.setState({ mainPanelOpen: true });
    mountHandle();
    expect(head.querySelector('[aria-label="Move the Chat to the bottom"]')).not.toBeNull();
    expect(head.querySelector('[aria-label="Open full-screen chat"]')).not.toBeNull();
  });

  it("attaches once the lazy header arrives after the Chat opens", async () => {
    useCanvasStore.setState({ canvas: loaded });
    mountHandle();
    act(() => useUiStore.setState({ mainPanelOpen: true }));
    expect(document.querySelector(".chat-move")).toBeNull();

    const head = drawPanel();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(head.querySelector('[aria-label="Move the Chat to the bottom"]')).not.toBeNull();
    expect(head.querySelector('[aria-label="Open full-screen chat"]')).not.toBeNull();
  });

  it("lets go of the header when the Chat closes", async () => {
    const head = drawPanel();
    useCanvasStore.setState({ canvas: loaded });
    useUiStore.setState({ mainPanelOpen: true });
    mountHandle();
    expect(head.querySelector(".chat-move")).not.toBeNull();
    act(() => useUiStore.setState({ mainPanelOpen: false }));
    expect(head.querySelector(".chat-move")).toBeNull();
  });
});
