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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_COMMAND_CATALOGUE, mergeCommands, type CommandMetadata } from "@isocan/core";

const dispatch = vi.hoisted(() => ({
  minimapOpen: false,
  historyOpen: false,
  uiHidden: false,
  experiments: [] as string[],
  selectedItemIds: [] as string[],
  activeGroupId: null as string | null,
  setHelpOpen: vi.fn(),
  setMinimapOpen: vi.fn(),
  setHistoryOpen: vi.fn(),
  setSettingsOpen: vi.fn(),
  setTrashOpen: vi.fn(),
  setDesignSystemsTarget: vi.fn(),
  setExperiment: vi.fn(),
  toggleUiHidden: vi.fn(),
  openModuleDialog: vi.fn(),
  moduleDialog: vi.fn(),
  loadExperiments: vi.fn().mockResolvedValue(undefined),
  setState: vi.fn(),
  flashNotice: vi.fn(),
  canEdit: true,
}));
vi.mock("../src/stores/uiStore.ts", () => ({ useUiStore: { getState: () => dispatch, setState: dispatch.setState } }));
vi.mock("../src/stores/canvasStore.ts", () => ({ flashNotice: dispatch.flashNotice, sendEchoed: vi.fn() }));
vi.mock("../src/lib/capability.ts", () => ({ canEditNow: () => dispatch.canEdit }));
vi.mock("../src/modules.ts", () => ({ moduleDialog: dispatch.moduleDialog, loadExperiments: dispatch.loadExperiments }));
import { runLocalCommand } from "../src/lib/localcommands.ts";

beforeEach(() => {
  vi.clearAllMocks();
  dispatch.minimapOpen = false;
  dispatch.historyOpen = false;
  dispatch.uiHidden = false;
  dispatch.experiments = [];
  dispatch.selectedItemIds = [];
  dispatch.activeGroupId = null;
  dispatch.canEdit = true;
  dispatch.moduleDialog.mockReturnValue(null);
});

describe("local dispatch needs metadata, never agent instruction bodies", () => {
  it("opens built-in help with the synchronous offline catalogue", () => {
    expect(runLocalCommand("/help keyboard", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    expect(dispatch.setHelpOpen).toHaveBeenCalledWith(true);
    expect(runLocalCommand("/format grid", [...DEFAULT_COMMAND_CATALOGUE])).toBe(false);
  });

  it("opens your vocabulary where it is typed, asking no agent (proactive-agent phase 10)", () => {
    expect(runLocalCommand("/vocabulary", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    expect(dispatch.setState).toHaveBeenCalledWith({ vocabularyOpen: true });
  });

  it("does not run a home's shadowing help locally even if it claims local or opens", () => {
    const home: CommandMetadata = { name: "help", description: "Acme help", usage: "", source: "home", local: true, opens: "acme-dialog" };
    dispatch.moduleDialog.mockReturnValue({});
    expect(runLocalCommand("/help", mergeCommands<CommandMetadata>(DEFAULT_COMMAND_CATALOGUE, [home]))).toBe(false);
    expect(dispatch.setHelpOpen).not.toHaveBeenCalled();
    expect(dispatch.openModuleDialog).not.toHaveBeenCalled();
  });

  it("dispatches a registered module's alias and arguments only when its dialog exists", () => {
    const module: CommandMetadata = { name: "acme-panel", aka: ["acme-old"], description: "Acme panel", usage: "[topic]", source: "module", opens: "acme-dialog" };
    expect(runLocalCommand("/acme-old receiving", [module])).toBe(false);
    dispatch.moduleDialog.mockReturnValue({});
    expect(runLocalCommand("/acme-old receiving", [module])).toBe(true);
    expect(dispatch.moduleDialog).toHaveBeenLastCalledWith("acme-dialog");
    expect(dispatch.openModuleDialog).toHaveBeenCalledWith("acme-dialog", "receiving");
  });

  it("handles local UI slash shortcuts and lets home commands shadow them", async () => {
    expect(runLocalCommand("/minimap on", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    expect(dispatch.setMinimapOpen).toHaveBeenCalledWith(true);

    expect(runLocalCommand("/hide-ui", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    expect(dispatch.toggleUiHidden).toHaveBeenCalledTimes(1);

    expect(runLocalCommand("/settings", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    expect(dispatch.setSettingsOpen).toHaveBeenCalledWith(true);

    expect(runLocalCommand("/experiment pack.media on", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    await vi.waitFor(() => expect(dispatch.setExperiment).toHaveBeenCalledWith("pack.media", true));

    dispatch.setExperiment.mockClear();
    dispatch.flashNotice.mockClear();
    expect(runLocalCommand("/experiment bogus.typo on", [...DEFAULT_COMMAND_CATALOGUE])).toBe(true);
    await vi.waitFor(() => expect(dispatch.flashNotice).toHaveBeenCalledWith(expect.stringMatching(/Unknown experiment/i)));
    expect(dispatch.setExperiment).not.toHaveBeenCalled();

    const homeShadow: CommandMetadata = { name: "minimap", description: "Custom", usage: "", source: "home" };
    expect(runLocalCommand("/minimap on", [homeShadow])).toBe(false);
  });

  it("requires canvas context for /undo and notices on read-only canvases", async () => {
    expect(runLocalCommand("/undo", [...DEFAULT_COMMAND_CATALOGUE])).toBe(false);
    dispatch.canEdit = false;
    expect(
      runLocalCommand("/undo", [...DEFAULT_COMMAND_CATALOGUE], {
        canvasId: "prj_1",
        actor: { id: "usr_1", name: "Acme" },
      }),
    ).toBe(true);
    await vi.waitFor(() => expect(dispatch.flashNotice).toHaveBeenCalledWith(expect.stringMatching(/read-only/i)));
  });

  it("lazily activates pack.media when /image is typed on an editable canvas", async () => {
    expect(runLocalCommand("/image a sunset", [...DEFAULT_COMMAND_CATALOGUE])).toBe(false);
    expect(
      runLocalCommand("/image a sunset", [...DEFAULT_COMMAND_CATALOGUE], {
        canvasId: "prj_1",
        actor: { id: "usr_1", name: "Acme" },
      }),
    ).toBe(true);
    await vi.waitFor(() => expect(dispatch.loadExperiments).toHaveBeenCalledTimes(1));
    expect(dispatch.setExperiment).toHaveBeenCalledWith("pack.media", true);
  });
});
