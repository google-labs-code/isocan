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

import "./TopNav.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useMatch, useNavigate } from "react-router-dom";
import {
  CANVAS_ROUTE,
  MODULE_PAGE_ROUTE,
  MOTION_RENDER_ROUTE,
  atLeast,
  canManageSpace,
  canvasPath,
  fuzzyMatch,
  isShelved,
  isSpaceLive,
  newCanvasId,
  ownsCanvas,
  shelvePatch,
  spaceNameRefusal,
  type Actor,
  type Canvas,
  type Space,
} from "@isocan/core";
import { listCanvases, sendOp } from "../../lib/api.ts";
import { useDismissOnOutside } from "../../lib/dismiss.ts";
import { readRecents } from "../../lib/recents.ts";
import { sendEchoed, useCanvasStore } from "../../stores/canvasStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { HomeGlyph } from "../Glyphs.tsx";

const SettingsShell = lazy(() => import("./SettingsShell.tsx"));

const PERSONAL_LABEL = "Personal";
const RECENT_GROUP_KEY = "__recent__";
const SWITCHER_RECENT_LIMIT = 4;

/** Virtual filter target representing ungrouped canvases ("Personal") or all workspaces on Home. */
export type WorkspaceSelection = "all" | "personal" | string;

/** Props for the lazy OS1-style top-left navigation pill and workspace/canvas switcher. */
export interface TopNavProps {
  actor: Actor;
  /** Optional right-cluster controls mounted inside the standalone top pill. */
  rightSlot?: ReactNode;
  /** When true, renders inline inside Toolbar's or Home's top-left floating pill. */
  inline?: boolean;
  /** Optional menu trigger (`≡`) mounted between Home and the switcher pill. */
  moreSlot?: ReactNode;
  /** Optional external control for opening SettingsShell. */
  settingsOpen?: boolean;
  /** Called when externally controlled SettingsShell closes. */
  onSettingsClose?: () => void;
  /** Optional navigation override (defaults to react-router `navigate`). */
  onNavigate?: (path: string) => void;
  /** Optional create-canvas handler override. */
  onCreateCanvas?: (opts?: { title?: string; spaceId?: string | null }) => Promise<{ id: string; title: string } | null>;
  /** Optional rename handler override. */
  onRenameCanvas?: (id: string, title: string) => Promise<void> | void;
  /** When true, creating a new canvas seeds the Welcome card. */
  seedWelcome?: boolean;
  /** Optional pre-loaded canvases (passed by Home to avoid duplicate fetches). */
  canvases?: Canvas[];
  /** Optional pre-loaded spaces/workspaces (passed by Home to avoid duplicate fetches). */
  spaces?: Space[];
  /** Selected workspace filter when rendered on Home (`/`). */
  activeSpace?: WorkspaceSelection;
  /** Called when a user picks a workspace heading on Home (`/`). */
  onSelectSpace?: (selection: WorkspaceSelection) => void;
  /** Called after the switcher mutates spaces (create/rename/delete/move). */
  onSpacesChanged?: () => void;
  /** Called after the switcher mutates canvases (create/rename/archive/delete). */
  onCanvasesChanged?: () => void;
  /** Optional handler to open the share popover for a workspace. */
  onShareSpace?: (space: Space) => void;
  /** Optional handler to open the copy dialog for a canvas. */
  onCopyCanvas?: (target: { canvasId: string; title: string; sourceSpaceId?: string | null }) => void;
}

const FOLDER_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  </svg>
);

const CLOCK_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.2l2.1 1.3" />
  </svg>
);

const FOLDER_PLUS_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
    <path d="M8 7v3.2M6.4 8.6h3.2" />
  </svg>
);

const CHEVRON_DOWN = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="m4.5 6.25 3.5 3.5 3.5-3.5" />
  </svg>
);

const SEARCH_ICON = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.2 10.2 3.3 3.3" />
  </svg>
);

const CHECK_ICON = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="m3.5 8.5 3 3 6-6.5" />
  </svg>
);

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * OS1-aligned top-left navigation capsule (`[Home] [≡] [Workspace  Canvas ▾]`)
 * with filter-or-create workspace/canvas switcher dropdown, plus Hide-UI restore
 * pill and lazy Settings dialog.
 */
