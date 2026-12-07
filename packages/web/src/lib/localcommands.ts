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

import {
  THEMES,
  findCommand,
  isTheme,
  noThemePatch,
  parseSlashCommand,
  themePatch,
  type Actor,
  type CommandMetadata,
} from "@isocan/core";
import { useUiStore } from "../stores/uiStore.ts";
import { PACK_FOR } from "../stores/uiPrefs.ts";
import { moduleDialog } from "../modules.ts";

/** Optional canvas/actor context passed by composers on an open canvas. */
export interface LocalCommandContext {
  canvasId?: string;
  actor?: Actor;
}

/** Autocomplete metadata for local browser/canvas slash shortcuts. */
export const LOCAL_SLASH_HINTS: ReadonlyArray<{
  command: string;
  label: string;
  description: string;
}> = [
  { command: "/minimap", label: "/minimap", description: "Show or hide the minimap (on/off)" },
  { command: "/undo", label: "/undo", description: "Undo your last action on this canvas" },
  { command: "/redo", label: "/redo", description: "Redo your last undone action" },
  { command: "/theme", label: "/theme", description: "Switch theme (light, dark, or system)" },
  { command: "/ground", label: "/ground", description: "Set canvas background ground (or clear)" },
  { command: "/fit", label: "/fit", description: "Zoom to fit everything on screen" },
  { command: "/history", label: "/history", description: "Open the history timeline" },
  { command: "/hide-ui", label: "/hide-ui", description: "Hide interface bars and panels" },
  { command: "/show-ui", label: "/show-ui", description: "Show interface bars and panels" },
  { command: "/settings", label: "/settings", description: "Open Settings (⌘,)" },
  { command: "/tweak", label: "/tweak", description: "Open live UI Devtools (⌥D)" },
  {
    command: "/open",
    label: "/open",
    description: "Open chat, files, agents, context, personas, trash, reactions, or design",
  },
  { command: "/instructions", label: "/instructions", description: "View or edit INSTRUCTIONS.md" },
  { command: "/chrome", label: "/chrome", description: "Show or hide chrome controls (show all, hide <id>)" },
  { command: "/experiment", label: "/experiment", description: "Toggle an experiment or capability pack" },
  { command: "/explain", label: "/explain", description: "Explain the selected item" },
  { command: "/walk", label: "/walk", description: "Walk the selected item as someone else" },
  { command: "/vary-copy", label: "/vary-copy", description: "Vary copy on the selected screen" },
  { command: "/compare", label: "/compare", description: "Compare copy variations on the selected screen" },
  { command: "/image", label: "/image", description: "Generate an image (enables Media pack if needed)" },
  { command: "/video", label: "/video", description: "Generate a video (enables Media pack if needed)" },
  { command: "/research", label: "/research", description: "Run research (enables Design pack if needed)" },
];

const LAZY_MODULE_DIALOGS: Readonly<Record<string, { experiment: string; dialog: string; label: string }>> = {
  image: { experiment: "pack.media", dialog: "image-generate", label: "Media pack" },
  video: { experiment: "pack.media", dialog: "video-generate", label: "Media pack" },
  research: { experiment: "pack.design", dialog: "research-run", label: "Design & Research pack" },
};

let lazyDialogRequest = 0;

function notify(message: string): void {
  void import("../stores/canvasStore.ts").then((m) => m.flashNotice(message)).catch(() => {});
}

function parseOnOff(token: string): boolean | null {
  if (token === "on" || token === "show" || token === "open" || token === "true" || token === "1") return true;
  if (token === "off" || token === "hide" || token === "close" || token === "false" || token === "0") return false;
  return null;
}

function runIfEditable(work: () => void | Promise<void>): void {
  void import("./capability.ts")
    .then(({ canEditNow }) => {
      if (!canEditNow()) {
        notify("This canvas is read-only — cannot make changes here.");
        return;
      }
      void Promise.resolve(work()).catch((err: unknown) => {
        notify(err instanceof Error ? err.message : String(err));
      });
    })
    .catch(() => {});
}

