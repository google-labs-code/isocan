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
import type { CommandMetadata } from "@isocan/core";

const fetchCommands = vi.hoisted(() => vi.fn<() => Promise<CommandMetadata[]>>());
vi.mock("../src/lib/api.ts", () => ({ fetchCommands }));

import { useCommands } from "../src/lib/commands.ts";
import { useCanvasStore } from "../src/stores/canvasStore.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useCommands request deduplication", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fetchCommands.mockReset();
    useCanvasStore.setState({ commands: null });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shares a single in-flight fetchCommands call across concurrent consumers", async () => {
    let resolve!: (value: CommandMetadata[]) => void;
    fetchCommands.mockImplementation(
      () =>
        new Promise<CommandMetadata[]>((r) => {
          resolve = r;
        }),
    );

    function Consumer({ id }: { id: string }) {
      const list = useCommands();
      return h("span", { "data-id": id }, list.length);
    }

    await act(async () => {
      root.render(h("div", null, h(Consumer, { id: "a" }), h(Consumer, { id: "b" })));
    });
    expect(fetchCommands).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve([{ name: "tidy", description: "Tidy the Acme board", usage: "[items]", source: "built-in" }]);
    });
    expect(useCanvasStore.getState().commands).toHaveLength(1);
  });
});
