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

import "./PromptPill.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { isArea, isDrawingItem, type Actor } from "@isocan/core";
import { describeGcertStatus, type GcertStatusInput } from "@isocan/core/failures";
import { useCommands } from "../../lib/commands.ts";
import { useDismissOnOutside } from "../../lib/dismiss.ts";
import { LOCAL_SLASH_HINTS, runLocalCommand } from "../../lib/localcommands.ts";
import { postToMain } from "../../lib/mainthread.ts";
import { chatHiddenNow, openPanel } from "../../lib/panels.ts";
import { stageRect } from "../../lib/stage.ts";
import { loadExperiments, modules } from "../../modules.ts";
import { useShallow } from "zustand/react/shallow";
import { useCanvasStore } from "../../stores/canvasStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { useViewportStore } from "../../stores/viewportStore.ts";
import { ChatGlyph } from "../Glyphs.tsx";
import {
  usePromptDockPreference,
  type PromptDock,
} from "./usePanelGeometry.ts";

const ModuleComposerControls = lazy(() =>
  import("../ModuleComposer.tsx").then((m) => ({ default: m.ModuleComposerControls })),
);

/** Fold delay constant kept for shell timing compatibility (OS1 ADR 0214). */
export const PROMPT_FOLD_DELAY_MS = 3_000;

/** Compact pill dimensions when folded (OS1 ADR 0214 + `1ac79e35` 302px floor). */
export const PROMPT_FOLDED_SIZE = { width: 302, height: 42 } as const;

/** Expanded card width tiers in pixels (OS1 ADR 0214). */
export const PROMPT_EXPANDED_WIDTHS = { compact: 480, wide: 640 } as const;

/** Default OS1 placeholder revealed when the compact pill unfolds on hover or focus. */
const DEFAULT_PLACEHOLDER = "Ask, brainstorm, or describe what to make";

export interface PromptSelectionChip {
  id: string;
  title: string;
}

export interface PromptSlashCommand {
  readonly command: string;
  readonly label: string;
  readonly description: string;
  /** True when the command targets a local workstation session and must fail closed on shared canvases (OS1 `b6581fd9`). */
  readonly localOnly?: boolean;
}

const LOCAL_ONLY_COMMANDS = new Set(["/review-agent"]);

const SHELL_EXTRA_COMMANDS: readonly PromptSlashCommand[] = [
  { command: "/learn", label: "/learn", description: "Teach the canvas instructions a preference or rule" },
  { command: "/plan", label: "/plan", description: "Draft a structured plan before editing" },
  { command: "/goal", label: "/goal", description: "Run a multi-step goal on this canvas" },
  { command: "/review-agent", label: "/review-agent", description: "Review local workstation changes", localOnly: true },
];

const MODE_PRESETS: ReadonlyArray<{ id: string | null; label: string; hint: string }> = [
  { id: null, label: "Default", hint: "General ask, brainstorm, or make" },
  { id: "/plan", label: "Plan", hint: "Draft a structured plan first" },
  { id: "/goal", label: "Goal", hint: "Run a multi-step goal on this canvas" },
  { id: "/learn", label: "Learn", hint: "Update canvas instructions with a rule" },
];

/** Parse a leading `/command` from plain or pasted prompt text (OS1 `a43bfc1a`). */
export function parseLeadingSlashCommand(raw: string): { command: string | null; rest: string } {
  const match = /^(\/[a-z][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(raw.trim());
  if (!match) return { command: null, rest: raw };
  return { command: match[1]!.toLowerCase(), rest: (match[2] ?? "").trim() };
}

export interface PromptPillProps {
  canvasId: string;
  actor: Actor;
  /** Initial folded state (defaults to false in isolated tests; true on CanvasPage). */
  initialFolded?: boolean;
  /** Optional dock override for isolated tests; otherwise reads/writes localStorage. */
  initialDock?: PromptDock;
  /** Optional selection chip override (defaults to `useUiStore` selection + canvas item titles). */
  selectedItems?: readonly PromptSelectionChip[];
  /** True when the canvas is shared with other people: local-only slash commands fail closed (OS1 `b6581fd9`). */
  sharedCanvas?: boolean;
  /** Optional submit override (defaults to `postToMain`). Returning `false` preserves the active draft/token. */
  onSubmit?: (payload: { body: string; attachedIds: string[]; slashCommand?: string }) => Promise<unknown> | unknown;
  /** Optional corp-auth (`gcert`) health for proactive `<2h` warnings and offline recovery popover (OS1 `fa11a206`). */
  gcertStatus?: GcertStatusInput;
  /** Callback triggered by "Check connection" inside the offline/gcert recovery popover. */
  onCheckConnection?: () => void;
  placeholder?: string;
}

const PLUS_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M8 3.2v9.6M3.2 8h9.6" />
  </svg>
);

const GRID_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <rect x="2.5" y="2.5" width="4.4" height="4.4" rx="0.9" />
    <rect x="9.1" y="2.5" width="4.4" height="4.4" rx="0.9" />
    <rect x="2.5" y="9.1" width="4.4" height="4.4" rx="0.9" />
    <rect x="9.1" y="9.1" width="4.4" height="4.4" rx="0.9" />
  </svg>
);