function openLazyModuleDialog(
  spec: { experiment: string; dialog: string; label: string },
  args: string,
  canvasId: string,
): void {
  const token = ++lazyDialogRequest;
  runIfEditable(() => {
    if (lazyDialogRequest !== token) return;
    const ui = useUiStore.getState();
    if (moduleDialog(spec.dialog)) {
      ui.openModuleDialog(spec.dialog, args);
      return;
    }
    ui.setExperiment(spec.experiment, true);
    notify(`Enabled ${spec.label}…`);
    return Promise.all([import("../modules.ts"), import("../stores/canvasStore.ts")])
      .then(async ([m, cs]) => {
        await m.loadExperiments();
        if (lazyDialogRequest !== token) return;
        const activeId = cs.useCanvasStore?.getState?.().canvasId;
        if (activeId !== undefined && activeId !== null && activeId !== canvasId) return;
        if (m.moduleDialog(spec.dialog)) {
          useUiStore.getState().openModuleDialog(spec.dialog, args);
        } else {
          notify(`Could not load ${spec.label} dialog.`);
        }
      })
      .catch(() => {
        if (lazyDialogRequest === token) notify(`Could not load ${spec.label} dialog.`);
      });
  });
}

/**
 * The commands the app answers itself.
 *
 * Nearly every slash command is a request an agent carries out — that is the
 * whole design, and it is what makes the same request work from a terminal.
 * The exceptions are commands ABOUT the app you are already holding (toggling
 * the minimap, theme, ground, panels, instructions editor, undo/redo, or lazy
 * module dialogs): answering them locally keeps quiet defaults effortless
 * without waiting for an agent.
 *
 * Home-defined commands with the same name always win and post to the thread
 * so a repo/home file can never claim local browser execution.
 */
