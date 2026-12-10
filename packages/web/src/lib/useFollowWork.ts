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

import { useEffect, useRef, useState } from "react";
import { isDrawingItem, sameActor, type Actor, type ActorJoins, type Item } from "@isocan/core";
import {
  FOLLOW_WORK_RESUME_MS,
  consumeFollowWorkTarget,
  createFollowWorkState,
  pauseFollowWork,
  recordAgentPlacement,
  resumeFollowFromPromptSubmit,
  shouldFollowCanvasActor,
  shouldPreserveZoomOnFrame,
  type FollowWorkPauseReason,
  type FollowWorkState,
} from "@isocan/core/safe-viewport";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { useViewportStore } from "../stores/viewportStore.ts";
import { listBadges } from "./api.ts";
import { useRcPolicies } from "./answerable.ts";
import { glideToBox } from "./zoomactions.ts";

/** Local storage key for the OS1 "Follow the work" toggle (default ON). */
export const FOLLOW_WORK_STORAGE_KEY = "isocan.followWork.v1";

/** Window custom event fired on prompt submit to clear typing-only pauses (OS1 ADR 0367 Wave 2). */
export const FOLLOW_WORK_PROMPT_SUBMIT_EVENT = "isocan:prompt-submitted";

/** Read persisted Follow-the-work preference, defaulting to `true` (OS1 parity). */
export function readFollowWorkPref(): boolean {
  try {
    const raw = localStorage.getItem(FOLLOW_WORK_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

function writeFollowWorkPref(on: boolean): void {
  try {
    localStorage.setItem(FOLLOW_WORK_STORAGE_KEY, on ? "1" : "0");
  } catch {
    // Ignore storage failures in restricted browsers.
  }
}

interface WorldBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const EXCLUDED_KINDS = new Set(["ink", "stroke"]);

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

function isStageTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".canvas-viewport") !== null;
}

function isEditableOrZoomTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((target as HTMLElement).isContentEditable || target.closest("[contenteditable=''], [contenteditable='true']")) {
    return true;
  }
  return target.closest(".zoom-controls") !== null;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const BADGE_RETRY_COOLDOWN_MS = 30_000;

interface BadgeActors {
  readonly actors: readonly { readonly id: string }[];
}

function sharesSurfaceBadge(
  badges: readonly BadgeActors[],
  joined: ActorJoins | undefined,
  ownerId: string,
  candidateId: string,
): boolean {
  return badges.some(
    (badge) =>
      badge.actors.some((entry) => sameActor(joined, entry.id, ownerId)) &&
      badge.actors.some((entry) => sameActor(joined, entry.id, candidateId)),
  );
}

function isExcludedItem(item: Item): boolean {
  if (item.properties && isDrawingItem(item)) return true;
  const kind = item.properties?.kind;
  return typeof kind === "string" && EXCLUDED_KINDS.has(kind);
}

function itemWorldBox(item: Item): WorldBox | null {
  const x = item.x;
  const y = item.y;
  const width = item.width;
  const height = item.height;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return { x, y, width, height };
}

/**
 * Wires `@isocan/core/safe-viewport` Follow-the-work to live agent item
 * insertions on the active canvas. Stage pan/wheel, canvas keystrokes, and
 * selection changes pause following for `FOLLOW_WORK_RESUME_MS` (8s) without
 * turning off the toggle; programmatic glides, window resizes, and zoom
 * button presses do not.
 */
export function useFollowWork(canvasId: string, actor: Actor): {
  enabled: boolean;
  toggle: () => void;
} {
  const [enabled, setEnabled] = useState<boolean>(() => readFollowWorkPref());
  const policies = useRcPolicies(canvasId);
  const policiesRef = useRef(policies);
  useEffect(() => {
    policiesRef.current = policies;
  }, [policies]);
  const stateRef = useRef<FollowWorkState>(createFollowWorkState());
  const seenIdsRef = useRef<Set<string> | null>(null);
  const lastCanvasRef = useRef<string>(canvasId);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    writeFollowWorkPref(next);
    if (next) {
      useUiStore.getState().setFollow(null);
      stateRef.current = createFollowWorkState();
    }
  };

  useEffect(() => {
    let live = true;
    let knownBadges: readonly BadgeActors[] | null = null;
    let badgesInFlight = false;
    let badgeRetryAfter = 0;

    const clearFlush = () => {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };

    const ensureBadges = () => {
      if (badgesInFlight || knownBadges !== null) return;
      if (Date.now() < badgeRetryAfter) return;
      badgesInFlight = true;
      void listBadges().then(
        (res) => {
          badgesInFlight = false;
          if (live) knownBadges = res.badges;
        },
        () => {
          badgesInFlight = false;
          if (live) badgeRetryAfter = Date.now() + BADGE_RETRY_COOLDOWN_MS;
        },
      );
    };

    const warmBadgesIfUnenrolled = (
      sessions: readonly { kind: string; actor: { id: string } }[],
      enrolled: Record<string, { writtenBy?: { id: string } }> | undefined,
    ) => {
      if (badgesInFlight || knownBadges !== null || Date.now() < badgeRetryAfter) return;
      const livePolicies = policiesRef.current;
      for (const s of sessions) {
        if (s.kind !== "cli" || s.actor.id === actor.id) continue;
        if (!livePolicies[s.actor.id]?.owner && !enrolled?.[s.actor.id]?.writtenBy) {
          ensureBadges();
          return;
        }
      }
    };

    const resetForCanvas = () => {
      const snap = useCanvasStore.getState();
      const items = snap.canvasId === canvasId ? snap.canvas?.items : undefined;
      seenIdsRef.current = items ? new Set(Object.keys(items)) : null;
      stateRef.current = createFollowWorkState();
      lastCanvasRef.current = canvasId;
      clearFlush();
      if (enabled && snap.canvasId === canvasId) {
        warmBadgesIfUnenrolled(snap.sessions, snap.canvas?.agents);
      }
    };
    resetForCanvas();

    if (!enabled) {
      return () => {
        live = false;
        clearFlush();
      };
    }

    const tryFlush = () => {
      flushTimerRef.current = null;
      if (useUiStore.getState().followSessionId !== null) return;
      const now = Date.now();
      const { target, state } = consumeFollowWorkTarget(stateRef.current, now);
      stateRef.current = state;
      if (!target) {
        if (state.burstBoxes.length > 0 && state.pausedUntil !== null && state.pausedUntil > now) {
          flushTimerRef.current = setTimeout(tryFlush, Math.max(50, state.pausedUntil - now));
        }
        return;
      }
      const viewport = useViewportStore.getState().viewport;
      const view = {
        width: typeof window !== "undefined" ? window.innerWidth : 1280,
        height: typeof window !== "undefined" ? window.innerHeight : 800,
      };
      if (shouldPreserveZoomOnFrame(viewport, view, target)) return;
      glideToBox({
        minX: target.x,
        minY: target.y,
        maxX: target.x + target.width,
        maxY: target.y + target.height,
      });
    };

    const unsubCanvas = useCanvasStore.subscribe((snap) => {
      if (snap.canvasId !== canvasId) return;
      const items = snap.canvas?.items;
      if (!items) {
        seenIdsRef.current = null;
        return;
      }
      if (lastCanvasRef.current !== canvasId || seenIdsRef.current === null) {
        lastCanvasRef.current = canvasId;
        seenIdsRef.current = new Set(Object.keys(items));
        return;
      }

      const seen = seenIdsRef.current;
      const agentIds = new Set<string>();
      for (const s of snap.sessions) {
        if (s.kind === "cli" && s.actor.id !== actor.id) agentIds.add(s.actor.id);
      }
      const enrolledAgents = snap.canvas?.agents;
      const livePolicies = policiesRef.current;
      const joined = snap.actorJoins;
      warmBadgesIfUnenrolled(snap.sessions, enrolledAgents);

      const boxes: WorldBox[] = [];
      for (const [id, item] of Object.entries(items)) {
        if (seen.has(id)) continue;
        seen.add(id);
        const authorId = item.createdBy?.id;
        const ownerActor =
          typeof authorId === "string"
            ? (livePolicies[authorId]?.owner ?? enrolledAgents?.[authorId]?.writtenBy ?? null)
            : null;
        const isAgentAuthor =
          typeof authorId === "string" &&
          authorId !== actor.id &&
          (agentIds.has(authorId) || authorId.startsWith("ext_") || enrolledAgents?.[authorId] !== undefined);
        if (isAgentAuthor && !ownerActor && !knownBadges) {
          ensureBadges();
        }
        const ownedViaBadge =
          isAgentAuthor &&
          !ownerActor &&
          ((agentIds.has(authorId) && sameActor(joined, authorId, actor.id)) ||
            (knownBadges !== null && sharesSurfaceBadge(knownBadges, joined, actor.id, authorId)));
        const ownerAccountId = ownerActor
          ? (sameActor(joined, ownerActor.id, actor.id) ? actor.id : ownerActor.id)
          : ownedViaBadge
            ? actor.id
            : null;
        const mutationActor = isAgentAuthor
          ? ({ kind: "agent", accountId: ownerAccountId } as const)
          : ({ kind: "user", accountId: authorId ?? null } as const);
        if (
          !shouldFollowCanvasActor(mutationActor, actor.id, {
            isLiveDelta: true,
            isNewInsertion: true,
            isExcludedKind: isExcludedItem(item),
          })
        ) {
          continue;
        }
        const box = itemWorldBox(item);
        if (box) boxes.push(box);
      }

      if (boxes.length === 0) return;
      const now = Date.now();
      stateRef.current = recordAgentPlacement(stateRef.current, boxes, now);
      clearFlush();
      flushTimerRef.current = setTimeout(tryFlush, 160);
    });

    const pauseNow = (reason: FollowWorkPauseReason) => {
      stateRef.current = pauseFollowWork(stateRef.current, Date.now(), FOLLOW_WORK_RESUME_MS, reason);
    };

    const onPromptSubmitted = () => {
      const next = resumeFollowFromPromptSubmit(stateRef.current);
      if (next !== stateRef.current) {
        stateRef.current = next;
        if (next.burstBoxes.length > 0) {
          clearFlush();
          flushTimerRef.current = setTimeout(tryFlush, 0);
        }
      }
    };

    let stagePointerDown = false;
    const onWheel = (e: WheelEvent) => {
      if (isStageTarget(e.target)) pauseNow("pan");
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!isStageTarget(e.target)) return;
      stagePointerDown = true;
      pauseNow("pan");
    };
    const onPointerEnd = () => {
      if (!stagePointerDown) return;
      stagePointerDown = false;
      pauseNow("pan");
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (MODIFIER_KEYS.has(e.key)) return;
      if (isEditableOrZoomTarget(e.target)) {
        if (e.target instanceof Element && e.target.closest(".prompt-pill") !== null) {
          pauseNow("typing");
        }
        return;
      }
      pauseNow("typing");
    };

    if (typeof document !== "undefined") {
      document.addEventListener("wheel", onWheel, { capture: true, passive: true });
      document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pointerup", onPointerEnd, { capture: true, passive: true });
      window.addEventListener("pointercancel", onPointerEnd, { capture: true, passive: true });
      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener(FOLLOW_WORK_PROMPT_SUBMIT_EVENT, onPromptSubmitted);
    }

    const unsubUi = useUiStore.subscribe((cur, prev) => {
      if (!sameIds(cur.selectedItemIds, prev.selectedItemIds)) pauseNow("selection");
    });

    return () => {
      live = false;
      clearFlush();
      unsubCanvas();
      unsubUi();
      if (typeof document !== "undefined") {
        document.removeEventListener("wheel", onWheel, true);
        document.removeEventListener("pointerdown", onPointerDown, true);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("pointerup", onPointerEnd, true);
        window.removeEventListener("pointercancel", onPointerEnd, true);
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener(FOLLOW_WORK_PROMPT_SUBMIT_EVENT, onPromptSubmitted);
      }
    };
  }, [canvasId, actor.id, enabled]);

  return { enabled, toggle };
}