const EYE_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1.8 8s2.3-3.8 6.2-3.8S14.2 8 14.2 8s-2.3 3.8-6.2 3.8S1.8 8 1.8 8Z" />
    <circle cx="8" cy="8" r="1.7" />
  </svg>
);

const WAVE_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <path d="M2.5 6.8v2.4M5.2 4.8v6.4M8 3v10M10.8 4.8v6.4M13.5 6.8v2.4" />
  </svg>
);

const SEND_ARROW = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 12.2V3.8M4.5 7.2 8 3.7l3.5 3.5" />
  </svg>
);

/**
 * OS1-aligned compact bottom prompt pill:
 * - at rest (`data-folded="true"`), displays compact controls (`+`, `Default`, blocks, chat, vision, live voice, mic, `↑`)
 * - on mouseover, tap, or focus, unfolds upward to reveal `"Ask, brainstorm, or describe what to make"`
 * - keeps `ModuleComposerControls` at one stable render site so live voice never remounts
 * - auto-widens between 480px and 640px based on draft length and selection chips
 */
export function PromptPill({
  canvasId,
  actor,
  initialFolded = false,
  initialDock,
  selectedItems,
  sharedCanvas = false,
  onSubmit,
  gcertStatus,
  onCheckConnection,
  placeholder = DEFAULT_PLACEHOLDER,
}: PromptPillProps) {
  const formId = useId();
  const [dock] = usePromptDockPreference(initialDock);
  const [folded, setFolded] = useState(initialFolded);
  const [hovered, setHovered] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [shareView, setShareView] = useState(false);
  const [body, setBody] = useState("");
  const [activeSlash, setActiveSlash] = useState<string | null>(null);
  const [slashNotice, setSlashNotice] = useState<string | null>(null);
  const [authRecoveryOpen, setAuthRecoveryOpen] = useState(false);
  const [authCopied, setAuthCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [composerHolder, setComposerHolder] = useState<string | null>(null);
  const [enablingVoice, setEnablingVoice] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const voiceHostRef = useRef<HTMLDivElement>(null);
  const autoStartVoiceRef = useRef(false);
  const foldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modeRef = useDismissOnOutside<HTMLDivElement>(modeOpen, () => setModeOpen(false));

  const selectedIds = useUiStore((s) => s.selectedItemIds);
  const selectedTitles = useCanvasStore(
    useShallow((s) =>
      selectedItems || selectedIds.length === 0
        ? []
        : selectedIds.map((id) => s.canvas?.items[id]?.title?.trim() || id),
    ),
  );
  const modulesGeneration = useUiStore((s) => s.modulesGeneration);
  const experiments = useUiStore((s) => s.experiments);
  const composerOffered = useMemo(
    () =>
      modules()
        .filter((m) => (m.composer ?? []).length > 0)
        .map((m) => m.core.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [modulesGeneration, experiments],
  );
  const voiceActive = composerHolder !== null;

  useEffect(() => {
    if (composerHolder !== null && !composerOffered.includes(composerHolder)) {
      setComposerHolder(null);
    }
  }, [composerHolder, composerOffered]);

  const chips = useMemo<PromptSelectionChip[]>(() => {
    const base =
      selectedItems ??
      selectedIds.map((id, idx) => ({
        id,
        title: selectedTitles[idx] ?? id,
      }));
    if (dismissedIds.length === 0) return [...base];
    const hidden = new Set(dismissedIds);
    return base.filter((chip) => !hidden.has(chip.id));
  }, [selectedItems, selectedIds, selectedTitles, dismissedIds]);

  const selectionKey = (selectedItems ? selectedItems.map((c) => c.id) : selectedIds).join(",");
  useEffect(() => {
    setDismissedIds([]);
  }, [selectionKey]);

  useEffect(() => {
    setActiveSlash(null);
    setSlashNotice(null);
    setModeOpen(false);
  }, [canvasId, sharedCanvas]);

  const canonicalCommands = useCommands();

  const availableSlashCommands = useMemo<PromptSlashCommand[]>(() => {
    const seen = new Set<string>();
    const merged: PromptSlashCommand[] = [];
    for (const cmd of canonicalCommands) {
      const token = `/${cmd.name}`;
      if (seen.has(token)) continue;
      seen.add(token);
      merged.push({
        command: token,
        label: token,
        description: cmd.description,
        ...(LOCAL_ONLY_COMMANDS.has(token) ? { localOnly: true } : {}),
      });
    }
    for (const extra of SHELL_EXTRA_COMMANDS) {
      if (seen.has(extra.command)) continue;
      seen.add(extra.command);
      merged.push(extra);
    }
    for (const local of LOCAL_SLASH_HINTS) {
      if (seen.has(local.command)) continue;
      seen.add(local.command);
      merged.push(local);
    }
    return merged.filter((c) => !(sharedCanvas && c.localOnly));
  }, [canonicalCommands, sharedCanvas]);

  const slashSuggestions = useMemo(() => {
    if (activeSlash || !body.startsWith("/") || /\s/.test(body)) return [];
    const prefix = body.toLowerCase();
    return availableSlashCommands.filter((c) => c.command.startsWith(prefix));
  }, [activeSlash, body, availableSlashCommands]);

  const clearTimers = useCallback(() => {
    if (foldTimer.current !== null) {
      clearTimeout(foldTimer.current);
      foldTimer.current = null;
    }
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }, []);

  const scheduleFold = useCallback(() => {
    if (foldTimer.current !== null) clearTimeout(foldTimer.current);
    foldTimer.current = setTimeout(() => {
      foldTimer.current = null;
      setFolded(true);
    }, 180);
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  // Fold once unhovered, unfocused, no menu open, and draft is empty.
  useEffect(() => {
    if (folded || voiceActive || enablingVoice) {
      if (foldTimer.current !== null) {
        clearTimeout(foldTimer.current);
        foldTimer.current = null;
      }
      return;
    }
    if (!focused && !hovered && !modeOpen && body.trim() === "" && !activeSlash && !sending) {
      scheduleFold();
      return;
    }
    if (foldTimer.current !== null) {
      clearTimeout(foldTimer.current);
      foldTimer.current = null;
    }
  }, [folded, voiceActive, enablingVoice, focused, hovered, modeOpen, body, activeSlash, sending, scheduleFold]);

  const takeComposer = useCallback(
    (moduleName: string, active: boolean) => {
      setComposerHolder(active ? moduleName : null);
      if (active) {
        clearTimers();
        setFolded(false);
      }
    },
    [clearTimers],
  );

  const enableAndStartVoice = useCallback(() => {
    clearTimers();
    setFolded(false);
    if (composerOffered.length > 0) {
      const mic = voiceHostRef.current?.querySelector<HTMLButtonElement>(".talk-composer-mic, [data-testid='voice-btn']");
      if (mic) {
        mic.click();
        return;
      }
    }
    setEnablingVoice(true);
    autoStartVoiceRef.current = true;
    useUiStore.getState().setExperiment("modules.talk", true);
    void loadExperiments().finally(() => {
      setEnablingVoice(false);
    });
  }, [clearTimers, composerOffered.length]);

  useEffect(() => {
    if (!autoStartVoiceRef.current || composerOffered.length === 0) return;
    const host = voiceHostRef.current;
    if (!host) return;
    const trigger = () => {
      const mic = host.querySelector<HTMLButtonElement>(".talk-composer-mic");
      if (!mic) return false;
      autoStartVoiceRef.current = false;
      mic.click();
      return true;
    };
    if (trigger()) return;
    const observer = new MutationObserver(() => {
      if (trigger()) observer.disconnect();
    });
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [composerOffered.length]);

  const expand = useCallback(
    (focusInput = true) => {
      clearTimers();
      setFolded(false);
      if (focusInput) queueMicrotask(() => inputRef.current?.focus());
    },
    [clearTimers],
  );

  const onHoverEnter = useCallback(() => {
    setHovered(true);
    if (foldTimer.current !== null) {
      clearTimeout(foldTimer.current);
      foldTimer.current = null;
    }
    if (!folded) return;
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = null;
      setFolded(false);
    }, 60);
  }, [folded]);

  const onHoverLeave = useCallback(() => {
    setHovered(false);
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }, []);

  const effectiveSize: "compact" | "wide" =
    body.includes("\n") || body.length > 72 || chips.length >= 3 ? "wide" : "compact";

  const submitDraft = useCallback(async () => {
    const trimmed = body.trim();
    const parsed = activeSlash
      ? { command: activeSlash, rest: trimmed }
      : parseLeadingSlashCommand(trimmed);
    const effectiveCommand = parsed.command;
    if (!trimmed && !activeSlash) return;
    if (sending) return;

    if (sharedCanvas && effectiveCommand && LOCAL_ONLY_COMMANDS.has(effectiveCommand)) {
      setSlashNotice(`${effectiveCommand} is unavailable on shared canvases.`);
      return;
    }

    const baseBody = activeSlash
      ? `${activeSlash}${trimmed ? ` ${trimmed}` : ""}`
      : trimmed;
    const attachedIds = (() => {
      const ids = new Set(chips.map((c) => c.id));
      if (shareView) {
        const items = useCanvasStore.getState().canvas?.items;
        const vp = useViewportStore.getState().viewport;
        if (items && vp.scale > 0 && typeof window !== "undefined") {
          const rect = stageRect();
          const minX = (rect.x - vp.tx) / vp.scale;
          const minY = (rect.y - vp.ty) / vp.scale;
          const maxX = (rect.x + rect.width - vp.tx) / vp.scale;
          const maxY = (rect.y + rect.height - vp.ty) / vp.scale;
          for (const item of Object.values(items)) {
            if (ids.size >= 12) break;
            if (isDrawingItem(item) || isArea(item)) continue;
            if (
              item.x + item.width >= minX &&
              item.x <= maxX &&
              item.y + item.height >= minY &&
              item.y <= maxY
            ) {
              ids.add(item.id);
            }
          }
        }
      }
      return [...ids];
    })();
    if (!onSubmit && runLocalCommand(baseBody, canonicalCommands, { canvasId, actor })) {
      setBody("");
      setActiveSlash(null);
      setSlashNotice(null);
      setFocused(false);
      setHovered(false);
      inputRef.current?.blur();
      scheduleFold();
      return;
    }
    setSending(true);
    setSlashNotice(null);
    clearTimers();
    try {
      let accepted: unknown = true;
      if (onSubmit) {
        accepted = await onSubmit({
          body: baseBody,
          attachedIds,
          ...(effectiveCommand ? { slashCommand: effectiveCommand } : {}),
        });
      } else {
        await postToMain(canvasId, actor, baseBody, attachedIds);
      }
      if (accepted === false) {
        return;
      }
      setBody("");
      setActiveSlash(null);
      setFocused(false);
      setHovered(false);
      inputRef.current?.blur();
      scheduleFold();
    } catch (err) {
      setSlashNotice(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setSending(false);
    }
  }, [body, activeSlash, sending, sharedCanvas, chips, clearTimers, onSubmit, canonicalCommands, canvasId, actor, shareView, scheduleFold]);

  function handleFormSubmit(e: FormEvent): void {
    e.preventDefault();
    void submitDraft();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === "Backspace" && activeSlash && body === "") {
      e.preventDefault();
      setActiveSlash(null);
      setSlashNotice(null);
      return;
    }
    if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && slashSuggestions.length > 0 && !activeSlash) {
      const exact = slashSuggestions.find((s) => s.command === body.trim().toLowerCase());
      const pick = exact ?? slashSuggestions[0]!;
      if (e.key === "Tab" || (!exact && slashSuggestions.length === 1)) {
        e.preventDefault();
        setActiveSlash(pick.command);
        setBody("");
        setSlashNotice(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitDraft();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setFocused(false);
      setHovered(false);
      setModeOpen(false);
      inputRef.current?.blur();
      setFolded(true);
    }
  }

  const isFolded = folded && !voiceActive;
  const typing = !isFolded && !voiceActive && (body.trim() !== "" || activeSlash !== null);
  const authHealth = useMemo(
    () => (gcertStatus ? describeGcertStatus(gcertStatus) : null),
    [gcertStatus],
  );
  const showAuthPill = authHealth !== null && authHealth.level !== "ok";
  const activeModeLabel =
    MODE_PRESETS.find((m) => m.id === activeSlash)?.label ??
    (activeSlash ? activeSlash.slice(1) : "Default");

  async function copyGcertCommand(): Promise<void> {
    if (!authHealth) return;
    try {
      await navigator.clipboard?.writeText(authHealth.command);
      setAuthCopied(true);
    } catch {
      setAuthCopied(false);
    }
  }

  return (
    <div className="shell-prompt-wrap" data-dock={dock}>
      <section
        className="shell-prompt-pill"
        aria-label="Prompt composer"
        data-folded={isFolded ? "true" : "false"}
        data-size={isFolded ? "pill" : effectiveSize}
        data-dock={dock}
        data-voice-active={voiceActive ? "true" : "false"}
        onMouseEnter={onHoverEnter}
        onMouseLeave={onHoverLeave}
        onClick={(e) => {
          if (isFolded && !(e.target as HTMLElement | null)?.closest("button")) {
            expand(true);
          }
        }}
      >
        {showAuthPill && authHealth && (
          <div className="shell-auth-wrap">
            <button
              type="button"
              className="shell-auth-pill"
              data-level={authHealth.level}
              aria-expanded={authRecoveryOpen}
              onClick={() => {
                setAuthRecoveryOpen((prev) => !prev);
                setAuthCopied(false);
              }}
            >
              {authHealth.headline}
            </button>
            {authRecoveryOpen && (
              <div className="shell-auth-popover" role="dialog" aria-label="Corp authentication recovery">
                <p className="shell-auth-detail">{authHealth.detail}</p>
                <div className="shell-auth-cmd-row">
                  <code>{authHealth.command}</code>
                  <button type="button" className="btn quiet" onClick={() => void copyGcertCommand()}>
                    {authCopied ? "Copied" : "Copy"}
                  </button>
                  {onCheckConnection && (
                    <button type="button" className="btn primary" onClick={onCheckConnection}>
                      Check connection
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {!isFolded && chips.length > 0 && (
          <div className="shell-prompt-chips" aria-label="Selected items">
            {chips.map((chip) => (
              <span key={chip.id} className="shell-prompt-chip" data-chip-id={chip.id}>
                <span className="shell-prompt-chip-label">{chip.title}</span>
                <button
                  type="button"
                  className="shell-prompt-chip-remove"
                  aria-label={`Remove ${chip.title} from prompt`}
                  onClick={() => setDismissedIds((prev) => [...prev, chip.id])}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {!isFolded && !voiceActive && (
          <form id={formId} className="shell-prompt-form" onSubmit={handleFormSubmit}>
            {activeSlash && (
              <span className="shell-prompt-chip" data-slash-token={activeSlash}>
                <span className="shell-prompt-chip-label">{activeSlash}</span>
                <button
                  type="button"
                  className="shell-prompt-chip-remove"
                  aria-label={`Remove ${activeSlash} command`}
                  onClick={() => {
                    setActiveSlash(null);
                    setSlashNotice(null);
                  }}
                >
                  ×
                </button>
              </span>
            )}
            <textarea
              ref={inputRef}
              className="shell-prompt-input"
              aria-label="Prompt message"
              placeholder={activeSlash ? `${activeSlash}…` : placeholder}
              rows={effectiveSize === "wide" ? 2 : 1}
              value={body}
              disabled={sending}
              onFocus={() => {
                clearTimers();
                setFocused(true);
              }}
              onBlur={() => setFocused(false)}
              onChange={(e) => {
                setBody(e.target.value);
                if (slashNotice) setSlashNotice(null);
              }}
              onKeyDown={handleKeyDown}
            />
            {slashSuggestions.length > 0 && (
              <div className="shell-prompt-chips" role="listbox" aria-label="Slash commands">
                {slashSuggestions.map((cmd) => (
                  <button
                    key={cmd.command}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="shell-prompt-size-btn"
                    title={cmd.description}
                    onClick={() => {
                      setActiveSlash(cmd.command);
                      setBody("");
                      setSlashNotice(null);
                      inputRef.current?.focus();
                    }}
                  >
                    {cmd.label}
                  </button>
                ))}
              </div>
            )}
            {slashNotice && (
              <div role="alert" className="shell-prompt-notice">
                {slashNotice}
              </div>
            )}
          </form>
        )}

        <div className="shell-prompt-row">
          {!voiceActive && (
            <button
              type="button"
              className="shell-prompt-icon-btn"
              title="Add to canvas"
              aria-label="Add to canvas"
              onClick={() => useUiStore.getState().setAdding("any")}
            >
              {PLUS_ICON}
            </button>
          )}

          {isFolded && chips.length > 0 && (
            <button
              type="button"
              className="shell-prompt-folded-count"
              aria-label={`Expand prompt with ${chips.length} selected`}
              onClick={() => expand(true)}
            >
              {chips.length}
            </button>
          )}

          {!voiceActive && !isFolded && <span className="shell-prompt-spacer" />}

          {!voiceActive && (
            <div className="shell-prompt-controls">
              <div className="shell-prompt-mode-wrap" ref={modeRef}>
                <button
                  type="button"
                  className={`shell-prompt-mode-btn${activeSlash ? " active" : ""}`}
                  title="Choose prompt mode"
                  aria-label="Prompt mode"
                  aria-haspopup="menu"
                  aria-expanded={modeOpen}
                  onClick={() => {
                    expand(false);
                    setModeOpen((prev) => !prev);
                  }}
                >
                  {activeModeLabel}
                </button>
                {modeOpen && (
                  <div className="shell-prompt-mode-menu" role="menu" aria-label="Prompt mode">
                    {MODE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        role="menuitem"
                        className={`shell-prompt-mode-row${activeSlash === preset.id ? " active" : ""}`}
                        onClick={() => {
                          setActiveSlash(preset.id);
                          setModeOpen(false);
                          expand(true);
                        }}
                      >
                        <span>{preset.label}</span>
                        <span className="shell-prompt-mode-hint">{preset.hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="shell-prompt-icon-btn"
                title="Commands and blocks (⌘K)"
                aria-label="Commands and blocks"
                onClick={() => useUiStore.getState().setPaletteOpen("commands")}
              >
                {GRID_ICON}
              </button>

              {!chatHiddenNow() && (
                <button
                  type="button"
                  className="shell-prompt-icon-btn"
                  title="Open Chat thread (⌘J)"
                  aria-label="Open Chat thread"
                  onClick={() => openPanel(canvasId, "main")}
                >
                  <ChatGlyph size={14} />
                </button>
              )}

              <button
                type="button"
                className={`shell-prompt-icon-btn${shareView ? " active" : ""}`}
                title={shareView ? "Attaching visible items in viewport" : "Attach visible items in viewport"}
                aria-label="Attach visible items in viewport"
                aria-pressed={shareView}
                onClick={() => setShareView((prev) => !prev)}
              >
                {EYE_ICON}
              </button>

              <button
                type="button"
                className="shell-prompt-icon-btn"
                title="Live voice conversation"
                aria-label="Live voice conversation"
                disabled={enablingVoice}
                onClick={enableAndStartVoice}
              >
                {WAVE_ICON}
              </button>
            </div>
          )}

          {/* One stable render site so folding, unfolding, or entering Gemini Live
              never unmounts ModuleComposerControls and drops the session. */}
          <div className="shell-prompt-actions" ref={voiceHostRef}>
            {composerOffered.length > 0 ? (
              <Suspense fallback={null}>
                <ModuleComposerControls
                  canvasId={canvasId}
                  actor={actor}
                  takenOverBy={composerHolder}
                  onTakeOver={takeComposer}
                  hidden={!voiceActive && typing}
                />
              </Suspense>
            ) : (
              <button
                type="button"
                className="shell-prompt-voice-btn"
                title="Talk to the canvas (Gemini Live)"
                aria-label="Talk to the canvas"
                hidden={typing}
                disabled={enablingVoice}
                onClick={enableAndStartVoice}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"
                  />
                </svg>
              </button>
            )}

            {!voiceActive && (composerOffered.length === 0 || typing) && (
              <button
                type={isFolded ? "button" : "submit"}
                form={isFolded ? undefined : formId}
                className="shell-prompt-send"
                aria-label={sending ? "Sending…" : "Send"}
                title={isFolded ? "Expand prompt composer" : "Send"}
                disabled={!isFolded && ((!body.trim() && !activeSlash) || sending)}
                onClick={isFolded ? () => expand(true) : undefined}
              >
                {SEND_ARROW}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

export default PromptPill;