export function TopNav({
  actor,
  rightSlot,
  inline = false,
  moreSlot,
  settingsOpen: controlledSettingsOpen,
  onSettingsClose,
  onNavigate,
  onCreateCanvas,
  onRenameCanvas,
  seedWelcome = false,
  canvases: propCanvases,
  spaces: propSpaces,
  activeSpace = "all",
  onSelectSpace,
  onSpacesChanged,
  onCanvasesChanged,
  onShareSpace,
  onCopyCanvas,
}: TopNavProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const canvasMatch = useMatch(`${CANVAS_ROUTE}/*`);
  const onModulePage = Boolean(useMatch(MODULE_PAGE_ROUTE));
  const onMotionRender = Boolean(useMatch(MOTION_RENDER_ROUTE));

  const onHome = pathname === "/";
  const activeCanvasId = canvasMatch?.params.canvasId ?? null;
  const record = useCanvasStore((s) => s.record);
  const queueLen = useCanvasStore((s) => s.queue.length);
  const activeWorking = useCanvasStore((s) =>
    s.sessions.some(
      (session) => Boolean(session.status) || (session.actor.id !== actor.id && Boolean(session.label)),
    ),
  );
  const capability = useCanvasStore((s) => s.capability);
  const canCreate = capability !== "view" || onHome;

  const uiHidden = useUiStore((s) => s.uiHidden);
  const toggleUiHidden = useUiStore((s) => s.toggleUiHidden);
  const setUiHidden = useUiStore((s) => s.setUiHidden);
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  const storeSettingsOpen = useUiStore((s) => s.settingsOpen);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [fetchedCanvases, setFetchedCanvases] = useState<Canvas[]>([]);
  const [fetchedSpaces, setFetchedSpaces] = useState<Space[]>([]);
  const [foldOverrides, setFoldOverrides] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState("");

  const [menuSpaceId, setMenuSpaceId] = useState<string | null>(null);
  const [confirmDeleteSpaceId, setConfirmDeleteSpaceId] = useState<string | null>(null);
  const [renamingSpaceId, setRenamingSpaceId] = useState<string | null>(null);
  const [spaceDraft, setSpaceDraft] = useState("");

  const [menuCanvasId, setMenuCanvasId] = useState<string | null>(null);
  const [confirmDeleteCanvasId, setConfirmDeleteCanvasId] = useState<string | null>(null);
  const [renamingCanvasId, setRenamingCanvasId] = useState<string | null>(null);
  const [canvasDraft, setCanvasDraft] = useState("");
  const [movingCanvasId, setMovingCanvasId] = useState<string | null>(null);

  const filterRef = useRef<HTMLInputElement>(null);

  const resetMenus = useCallback(() => {
    setErrMsg(null);
    setMenuSpaceId(null);
    setConfirmDeleteSpaceId(null);
    setRenamingSpaceId(null);
    setMenuCanvasId(null);
    setConfirmDeleteCanvasId(null);
    setRenamingCanvasId(null);
    setMovingCanvasId(null);
    setNewSpaceOpen(false);
    setNewSpaceName("");
  }, []);

  const closeDropdown = useCallback(() => {
    setOpen(false);
    setQuery("");
    setFoldOverrides({});
    resetMenus();
  }, [resetMenus]);

  const switcherRef = useDismissOnOutside<HTMLDivElement>(open, closeDropdown);

  const go = useCallback(
    (path: string) => {
      if (onNavigate) onNavigate(path);
      else navigate(path);
    },
    [navigate, onNavigate],
  );

  const refreshRemote = useCallback(
    async (signal?: AbortSignal, includeCanvases = true) => {
      const needCanvases = includeCanvases && propCanvases === undefined;
      const needSpaces = propSpaces === undefined;
      if (!needCanvases && !needSpaces) return;
      try {
        const [nextCanvases, nextSpaces] = await Promise.all([
          needCanvases ? listCanvases(signal).catch(() => null) : Promise.resolve(null),
          needSpaces
            ? import("../../lib/api-access.ts")
                .then((m) => m.listSpaces(signal, actor.id))
                .then((r) => r.spaces)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        if (signal?.aborted) return;
        if (nextCanvases) setFetchedCanvases(nextCanvases);
        if (nextSpaces) setFetchedSpaces(nextSpaces);
      } catch {
        // Offline or unreachable — keep existing state quietly.
      }
    },
    [propCanvases, propSpaces, actor.id],
  );

  // Load workspace membership on canvas mount so the trigger names the right workspace;
  // defer the full canvas list until the switcher dropdown is actually opened.
  useEffect(() => {
    if (propSpaces !== undefined && !open) return;
    if (!activeCanvasId && !open) return;
    const ac = new AbortController();
    void refreshRemote(ac.signal, open);
    return () => ac.abort();
  }, [activeCanvasId, open, propSpaces, refreshRemote]);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => filterRef.current?.focus());
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDropdown();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, closeDropdown]);

  const allSpaces = useMemo(
    () => (propSpaces ?? fetchedSpaces).filter(isSpaceLive).sort((a, b) => a.name.localeCompare(b.name)),
    [propSpaces, fetchedSpaces],
  );

  const ownedSpaces = useMemo(
    () => allSpaces.filter((s) => canManageSpace(s, actor.id)),
    [allSpaces, actor.id],
  );

  const spaceByCanvasId = useMemo(() => {
    const map = new Map<string, Space>();
    for (const s of allSpaces) {
      for (const cid of s.canvasIds) map.set(cid, s);
    }
    return map;
  }, [allSpaces]);

  const liveCanvases = useMemo(() => {
    const base = (propCanvases ?? fetchedCanvases).filter((c) => !isShelved(c));
    if (activeCanvasId && record && record.id === activeCanvasId && !base.some((c) => c.id === activeCanvasId)) {
      return [record, ...base];
    }
    return base.map((c) => (record && c.id === record.id ? { ...c, title: record.title } : c));
  }, [propCanvases, fetchedCanvases, activeCanvasId, record]);

  const trimmedQuery = query.trim();

  const recentCanvases = useMemo(() => {
    if (trimmedQuery || !open) return [];
    const openedAt = new Map<string, number>();
    for (const entry of readRecents()) {
      if (!entry.lastOpenedAt) continue;
      const ms = Date.parse(entry.lastOpenedAt);
      if (Number.isFinite(ms)) openedAt.set(entry.id, ms);
    }
    const rankOf = (c: Canvas): number => {
      const opened = openedAt.get(c.id) ?? 0;
      const updated = c.updatedAt ? Date.parse(c.updatedAt) : 0;
      return Math.max(opened, Number.isFinite(updated) ? updated : 0);
    };
    return [...liveCanvases]
      .sort((a, b) => rankOf(b) - rankOf(a) || (b.updatedAt || "").localeCompare(a.updatedAt || ""))
      .slice(0, SWITCHER_RECENT_LIMIT);
  }, [liveCanvases, trimmedQuery, open]);

  const filteredCanvases = useMemo(() => {
    const sorted = [...liveCanvases].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    if (!trimmedQuery) return sorted;
    return sorted
      .map((c) => {
        const spaceName = spaceByCanvasId.get(c.id)?.name ?? PERSONAL_LABEL;
        const mTitle = fuzzyMatch(trimmedQuery, c.title || "Untitled");
        const mSpace = fuzzyMatch(trimmedQuery, spaceName);
        const score = mTitle ? mTitle.score + 100 : mSpace ? mSpace.score : -1;
        return { canvas: c, score };
      })
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.canvas);
  }, [liveCanvases, trimmedQuery, spaceByCanvasId]);

  const grouped = useMemo(() => {
    const bySpace = new Map<string, Canvas[]>();
    const personal: Canvas[] = [];
    for (const c of filteredCanvases) {
      const s = spaceByCanvasId.get(c.id);
      if (s) {
        const list = bySpace.get(s.id) ?? [];
        list.push(c);
        bySpace.set(s.id, list);
      } else {
        personal.push(c);
      }
    }
    const groups: Array<{ key: string; label: string; space: Space | null; canvases: Canvas[] }> = [];
    const showPersonal = personal.length > 0 || !trimmedQuery || fuzzyMatch(trimmedQuery, PERSONAL_LABEL) !== null;
    if (showPersonal) {
      groups.push({ key: "personal", label: PERSONAL_LABEL, space: null, canvases: personal });
    }
    for (const space of allSpaces) {
      const list = bySpace.get(space.id) ?? [];
      if (trimmedQuery && list.length === 0 && !fuzzyMatch(trimmedQuery, space.name)) continue;
      groups.push({ key: space.id, label: space.name, space, canvases: list });
    }
    return groups;
  }, [filteredCanvases, spaceByCanvasId, allSpaces, trimmedQuery]);

  const exactMatchExists = useMemo(() => {
    if (!trimmedQuery) return true;
    const lower = trimmedQuery.toLowerCase();
    return liveCanvases.some((c) => (c.title || "Untitled").trim().toLowerCase() === lower);
  }, [liveCanvases, trimmedQuery]);

  if (onMotionRender || onModulePage) return null;

  if (uiHidden) {
    const restoreBtn = (
      <button
        type="button"
        className="shell-restore-ui"
        title="Show interface (⌘\ or Esc)"
        aria-label="Show interface"
        onClick={() => setUiHidden(false)}
      >
        Show UI · ⌘\
      </button>
    );
    return inline && typeof document !== "undefined" ? createPortal(restoreBtn, document.body) : restoreBtn;
  }

  const currentCanvasSpace = activeCanvasId ? spaceByCanvasId.get(activeCanvasId) ?? null : null;
  const activeGroupKey = activeCanvasId
    ? (currentCanvasSpace?.id ?? "personal")
    : activeSpace === "all"
      ? allSpaces.length === 0
        ? "personal"
        : null
      : activeSpace;
  const activeWorkspaceLabel = currentCanvasSpace?.name ?? PERSONAL_LABEL;
  const activeCanvasTitle =
    (activeCanvasId && record?.id === activeCanvasId ? record.title : null) ??
    liveCanvases.find((c) => c.id === activeCanvasId)?.title ??
    "Untitled";

  const homeWorkspaceLabel =
    activeSpace === "all"
      ? allSpaces.length === 0
        ? PERSONAL_LABEL
        : "All workspaces"
      : activeSpace === "personal"
        ? PERSONAL_LABEL
        : allSpaces.find((s) => s.id === activeSpace)?.name ?? PERSONAL_LABEL;

  const activity: "idle" | "saving" | "working" =
    activeCanvasId && queueLen > 0 ? "saving" : activeCanvasId && activeWorking ? "working" : "idle";

  async function handleCreateCanvas(title = "Untitled", spaceId: string | null = null): Promise<void> {
    if (busy || !canCreate) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const cleanTitle = title.trim() || "Untitled";
      if (onCreateCanvas) {
        const created = await onCreateCanvas({ title: cleanTitle, spaceId });
        if (created) {
          closeDropdown();
          go(canvasPath(created.id));
        }
        return;
      }
      const canvasId = newCanvasId();
      await sendOp(
        null,
        actor,
        { type: "project.create", canvasId, title: cleanTitle },
        undefined,
        undefined,
        spaceId ?? undefined,
      );
      if (seedWelcome) {
        const { seedWelcomeItem } = await import("./welcomeSeed.ts");
        await seedWelcomeItem(canvasId, actor).catch(() => {});
      }
      onCanvasesChanged?.();
      if (spaceId) onSpacesChanged?.();
      closeDropdown();
      go(canvasPath(canvasId));
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not create canvas."));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSpace(): Promise<void> {
    const refusal = spaceNameRefusal(newSpaceName);
    if (refusal) {
      setErrMsg(refusal);
      return;
    }
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const { createSpace } = await import("../../lib/api-access.ts");
      const { space } = await createSpace(newSpaceName.trim(), actor.id);
      setFetchedSpaces((prev) => [...prev.filter((s) => s.id !== space.id), { ...space, capability: "own" }]);
      setNewSpaceOpen(false);
      setNewSpaceName("");
      onSpacesChanged?.();
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not create workspace."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameSpace(spaceId: string): Promise<void> {
    const refusal = spaceNameRefusal(spaceDraft);
    if (refusal) {
      setErrMsg(refusal);
      return;
    }
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const { renameSpace } = await import("../../lib/api-access.ts");
      const { space } = await renameSpace(spaceId, spaceDraft.trim(), actor.id);
      setFetchedSpaces((prev) =>
        prev.map((s) => (s.id === space.id ? { ...space, capability: space.capability ?? s.capability ?? "own" } : s)),
      );
      setRenamingSpaceId(null);
      setMenuSpaceId(null);
      onSpacesChanged?.();
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not rename workspace."));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSpace(spaceId: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const { deleteSpace } = await import("../../lib/api-access.ts");
      await deleteSpace(spaceId, actor.id);
      setFetchedSpaces((prev) => prev.filter((s) => s.id !== spaceId));
      setConfirmDeleteSpaceId(null);
      setMenuSpaceId(null);
      if (activeSpace === spaceId) onSelectSpace?.("all");
      onSpacesChanged?.();
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not delete workspace."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameCanvas(canvasId: string): Promise<void> {
    const trimmed = canvasDraft.trim();
    if (!trimmed) {
      setRenamingCanvasId(null);
      return;
    }
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      if (onRenameCanvas) {
        await onRenameCanvas(canvasId, trimmed);
      } else if (canvasId === activeCanvasId) {
        await sendEchoed(canvasId, actor, { type: "project.update", patch: { title: trimmed } });
      } else {
        await sendOp(canvasId, actor, { type: "project.update", patch: { title: trimmed } });
      }
      setFetchedCanvases((prev) => prev.map((c) => (c.id === canvasId ? { ...c, title: trimmed } : c)));
      setRenamingCanvasId(null);
      setMenuCanvasId(null);
      onCanvasesChanged?.();
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not rename canvas."));
    } finally {
      setBusy(false);
    }
  }

  async function handleMoveCanvas(canvasId: string, targetSpaceId: string | null): Promise<void> {
    const current = spaceByCanvasId.get(canvasId) ?? null;
    if ((current?.id ?? null) === targetSpaceId || busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const [{ addToSpace, removeFromSpace }, { moveCanvasBetweenSpaces }] = await Promise.all([
        import("../../lib/api-access.ts"),
        import("../../lib/spacemove.ts"),
      ]);
      const outcome = await moveCanvasBetweenSpaces({
        canvasId,
        actorId: actor.id,
        from: current,
        toId: targetSpaceId,
        removeFromSpace,
        addToSpace,
      });
      if (!outcome.ok) {
        const reason = errorMessage(outcome.err, "Could not move canvas.");
        if (outcome.rolledBack && current) {
          setErrMsg(`Could not move canvas (${reason}); put it back in ${current.name}.`);
        } else if (outcome.orphanedFrom) {
          setFetchedSpaces((prev) =>
            prev.map((s) => ({ ...s, canvasIds: s.canvasIds.filter((id) => id !== canvasId) })),
          );
          setErrMsg(
            `Could not move canvas (${reason}), and restoring it to ${outcome.orphanedFrom} failed — it is now in ${PERSONAL_LABEL}.`,
          );
        } else {
          setErrMsg(reason);
        }
        onSpacesChanged?.();
        return;
      }
      setFetchedSpaces((prev) =>
        prev.map((s) => {
          const without = s.canvasIds.filter((id) => id !== canvasId);
          return s.id === targetSpaceId ? { ...s, canvasIds: [...without, canvasId] } : { ...s, canvasIds: without };
        }),
      );
      setMovingCanvasId(null);
      setMenuCanvasId(null);
      onSpacesChanged?.();
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not move canvas."));
      onSpacesChanged?.();
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveCanvas(canvasId: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const patch = shelvePatch(new Date().toISOString());
      if (canvasId === activeCanvasId) {
        await sendEchoed(canvasId, actor, { type: "project.update", patch });
      } else {
        await sendOp(canvasId, actor, { type: "project.update", patch });
      }
      setFetchedCanvases((prev) => prev.filter((c) => c.id !== canvasId));
      setMenuCanvasId(null);
      onCanvasesChanged?.();
      if (canvasId === activeCanvasId) {
        closeDropdown();
        go("/");
      }
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not archive canvas."));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteCanvas(canvasId: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      if (canvasId === activeCanvasId) {
        await sendEchoed(canvasId, actor, { type: "project.delete" });
      } else {
        await sendOp(canvasId, actor, { type: "project.delete" });
      }
      setFetchedCanvases((prev) => prev.filter((c) => c.id !== canvasId));
      setConfirmDeleteCanvasId(null);
      setMenuCanvasId(null);
      onCanvasesChanged?.();
      if (canvasId === activeCanvasId) {
        closeDropdown();
        go("/");
      }
    } catch (err) {
      setErrMsg(errorMessage(err, "Could not delete canvas."));
    } finally {
      setBusy(false);
    }
  }

  const defaultCreateSpaceId =
    currentCanvasSpace && canManageSpace(currentCanvasSpace, actor.id)
      ? currentCanvasSpace.id
      : activeSpace !== "all" && activeSpace !== "personal" && ownedSpaces.some((s) => s.id === activeSpace)
        ? activeSpace
        : null;

  const modalOpen = controlledSettingsOpen ?? (settingsOpen || storeSettingsOpen);
  const closeSettings = () => {
    setSettingsOpen(false);
    useUiStore.getState().setSettingsOpen(false);
    onSettingsClose?.();
  };

  const settingsModal = modalOpen ? (
    <Suspense fallback={null}>
      <SettingsShell open={modalOpen} actor={actor} onClose={closeSettings} />
    </Suspense>
  ) : null;

  const navContent = (
    <>
      <button
        type="button"
        className={`shell-topnav-btn${onHome ? " active" : ""}`}
        title="Home — all canvases"
        aria-label="Home"
        onClick={() => {
          closeDropdown();
          go("/");
        }}
      >
        <HomeGlyph size={14} />
      </button>

      {inline && moreSlot}

      <div className="shell-switcher" ref={switcherRef}>
        <button
          type="button"
          className={`shell-switcher-trigger${open ? " active" : ""}`}
          aria-label="Workspace and canvas switcher"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            if (open) closeDropdown();
            else setOpen(true);
          }}
        >
          {activity !== "idle" && (
            <span
              className="shell-switcher-dot"
              data-activity={activity}
              title={activity}
              aria-label={activity}
            />
          )}
          {onHome ? (
            <span className="shell-switcher-title">{homeWorkspaceLabel}</span>
          ) : (
            <>
              <span className="shell-switcher-space">{activeWorkspaceLabel}</span>
              <span className="shell-switcher-title" title={activeCanvasTitle}>
                {activeCanvasTitle}
              </span>
            </>
          )}
          <span className="shell-switcher-caret">{CHEVRON_DOWN}</span>
        </button>

        {open && (
          <div className="shell-switcher-menu" role="dialog" aria-label="Workspaces and canvases">
            <label className="shell-switcher-search">
              <span className="shell-switcher-search-icon">{SEARCH_ICON}</span>
              <input
                ref={filterRef}
                type="search"
                className="shell-switcher-input"
                placeholder="Filter or create…"
                aria-label="Filter or create canvas"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && trimmedQuery) {
                    e.preventDefault();
                    if (filteredCanvases.length === 1 && exactMatchExists) {
                      const target = filteredCanvases[0]!;
                      closeDropdown();
                      go(canvasPath(target.id));
                    } else if (canCreate && !exactMatchExists) {
                      void handleCreateCanvas(trimmedQuery, defaultCreateSpaceId);
                    } else if (filteredCanvases.length > 0) {
                      const target = filteredCanvases[0]!;
                      closeDropdown();
                      go(canvasPath(target.id));
                    }
                  }
                }}
              />
            </label>

            {errMsg && (
              <div className="shell-switcher-error" role="alert">
                {errMsg}
              </div>
            )}

            {canCreate && trimmedQuery && !exactMatchExists && (
              <button
                type="button"
                className="shell-switcher-create"
                disabled={busy}
                onClick={() => void handleCreateCanvas(trimmedQuery, defaultCreateSpaceId)}
              >
                + Create “{trimmedQuery}”
              </button>
            )}

            <div className="shell-switcher-list">
              {!trimmedQuery && recentCanvases.length > 0 && (() => {
                const recentCollapsed = Boolean(foldOverrides[RECENT_GROUP_KEY]);
                return (
                  <>
                    <div className="shell-switcher-group shell-switcher-recent" data-section="recent">
                      <div className="shell-switcher-group-head">
                        <button
                          type="button"
                          className={`shell-switcher-fold${recentCollapsed ? " folded" : ""}`}
                          aria-expanded={!recentCollapsed}
                          aria-label={`${recentCollapsed ? "Expand" : "Collapse"} Recent`}
                          onClick={() => {
                            setFoldOverrides((prev) => ({
                              ...prev,
                              [RECENT_GROUP_KEY]: !prev[RECENT_GROUP_KEY],
                            }));
                          }}
                        >
                          {CHEVRON_DOWN}
                        </button>
                        <button
                          type="button"
                          className="shell-switcher-group-toggle"
                          aria-expanded={!recentCollapsed}
                          onClick={() => {
                            setFoldOverrides((prev) => ({
                              ...prev,
                              [RECENT_GROUP_KEY]: !prev[RECENT_GROUP_KEY],
                            }));
                          }}
                        >
                          {CLOCK_ICON}
                          <span className="shell-switcher-group-name">Recent</span>
                        </button>
                      </div>
                      {!recentCollapsed &&
                        recentCanvases.map((c) => {
                          const isActive = c.id === activeCanvasId;
                          const label = c.title || "Untitled";
                          const spaceName =
                            spaceByCanvasId.get(c.id)?.name ?? (allSpaces.length > 0 ? PERSONAL_LABEL : null);
                          return (
                            <div key={`recent:${c.id}`} className="shell-switcher-item">
                              <div className={`shell-switcher-row${isActive ? " active" : ""}`}>
                                <button
                                  type="button"
                                  className="shell-switcher-row-btn"
                                  onClick={() => {
                                    closeDropdown();
                                    go(canvasPath(c.id));
                                  }}
                                >
                                  <span className="shell-switcher-check">{isActive ? CHECK_ICON : null}</span>
                                  <span className="shell-switcher-row-label" title={label}>
                                    {label}
                                  </span>
                                  {spaceName && (
                                    <span className="shell-switcher-row-space" title={spaceName}>
                                      {spaceName}
                                    </span>
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                    <div className="shell-switcher-divider" role="separator" />
                  </>
                );
              })()}

              {onHome && onSelectSpace && allSpaces.length > 0 && !trimmedQuery && (
                <button
                  type="button"
                  className={`shell-switcher-row${activeSpace === "all" ? " active" : ""}`}
                  aria-current={activeSpace === "all" ? "true" : undefined}
                  onClick={() => {
                    onSelectSpace("all");
                    closeDropdown();
                  }}
                >
                  <span className="shell-switcher-check">{activeSpace === "all" ? CHECK_ICON : null}</span>
                  <span className="shell-switcher-row-label">All workspaces</span>
                </button>
              )}

              {grouped.map((group) => {
                const defaultCollapsed = group.key !== activeGroupKey;
                const isCollapsed = !trimmedQuery && (foldOverrides[group.key] ?? defaultCollapsed);
                const canManage = group.space !== null && canManageSpace(group.space, actor.id);
                const canAddInGroup = canCreate && (group.space === null || canManage);
                const spaceId = group.space?.id ?? null;

                return (
                  <div key={group.key} className="shell-switcher-group">
                    <div className="shell-switcher-group-head">
                      <button
                        type="button"
                        className={`shell-switcher-fold${isCollapsed ? " folded" : ""}`}
                        aria-expanded={!isCollapsed}
                        aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${group.label}`}
                        disabled={Boolean(trimmedQuery)}
                        onClick={() => {
                          setFoldOverrides((prev) => ({
                            ...prev,
                            [group.key]: !(prev[group.key] ?? defaultCollapsed),
                          }));
                        }}
                      >
                        {CHEVRON_DOWN}
                      </button>
                      <button
                        type="button"
                        className="shell-switcher-group-toggle"
                        aria-expanded={onHome && onSelectSpace ? undefined : !isCollapsed}
                        onClick={() => {
                          if (onHome && onSelectSpace) {
                            onSelectSpace(spaceId ?? "personal");
                            closeDropdown();
                          } else {
                            setFoldOverrides((prev) => ({
                              ...prev,
                              [group.key]: !(prev[group.key] ?? defaultCollapsed),
                            }));
                          }
                        }}
                      >
                        {FOLDER_ICON}
                        <span className="shell-switcher-group-name">{group.label}</span>
                      </button>

                      {canManage && spaceId && (
                        <button
                          type="button"
                          className="shell-switcher-icon-btn"
                          title={`Manage ${group.label}`}
                          aria-label={`Manage ${group.label}`}
                          onClick={() => {
                            setMenuSpaceId((prev) => (prev === spaceId ? null : spaceId));
                            setConfirmDeleteSpaceId(null);
                            setRenamingSpaceId(null);
                          }}
                        >
                          ···
                        </button>
                      )}

                      {canAddInGroup && (
                        <button
                          type="button"
                          className="shell-switcher-icon-btn"
                          title={`New canvas in ${group.label}`}
                          aria-label={`New canvas in ${group.label}`}
                          disabled={busy}
                          onClick={() => void handleCreateCanvas("Untitled", spaceId)}
                        >
                          +
                        </button>
                      )}
                    </div>

                    {spaceId && renamingSpaceId === spaceId && (
                      <form
                        className="shell-switcher-inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameSpace(spaceId);
                        }}
                      >
                        <input
                          className="shell-switcher-inline-input"
                          aria-label="Rename workspace"
                          value={spaceDraft}
                          autoFocus
                          onChange={(e) => setSpaceDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setRenamingSpaceId(null);
                            }
                          }}
                        />
                        <button type="submit" className="shell-switcher-mini-btn" disabled={busy}>
                          Save
                        </button>
                      </form>
                    )}

                    {spaceId && menuSpaceId === spaceId && renamingSpaceId !== spaceId && (
                      <div className="shell-switcher-actions">
                        <button
                          type="button"
                          className="shell-switcher-mini-btn"
                          onClick={() => {
                            setRenamingSpaceId(spaceId);
                            setSpaceDraft(group.label);
                          }}
                        >
                          Rename
                        </button>
                        {onShareSpace && group.space && (
                          <button
                            type="button"
                            className="shell-switcher-mini-btn"
                            onClick={() => {
                              const target = group.space!;
                              closeDropdown();
                              onShareSpace(target);
                            }}
                          >
                            Share
                          </button>
                        )}
                        {confirmDeleteSpaceId === spaceId ? (
                          <button
                            type="button"
                            className="shell-switcher-mini-btn danger"
                            disabled={busy}
                            onClick={() => void handleDeleteSpace(spaceId)}
                          >
                            Confirm delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="shell-switcher-mini-btn danger"
                            onClick={() => setConfirmDeleteSpaceId(spaceId)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    )}

                    {!isCollapsed &&
                      group.canvases.map((c) => {
                        const isActive = c.id === activeCanvasId;
                        const isOwner = ownsCanvas(c, actor.id);
                        const label = c.title || "Untitled";
                        return (
                          <div key={c.id} className="shell-switcher-item">
                            {renamingCanvasId === c.id ? (
                              <form
                                className="shell-switcher-inline-form"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleRenameCanvas(c.id);
                                }}
                              >
                                <input
                                  className="shell-switcher-inline-input"
                                  aria-label="Rename canvas"
                                  value={canvasDraft}
                                  autoFocus
                                  onChange={(e) => setCanvasDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.stopPropagation();
                                      setRenamingCanvasId(null);
                                    }
                                  }}
                                />
                                <button type="submit" className="shell-switcher-mini-btn" disabled={busy}>
                                  Save
                                </button>
                              </form>
                            ) : (
                              <div className={`shell-switcher-row${isActive ? " active" : ""}`}>
                                <button
                                  type="button"
                                  className="shell-switcher-row-btn"
                                  aria-current={isActive ? "page" : undefined}
                                  onClick={() => {
                                    closeDropdown();
                                    go(canvasPath(c.id));
                                  }}
                                >
                                  <span className="shell-switcher-check">{isActive ? CHECK_ICON : null}</span>
                                  <span className="shell-switcher-row-label" title={label}>
                                    {label}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="shell-switcher-icon-btn"
                                  title={`Actions for ${label}`}
                                  aria-label={`Actions for ${label}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMenuCanvasId((prev) => (prev === c.id ? null : c.id));
                                    setConfirmDeleteCanvasId(null);
                                    setMovingCanvasId(null);
                                  }}
                                >
                                  ···
                                </button>
                              </div>
                            )}

                            {menuCanvasId === c.id && renamingCanvasId !== c.id && (
                              <div className="shell-switcher-actions">
                                {(isOwner || (isActive && atLeast(capability, "edit"))) && (
                                  <button
                                    type="button"
                                    className="shell-switcher-mini-btn"
                                    onClick={() => {
                                      setRenamingCanvasId(c.id);
                                      setCanvasDraft(label);
                                    }}
                                  >
                                    Rename
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="shell-switcher-mini-btn"
                                  onClick={() => {
                                    const target = {
                                      canvasId: c.id,
                                      title: c.title,
                                      sourceSpaceId: spaceByCanvasId.get(c.id)?.id ?? null,
                                    };
                                    closeDropdown();
                                    if (onCopyCanvas) onCopyCanvas(target);
                                    else useUiStore.getState().setCopyCanvasTarget(target);
                                  }}
                                >
                                  Copy
                                </button>
                                {isOwner && ownedSpaces.length > 0 && (
                                  <button
                                    type="button"
                                    className="shell-switcher-mini-btn"
                                    onClick={() => setMovingCanvasId((prev) => (prev === c.id ? null : c.id))}
                                  >
                                    Move
                                  </button>
                                )}
                                {isOwner && (
                                  <button
                                    type="button"
                                    className="shell-switcher-mini-btn"
                                    disabled={busy}
                                    onClick={() => void handleArchiveCanvas(c.id)}
                                  >
                                    Archive
                                  </button>
                                )}
                                {isOwner &&
                                  (confirmDeleteCanvasId === c.id ? (
                                    <button
                                      type="button"
                                      className="shell-switcher-mini-btn danger"
                                      disabled={busy}
                                      onClick={() => void handleDeleteCanvas(c.id)}
                                    >
                                      Confirm
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="shell-switcher-mini-btn danger"
                                      onClick={() => setConfirmDeleteCanvasId(c.id)}
                                    >
                                      Delete
                                    </button>
                                  ))}
                              </div>
                            )}

                            {movingCanvasId === c.id && (
                              <div className="shell-switcher-actions">
                                <button
                                  type="button"
                                  className="shell-switcher-mini-btn"
                                  disabled={busy || !spaceByCanvasId.has(c.id)}
                                  onClick={() => void handleMoveCanvas(c.id, null)}
                                >
                                  {PERSONAL_LABEL}
                                </button>
                                {ownedSpaces.map((s) => (
                                  <button
                                    key={s.id}
                                    type="button"
                                    className="shell-switcher-mini-btn"
                                    disabled={busy || spaceByCanvasId.get(c.id)?.id === s.id}
                                    onClick={() => void handleMoveCanvas(c.id, s.id)}
                                  >
                                    {s.name}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                );
              })}

              {grouped.length === 0 && (
                <div className="shell-switcher-empty">No matching canvases</div>
              )}
            </div>

            {canCreate && (
              <div className="shell-switcher-foot">
                {newSpaceOpen ? (
                  <form
                    className="shell-switcher-inline-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleCreateSpace();
                    }}
                  >
                    <input
                      className="shell-switcher-inline-input"
                      placeholder="Workspace name…"
                      aria-label="New workspace name"
                      value={newSpaceName}
                      autoFocus
                      onChange={(e) => setNewSpaceName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setNewSpaceOpen(false);
                          setNewSpaceName("");
                        }
                      }}
                    />
                    <button type="submit" className="shell-switcher-mini-btn" disabled={busy}>
                      Create
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="shell-switcher-new-space"
                    onClick={() => {
                      setErrMsg(null);
                      setNewSpaceOpen(true);
                    }}
                  >
                    {FOLDER_PLUS_ICON}
                    <span>New workspace</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {!inline && (
        <div className="shell-topnav-right">
          <button
            type="button"
            className="shell-topnav-btn"
            title="Command launcher (⌘K)"
            aria-label="Command launcher"
            onClick={() => setPaletteOpen("commands")}
          >
            ⌘K
          </button>
          <button
            type="button"
            className="shell-topnav-btn"
            title="Settings"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            Settings
          </button>
          <button
            type="button"
            className="shell-topnav-btn"
            title="Hide interface (⌘\)"
            aria-label="Hide interface"
            onClick={() => toggleUiHidden()}
          >
            ⌘\
          </button>
          {rightSlot}
        </div>
      )}
    </>
  );

  const portalledModal =
    settingsModal && typeof document !== "undefined" ? createPortal(settingsModal, document.body) : settingsModal;

  if (inline) {
    return (
      <>
        <nav className="shell-topnav-inline" aria-label="Workspace and canvas navigation">
          {navContent}
        </nav>
        {portalledModal}
      </>
    );
  }

  return (
    <>
      <div className="shell-topnav-wrap">
        <nav className="shell-topnav" aria-label="Workspace and canvas navigation">
          {navContent}
        </nav>
      </div>
      {portalledModal}
    </>
  );
}

export default TopNav;