export function runLocalCommand(
  body: string,
  commands: CommandMetadata[],
  ctx?: LocalCommandContext,
): boolean {
  const parsed = parseSlashCommand(body);
  if (!parsed) return false;
  const command = findCommand(commands, parsed.name);

  // A home command overrides any built-in/local command of the same name.
  if (command?.source === "home") return false;

  /**
   * **A module command that opens a dialog** (proposed: `dialogs`): local
   * here, a skill on the terminal. Honoured only for `source: "module"` — a
   * home command is a file, and a file must not be able to claim a dialog —
   * and only when the dialog it names is actually loaded; otherwise fall
   * through to lazy pack activation (for `/image`, `/video`, `/research`) or
   * post to the thread so an agent carries it out.
   */
  if (command?.source === "module" && command.opens && moduleDialog(command.opens)) {
    useUiStore.getState().openModuleDialog(command.opens, parsed.args);
    return true;
  }

  if (command?.source === "built-in" && command.local) {
    if (command.name === "help") {
      useUiStore.getState().setHelpOpen(true);
      return true;
    }
    if (command.name === "vocabulary") {
      useUiStore.setState({ vocabularyOpen: true });
      return true;
    }
  }

  const name = parsed.name.toLowerCase();
  const arg = parsed.args.trim();
  const parts = arg ? arg.split(/\s+/) : [];
  const first = parts[0]?.toLowerCase() ?? "";
  const ui = useUiStore.getState();

  const lazySpec = LAZY_MODULE_DIALOGS[name];
  if (lazySpec) {
    if (!ctx?.canvasId) return false;
    openLazyModuleDialog(lazySpec, parsed.args, ctx.canvasId);
    return true;
  }

  switch (name) {
    case "minimap": {
      const explicit = parseOnOff(first);
      const next = explicit ?? !ui.minimapOpen;
      ui.setMinimapOpen(next);
      notify(next ? "Minimap shown" : "Minimap hidden");
      return true;
    }
    case "fit": {
      void import("./zoomactions.ts").then((m) => {
        if (first === "selection" || first === "sel") m.zoomToSelection();
        else if (first === "100" || first === "actual") m.zoomTo100();
        else m.zoomToFit();
      });
      return true;
    }
    case "history": {
      const explicit = parseOnOff(first);
      const next = explicit ?? !ui.historyOpen;
      ui.setHistoryOpen(next);
      return true;
    }
    case "hide-ui": {
      if (!ui.uiHidden) ui.toggleUiHidden();
      notify("Interface hidden — ⌘\\ or /show-ui brings it back");
      return true;
    }
    case "show-ui": {
      if (ui.uiHidden) ui.toggleUiHidden();
      notify("Interface shown");
      return true;
    }
    case "settings": {
      ui.setSettingsOpen(true);
      return true;
    }
    case "tweak": {
      void import("./uitweaks.ts").then((m) => m.openUiDevtools());
      return true;
    }
    case "theme": {
      void import("./theme.ts").then(({ useTheme }) => {
        const current = useTheme.getState();
        const next =
          first === "light" || first === "dark" || first === "system"
            ? first
            : current.resolved === "dark"
              ? "light"
              : "dark";
        current.setPref(next);
        notify(`Theme: ${next}`);
      });
      return true;
    }
    case "undo": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const { canvasId, actor } = ctx;
      runIfEditable(async () => {
        const { undo } = await import("./api.ts");
        await undo(canvasId, actor);
        notify("Undid last action");
      });
      return true;
    }
    case "redo": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const { canvasId, actor } = ctx;
      runIfEditable(async () => {
        const { redo } = await import("./api.ts");
        await redo(canvasId, actor);
        notify("Redid action");
      });
      return true;
    }
    case "ground": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const { canvasId, actor } = ctx;
      if (!first) {
        notify(`Grounds: ${THEMES.join(", ")}, or clear`);
        return true;
      }
      if (first === "clear" || first === "none" || first === "off") {
        runIfEditable(async () => {
          const { sendEchoed } = await import("../stores/canvasStore.ts");
          await sendEchoed(canvasId, actor, { type: "project.update", patch: noThemePatch() });
          notify("Background cleared");
        });
        return true;
      }
      if (!isTheme(first)) {
        notify(`Unknown ground "${first}". Try: ${THEMES.join(", ")}, or clear`);
        return true;
      }
      runIfEditable(async () => {
        const { sendEchoed } = await import("../stores/canvasStore.ts");
        await sendEchoed(canvasId, actor, { type: "project.update", patch: themePatch(first) });
        notify(`Background: ${first}`);
      });
      return true;
    }
    case "instructions": {
      if (!ctx?.canvasId) return false;
      const canvasId = ctx.canvasId;
      void Promise.all([
        import("./panels.ts"),
        import("../components/CanvasInstructionsEditor.tsx"),
      ])
        .then(([{ openPanel }, { openInstructionsEditor }]) => {
          openPanel(canvasId, "context");
          openInstructionsEditor(canvasId);
        })
        .catch(() => {});
      return true;
    }
    case "open": {
      if (!ctx?.canvasId) return false;
      const canvasId = ctx.canvasId;
      if (first === "chat" || first === "main" || first === "files" || first === "agents" || first === "context" || first === "personas") {
        const target = first === "chat" ? "main" : first;
        void import("./panels.ts").then(({ openPanel }) => openPanel(canvasId, target));
        return true;
      }
      if (first === "trash") {
        ui.setTrashOpen(true);
        return true;
      }
      if (first === "reactions" || first === "marks") {
        void import("./reactionbar.ts").then(({ openReactionBar }) => openReactionBar(canvasId, true));
        return true;
      }
      if (first === "design" || first === "design-systems") {
        ui.setDesignSystemsTarget(
          ui.selectedItemIds.length === 1
            ? { kind: "item", itemId: ui.selectedItemIds[0]! }
            : ui.activeGroupId
              ? { kind: "group", groupId: ui.activeGroupId }
              : { kind: "canvas" },
        );
        return true;
      }
      if (first === "history") {
        ui.setHistoryOpen(true);
        return true;
      }
      if (first === "settings") {
        ui.setSettingsOpen(true);
        return true;
      }
      notify("Try: /open chat | files | agents | context | personas | trash | reactions | design");
      return true;
    }
    case "chrome": {
      const target = parts[1]?.toLowerCase() ?? "";
      void import("./hideable.ts").then(({ HIDEABLE, hideChrome, showAllChrome, showChrome }) => {
        const ids = HIDEABLE.map((e) => e.id);
        if (first === "show" && (!target || target === "all")) {
          showAllChrome();
          notify("All hidden controls shown");
          return;
        }
        if ((first === "show" || first === "hide") && ids.includes(target)) {
          if (first === "show") showChrome(target);
          else hideChrome(target);
          notify(`${first === "show" ? "Shown" : "Hidden"}: ${target}`);
          return;
        }
        notify(`Controls: ${ids.join(", ")}. Try /chrome show all or /chrome hide zoom.undo`);
      });
      return true;
    }
    case "experiment": {
      const id = parts[0] ?? "";
      if (!id) {
        notify("Usage: /experiment <id> [on|off]");
        return true;
      }
      const modeToken = (parts[1] ?? "").toLowerCase();
      const explicit = modeToken ? parseOnOff(modeToken) : null;
      if (modeToken && explicit === null) {
        notify(`Invalid value "${parts[1]}" — use on or off.`);
        return true;
      }
      void import("./experiments.ts")
        .then(({ EXPERIMENTS }) => {
          const mappedPack = Object.hasOwn(PACK_FOR, id) ? PACK_FOR[id] : undefined;
          const targetId = mappedPack ?? id;
          const valid = EXPERIMENTS.some((e) => e.id === targetId);
          if (!valid) {
            notify(`Unknown experiment "${id}". Valid: ${EXPERIMENTS.map((e) => e.id).join(", ")}`);
            return;
          }
          const current = useUiStore.getState();
          const next = explicit ?? !current.experiments.includes(targetId);
          current.setExperiment(targetId, next);
          if (next) {
            for (const child of EXPERIMENTS) {
              if (child.under === targetId && child.withParent) current.setExperiment(child.id, true);
            }
          }
          void import("../modules.ts").then((m) => m.loadExperiments()).catch(() => {});
          const label = mappedPack ? `${targetId} (covers ${id})` : targetId;
          notify(`Experiment ${label}: ${next ? "on" : "off"}`);
        })
        .catch(() => {});
      return true;
    }
    case "explain": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const itemId = ui.selectedItemIds.length === 1 ? ui.selectedItemIds[0] : null;
      if (!itemId) {
        notify("Select one item first to run /explain.");
        return true;
      }
      const { canvasId, actor } = ctx;
      void import("./itemactions.ts").then((m) => m.explainItem(canvasId, actor, itemId));
      return true;
    }
    case "walk": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const itemId = ui.selectedItemIds.length === 1 ? ui.selectedItemIds[0] : null;
      if (!itemId) {
        notify("Select one item first to run /walk.");
        return true;
      }
      const { canvasId, actor } = ctx;
      void import("./itemactions.ts").then((m) => m.walkItem(canvasId, actor, itemId));
      return true;
    }
    case "vary-copy": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const itemId = ui.selectedItemIds.length === 1 ? ui.selectedItemIds[0] : null;
      if (!itemId) {
        notify("Select one HTML screen first to run /vary-copy.");
        return true;
      }
      const { canvasId, actor } = ctx;
      runIfEditable(async () => {
        const m = await import("../components/VaryCopy.tsx");
        m.openVaryCopy({ canvasId, actor, itemId });
      });
      return true;
    }
    case "compare": {
      if (!ctx?.canvasId || !ctx.actor) return false;
      const itemId = ui.selectedItemIds.length === 1 ? ui.selectedItemIds[0] : null;
      if (!itemId) {
        notify("Select one HTML screen first to run /compare.");
        return true;
      }
      const { canvasId, actor } = ctx;
      void import("../components/VaryCopy.tsx").then((m) =>
        m.openCopyCompare({ canvasId, actor, itemId }),
      );
      return true;
    }
    default:
      return false;
  }
}
