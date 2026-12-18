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

import "../components/canvas-list.css";
import { useUiStore } from "../stores/uiStore.ts";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Actor, MetaPatch, Canvas, Space } from "@isocan/core";
import {
  ago,
  canvasPath,
  faceMark,
  filterCanvases,
  inScope,
  isShelved,
  newCanvasId,
  newSince,
  opWords,
  ownsCanvas,
  ownsSpace,
  shelvePatch,
  sortCanvases,
  spaceNameRefusal,
  unshelvePatch,
  type TakedownNotice,
} from "@isocan/core";
import {
  HOME_FILTERS,
  HOME_FILTER_LABEL,
  HOME_SPACE_LIST_CAP,
  buildRecentCanvases,
  countHomeFilterMatches,
  filterCanvasesByChip,
  homeFilterQueryParam,
  parseCollapsedIds,
  parseHomeFilter,
  rankSpacesByActivity,
  serializeCollapsedIds,
  toggleCollapsedId,
  type CanvasActivityMap,
  type CanvasActivitySignal,
  type HomeFilter,
} from "@isocan/core/home-activity";
import { useInboxStore } from "../stores/inboxStore.ts";
import { readRecents, recentCanvases } from "../lib/recents.ts";
import {
  ApiError,
  fetchHomes,
  fetchPresenceWhere,
  fetchTakedowns,
  listCanvases,
  sendOp,
} from "../lib/api.ts";
import { withDeadline } from "../lib/deadline.ts";
import {
  addToSpace,
  createSpace,
  deleteSpace,
  listSpaces,
  removeFromSpace,
  renameSpace,
} from "../lib/api-access.ts";
import { moveCanvasBetweenSpaces } from "../lib/spacemove.ts";
import { GroupsPanel } from "../components/GroupsPanel.tsx";
import { HomeCanvasThumb } from "../components/HomeCanvasThumb.tsx";
import { CanvasEditor } from "../components/CanvasEditor.tsx";
import { HomeGlyph } from "../components/Glyphs.tsx";
import { useActorColors } from "../lib/colors.ts";
import { faceMarkClass, faceMarkStyle } from "../lib/face.ts";
import { useDismissOnOutside } from "../lib/dismiss.ts";
import { actorNameIn, useActorNames } from "../lib/names.ts";
import { useActorMarks } from "../lib/marks.ts";
import { isSingleHome, isSsoHome } from "../lib/faces.ts";
import type { WorkspaceSelection } from "../components/shell/TopNav.tsx";

const ShareDialog = lazy(() =>
  import("../components/ShareDialog.tsx").then((m) => ({ default: m.ShareDialog })),
);
const CopyCanvasDialog = lazy(() =>
  import("../components/CopyCanvasDialog.tsx").then((m) => ({ default: m.CopyCanvasDialog })),
);
const PublicCatalogue = lazy(() =>
  import("../components/PublicCatalogue.tsx").then((m) => ({ default: m.PublicCatalogue })),
);
const HomeInbox = lazy(() => import("../components/shell/HomeInbox.tsx"));
const TopNav = lazy(() => import("../components/shell/TopNav.tsx"));
const IdentityMenu = lazy(() => import("../components/IdentityMenu.tsx").then((m) => ({ default: m.IdentityMenu })));

const COLLAPSED_SPACES_KEY = "isocan.home.collapsedSpaces.v1";
const VIEW_MODE_KEY = "isocan.home.view.v1";
const HOME_CACHE_KEY_PREFIX = "isocan.home.cache.v1:";
const MAX_CACHED_CANVASES = 200;
const PERSONAL_LABEL = "Personal";
const LIST_READ_DEADLINE_MS = 10_000;
const SIDE_READ_DEADLINE_MS = 10_000;

interface CachedHomeData {
  canvases: Canvas[] | null;
  spaces: Space[];
}

function readHomeCache(actorId: string): CachedHomeData | null {
  try {
    const raw = localStorage.getItem(`${HOME_CACHE_KEY_PREFIX}${actorId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { canvases?: unknown; spaces?: unknown };
    const canvases =
      Array.isArray(parsed?.canvases) &&
      parsed.canvases.every((row) => row && typeof (row as { id?: unknown }).id === "string")
        ? (parsed.canvases as Canvas[])
        : null;
    const spaces =
      Array.isArray(parsed?.spaces) &&
      parsed.spaces.every((row) => row && typeof (row as { id?: unknown }).id === "string")
        ? (parsed.spaces as Space[])
        : [];
    if (canvases === null && spaces.length === 0) return null;
    return { canvases, spaces };
  } catch {
    return null;
  }
}

function writeHomeCache(actorId: string, patch: { canvases?: Canvas[]; spaces?: Space[] }): void {
  try {
    const key = `${HOME_CACHE_KEY_PREFIX}${actorId}`;
    const prev = readHomeCache(actorId);
    const next: CachedHomeData = {
      canvases: patch.canvases !== undefined ? patch.canvases.slice(0, MAX_CACHED_CANVASES) : (prev?.canvases ?? null),
      spaces: patch.spaces !== undefined ? patch.spaces : (prev?.spaces ?? []),
    };
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

function clearHomeCache(actorId: string): void {
  try {
    localStorage.removeItem(`${HOME_CACHE_KEY_PREFIX}${actorId}`);
  } catch {
    // Ignore storage restriction errors.
  }
}

type HomeViewMode = "grid" | "list";

function readViewMode(): HomeViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

const FOLDER_PLUS = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
    <path d="M8 7v3.2M6.4 8.6h3.2" />
  </svg>
);

const SEARCH_ICON = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.2 10.2 3.3 3.3" />
  </svg>
);

const GRID_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <rect x="2.5" y="2.5" width="4.4" height="4.4" rx="0.9" />
    <rect x="9.1" y="2.5" width="4.4" height="4.4" rx="0.9" />
    <rect x="2.5" y="9.1" width="4.4" height="4.4" rx="0.9" />
    <rect x="9.1" y="9.1" width="4.4" height="4.4" rx="0.9" />
  </svg>
);

const LIST_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <path d="M5.5 4.2h8M5.5 8h8M5.5 11.8h8M2.5 4.2h.5M2.5 8h.5M2.5 11.8h.5" />
  </svg>
);

const PENCIL_ICON = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 13.5l.8-2.8 7.5-7.5a1.2 1.2 0 0 1 1.7 0l.7.7a1.2 1.2 0 0 1 0 1.7l-7.5 7.5-2.8.8z" />
  </svg>
);

const SLIDERS_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
    <circle cx="5.5" cy="4.5" r="1.4" fill="var(--card)" />
    <circle cx="10.5" cy="8" r="1.4" fill="var(--card)" />
    <circle cx="6.5" cy="11.5" r="1.4" fill="var(--card)" />
  </svg>
);

const MENU_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M2.5 4.25h11M2.5 8h11M2.5 11.75h11" />
  </svg>
);

/**
 * OS1-aligned Home view: rich 16:9 lazy miniature canvas previews grouped by
 * workspace (`Personal` default bucket + owned/shared spaces), always-visible
 * filter chips wired to live presence, search, Grid/List toggle, multi-select,
 * inline workspace rename, per-workspace `+ New canvas`, clean `···` card menus,
 * zero hover-expanding overlays, and a quiet bottom-left Settings button.
 */
export function CanvasListPage({
  actor,
  onIdentity,
}: {
  actor: Actor;
  onIdentity: (actor: Actor | null) => void;
}) {
  const navigate = useNavigate();
  const colors = useActorColors();
  const marks = useActorMarks();
  const names = useActorNames();
  const inboxOn = useUiStore((s) => s.experiments.includes("inbox"));
  const lensOn = useUiStore((s) => s.experiments.includes("lens"));
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);

  const [canvases, setCanvases] = useState<Canvas[] | null>(() => readHomeCache(actor.id)?.canvases ?? null);
  const [listError, setListError] = useState<string | null>(null);
  const [spaces, setSpaces] = useState<Space[]>(() => readHomeCache(actor.id)?.spaces ?? []);
  const prevActorIdRef = useRef(actor.id);
  useEffect(() => {
    if (prevActorIdRef.current === actor.id) return;
    prevActorIdRef.current = actor.id;
    const cached = readHomeCache(actor.id);
    setCanvases(cached?.canvases ?? null);
    setSpaces(cached?.spaces ?? []);
  }, [actor.id]);
  const [workingIds, setWorkingIds] = useState<Set<string>>(() => new Set());
  const [takenDown, setTakenDown] = useState<Map<string, TakedownNotice>>(new Map());
  const [birthHome, setBirthHome] = useState<string | null>(null);

  const [activeSpace, setActiveSpace] = useState<WorkspaceSelection>("all");
  const [viewMode, setViewMode] = useState<HomeViewMode>(() => readViewMode());
  const [query, setQuery] = useState("");
  const [activeChip, setActiveChip] = useState<HomeFilter>(() => {
    try {
      return parseHomeFilter(new URLSearchParams(window.location.search).get("filter"));
    } catch {
      return "all";
    }
  });
  const [collapsedSpaces, setCollapsedSpaces] = useState<string[]>(() => {
    try {
      return parseCollapsedIds(localStorage.getItem(COLLAPSED_SPACES_KEY));
    } catch {
      return [];
    }
  });

  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [createNote, setCreateNote] = useState<{ kind: "error" | "elsewhere"; text: string } | null>(null);
  const [justMade, setJustMade] = useState<string | null>(null);
  const [spaceNote, setSpaceNote] = useState<string | null>(null);

  const [naming, setNaming] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [renamingSpaceId, setRenamingSpaceId] = useState<string | null>(null);
  const [spaceDraft, setSpaceDraft] = useState("");
  const [confirmDeleteSpaceId, setConfirmDeleteSpaceId] = useState<string | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const sharingRef = useDismissOnOutside<HTMLDivElement>(sharing !== null, () => setSharing(null));
  const [over, setOver] = useState<string | null | undefined>(undefined);

  const [menuCardKey, setMenuCardKey] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [copying, setCopying] = useState<{ canvasId: string; title: string; sourceSpaceId?: string | null } | null>(null);
  const cardMenuRef = useDismissOnOutside<HTMLDivElement>(menuCardKey !== null, () => {
    setMenuCardKey(null);
    setConfirmingDelete(null);
    setMoving(null);
  });

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const bulkMoveRef = useDismissOnOutside<HTMLDivElement>(bulkMoveOpen, () => setBulkMoveOpen(false));
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
    setConfirmBulkDelete(false);
    setBulkMoveOpen(false);
  }, [query, activeChip, activeSpace]);

  const [identityOpen, setIdentityOpen] = useState(false);
  const whoRef = useDismissOnOutside<HTMLDivElement>(identityOpen, () => setIdentityOpen(false));
  const [homeMenuOpen, setHomeMenuOpen] = useState(false);
  const homeMenuRef = useDismissOnOutside<HTMLDivElement>(homeMenuOpen, () => setHomeMenuOpen(false));
  const [groupsOpen, setGroupsOpen] = useState(false);
  const groupsRef = useDismissOnOutside<HTMLDivElement>(groupsOpen, () => setGroupsOpen(false));

  const asked = useRef(0);
  const refresh = useCallback(() => {
    const turn = ++asked.current;
    const current = () => asked.current === turn;
    const actorId = actor.id;
    void withDeadline(SIDE_READ_DEADLINE_MS, "the spaces did not answer", listSpaces).then(
      (answer) => {
        if (!current()) return;
        setSpaces(answer.spaces);
        writeHomeCache(actorId, { spaces: answer.spaces });
      },
      (err: unknown) => {
        if (!current()) return;
        const drop = err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404);
        if (drop) {
          setSpaces([]);
          writeHomeCache(actorId, { spaces: [] });
        } else {
          setSpaces((prev) => (prev.length > 0 ? prev : []));
        }
      },
    );
    void withDeadline(SIDE_READ_DEADLINE_MS, "the takedowns did not answer", (signal) => fetchTakedowns(undefined, signal)).then(
      (down) => { if (current()) setTakenDown(new Map(down.map((row) => [row.canvasId, row]))); },
      () => { if (current()) setTakenDown(new Map()); },
    );
    void withDeadline(SIDE_READ_DEADLINE_MS, "presence did not answer", (signal) =>
      fetchPresenceWhere(signal),
    ).then(
      (answer) => {
        if (!current()) return;
        const active = new Set<string>();
        for (const row of answer.where ?? []) {
          if (row.status || row.kind === "cli") active.add(row.canvasId);
        }
        setWorkingIds(active);
      },
      () => {
        if (current()) setWorkingIds(new Set());
      },
    );
    return withDeadline(
      LIST_READ_DEADLINE_MS,
      `the canvases could not be read — this home did not answer in ${LIST_READ_DEADLINE_MS / 1000}s`,
      listCanvases,
    ).then(
      (found) => {
        if (current()) {
          setCanvases(found);
          setListError(null);
          writeHomeCache(actorId, { canvases: found });
        }
        return found;
      },
      (err: unknown) => {
        const authError = err instanceof ApiError && (err.status === 401 || err.status === 403);
        if (authError) {
          clearHomeCache(actorId);
        }
        const fallback = recentCanvases();
        if (current()) {
          if (authError) {
            setCanvases(fallback);
          } else {
            setCanvases((prev) => (prev && prev.length > 0 ? prev : fallback));
          }
          setListError(err instanceof Error ? err.message : "the canvases could not be read");
        }
        return fallback;
      },
    );
  }, [actor.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (isSingleHome()) return;
    let live = true;
    void fetchHomes().then(
      (homes) => {
        if (live) setBirthHome(homes.birth);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!justMade) return;
    const node = document.querySelector(".canvas-card.just-made");
    if (!node) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
  }, [justMade, canvases]);

  useEffect(() => {
    if (!justMade) return;
    const t = setTimeout(() => setJustMade(null), 2600);
    return () => clearTimeout(t);
  }, [justMade]);

  const chooseViewMode = (mode: HomeViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage errors.
    }
  };

  const chooseChip = (next: HomeFilter) => {
    setActiveChip(next);
    try {
      const url = new URL(window.location.href);
      const param = homeFilterQueryParam(next);
      if (param) url.searchParams.set("filter", param);
      else url.searchParams.delete("filter");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // Ignore history restrictions in non-browser environments.
    }
  };

  const toggleSpaceCollapse = (spaceKey: string) => {
    setConfirmBulkDelete(false);
    setCollapsedSpaces((prev) => {
      const next = toggleCollapsedId(prev, spaceKey);
      try {
        localStorage.setItem(COLLAPSED_SPACES_KEY, serializeCollapsedIds(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  const inboxStore = useInboxStore();
  const openedAtById = useMemo(() => {
    const map = new Map<string, number>();
    if (!canvases) return map;
    for (const r of readRecents()) {
      if (!r.lastOpenedAt) continue;
      const ms = Date.parse(r.lastOpenedAt);
      if (Number.isFinite(ms)) map.set(r.id, ms);
    }
    return map;
  }, [canvases]);

  const activitySignals = useMemo<CanvasActivityMap>(() => {
    const unreadIds = new Set<string>();
    if (inboxStore.actorId === actor.id && inboxStore.data) {
      for (const entry of newSince(inboxStore.data.entries, inboxStore.data.marks)) {
        unreadIds.add(entry.canvasId);
      }
    }
    const map: Record<string, CanvasActivitySignal> = {};
    for (const canvas of canvases ?? []) {
      const working = workingIds.has(canvas.id);
      const needsYou = unreadIds.has(canvas.id);
      const shared = !ownsCanvas(canvas, actor.id);
      const lastOpenedAt = openedAtById.get(canvas.id);
      if (working || needsYou || shared || lastOpenedAt !== undefined) {
        map[canvas.id] = {
          ...(working ? { working: true } : {}),
          ...(needsYou ? { needsYou: true } : {}),
          ...(shared ? { shared: true } : {}),
          ...(lastOpenedAt !== undefined ? { lastOpenedAt } : {}),
        };
      }
    }
    return map;
  }, [canvases, actor.id, inboxStore.actorId, inboxStore.data, workingIds, openedAtById]);

  const filterCounts = useMemo(
    () => countHomeFilterMatches(canvases ?? [], activitySignals),
    [canvases, activitySignals],
  );

  const filtering = query.trim() !== "" || activeChip !== "all";
  const baseShown = useMemo(
    () =>
      sortCanvases(
        filterCanvases(
          (canvases ?? []).filter((one) => inScope(one, activeChip === "archived" ? "all" : "live")),
          query,
        ),
        "recent",
      ),
    [canvases, query, activeChip],
  );
  const shown = useMemo(
    () => (activeChip === "all" ? baseShown : filterCanvasesByChip(baseShown, activeChip, activitySignals)),
    [baseShown, activeChip, activitySignals],
  );

  const spaceOf = useMemo(() => {
    const map = new Map<string, Space>();
    for (const space of spaces) for (const id of space.canvasIds) map.set(id, space);
    return map;
  }, [spaces]);

  const mine = useMemo(
    () => spaces.filter((space) => ownsSpace(space, actor.id) || space.capability === "own"),
    [spaces, actor.id],
  );

  const recentStrip = useMemo(() => {
    if (filtering || activeSpace !== "all") return [];
    const cap = viewMode === "list" ? Math.min(6, HOME_SPACE_LIST_CAP) : 4;
    return buildRecentCanvases(canvases ?? [], activitySignals, cap);
  }, [filtering, activeSpace, viewMode, canvases, activitySignals]);

  const sections = useMemo(() => {
    const ordered = rankSpacesByActivity(spaces, canvases ?? [], activitySignals);
    const byGroup = new Map<string | null, Canvas[]>(ordered.map((space) => [space.id, []]));
    byGroup.set(null, []);
    for (const canvas of shown) {
      byGroup.get(spaceOf.get(canvas.id)?.id ?? null)!.push(canvas);
    }
    const all: Array<{ key: string; label: string; space: Space | null; canvases: Canvas[] }> = [
      { key: "personal", label: PERSONAL_LABEL, space: null, canvases: byGroup.get(null)! },
      ...ordered.map((space) => ({ key: space.id, label: space.name, space, canvases: byGroup.get(space.id)! })),
    ];
    if (activeSpace === "personal") return all.filter((g) => g.space === null);
    if (activeSpace !== "all") return all.filter((g) => g.space?.id === activeSpace);
    return all.filter((g) => g.canvases.length > 0 || !filtering);
  }, [spaces, canvases, shown, spaceOf, activitySignals, activeSpace, filtering]);

  async function quickCreate(spaceId: string | null): Promise<void> {
    const token = spaceId ?? "personal";
    if (creatingIn !== null) return;
    setCreatingIn(token);
    setCreateNote(null);
    const canvasId = newCanvasId();
    try {
      await sendOp(
        null,
        actor,
        { type: "project.create", canvasId, title: "Untitled" },
        undefined,
        undefined,
        spaceId ?? undefined,
      );
    } catch (err) {
      setCreateNote({
        kind: "error",
        text: err instanceof Error ? err.message : "that canvas could not be created",
      });
      setCreatingIn(null);
      return;
    }
    const found = await refresh();
    setCreatingIn(null);
    if (found.some((c) => c.id === canvasId)) {
      setJustMade(canvasId);
      navigate(canvasPath(canvasId));
      return;
    }
    setCreateNote({
      kind: "elsewhere",
      text: birthHome
        ? `Created at ${new URL(birthHome).host} — new canvases are born there, so it will not appear in this list.`
        : "Created, but not at this address — new canvases are born at this daemon's home, so it will not appear in this list.",
    });
  }

  async function move(canvas: Canvas, to: Space | null): Promise<void> {
    const from = spaceOf.get(canvas.id) ?? null;
    setMoving(null);
    setMenuCardKey(null);
    setSpaceNote(null);
    if ((from?.id ?? null) === (to?.id ?? null)) return;
    const outcome = await moveCanvasBetweenSpaces({
      canvasId: canvas.id,
      actorId: actor.id,
      from,
      toId: to?.id ?? null,
      removeFromSpace,
      addToSpace,
    });
    if (!outcome.ok) {
      const reason = outcome.err instanceof ApiError ? outcome.err.message : "that canvas could not be moved";
      const label = canvas.title || "Untitled";
      if (outcome.rolledBack && from) {
        setSpaceNote(`Could not move ${label} (${reason}); put it back in ${from.name}.`);
      } else if (outcome.orphanedFrom) {
        setSpaceNote(
          `Could not move ${label} (${reason}), and restoring it to ${outcome.orphanedFrom} failed — it is now in ${PERSONAL_LABEL}.`,
        );
      } else {
        setSpaceNote(reason);
      }
    }
    await refresh();
  }

  async function makeSpace(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const name = spaceName.trim();
    if (!name) return;
    setSpaceNote(null);
    try {
      await createSpace(name, actor.id);
      setSpaceName("");
      setNaming(false);
    } catch (err) {
      setSpaceNote(err instanceof Error ? err.message : "that workspace could not be made");
    }
    await refresh();
  }

  async function saveSpaceRename(space: Space): Promise<void> {
    const refusal = spaceNameRefusal(spaceDraft);
    if (refusal) {
      setSpaceNote(refusal);
      return;
    }
    setSpaceNote(null);
    try {
      await renameSpace(space.id, spaceDraft.trim(), actor.id);
      setRenamingSpaceId(null);
    } catch (err) {
      setSpaceNote(err instanceof Error ? err.message : "that workspace could not be renamed");
    }
    await refresh();
  }

  async function removeSpace(space: Space): Promise<void> {
    setSpaceNote(null);
    setConfirmDeleteSpaceId(null);
    try {
      await deleteSpace(space.id, actor.id);
      if (activeSpace === space.id) setActiveSpace("all");
    } catch (err) {
      setSpaceNote(err instanceof Error ? err.message : "that workspace could not be deleted");
    }
    await refresh();
  }

  async function edit(canvas: Canvas, patch: MetaPatch) {
    await sendOp(canvas.id, actor, { type: "project.update", patch });
    setEditing(null);
    setMenuCardKey(null);
    await refresh();
  }

  async function toggleArchive(canvas: Canvas) {
    await edit(canvas, isShelved(canvas) ? unshelvePatch() : shelvePatch(new Date().toISOString()));
  }

  async function remove(canvas: Canvas) {
    await sendOp(canvas.id, actor, { type: "project.delete" });
    setConfirmingDelete(null);
    setMenuCardKey(null);
    setSelectedIds((prev) => {
      if (!prev.has(canvas.id)) return prev;
      const next = new Set(prev);
      next.delete(canvas.id);
      return next;
    });
    await refresh();
  }

  function toggleSelect(canvasId: string): void {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(canvasId)) next.delete(canvasId);
      else next.add(canvasId);
      return next;
    });
  }

  const renderedIds = useMemo(() => {
    const visible = new Set<string>();
    for (const c of recentStrip) visible.add(c.id);
    for (const group of sections) {
      if (!filtering && collapsedSpaces.includes(group.key)) continue;
      for (const c of group.canvases) visible.add(c.id);
    }
    return visible;
  }, [recentStrip, sections, filtering, collapsedSpaces]);

  const selectedVisible = useMemo(
    () => shown.filter((c) => selectedIds.has(c.id) && renderedIds.has(c.id)),
    [shown, selectedIds, renderedIds],
  );
  const allSelectedShelved =
    selectedVisible.length > 0 && selectedVisible.every((c) => isShelved(c));
  const ownedSelected = useMemo(
    () => selectedVisible.filter((c) => ownsCanvas(c, actor.id)),
    [selectedVisible, actor.id],
  );

  async function runBulkArchive(): Promise<void> {
    if (bulkBusy || selectedVisible.length === 0) return;
    setBulkBusy(true);
    setConfirmBulkDelete(false);
    setSpaceNote(null);
    const unarchiving = allSelectedShelved;
    const targets = selectedVisible.filter((c) =>
      unarchiving ? isShelved(c) : !isShelved(c),
    );
    const failed = new Set<string>();
    let done = 0;
    try {
      const patch = unarchiving ? unshelvePatch() : shelvePatch(new Date().toISOString());
      for (const c of targets) {
        try {
          await sendOp(c.id, actor, { type: "project.update", patch });
          done += 1;
        } catch {
          failed.add(c.id);
        }
      }
      if (failed.size > 0) {
        setSpaceNote(
          `${unarchiving ? "Unarchived" : "Archived"} ${done} of ${targets.length} canvases — ${failed.size} failed.`,
        );
      }
      setSelectedIds(failed);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  async function runBulkMove(target: Space | null): Promise<void> {
    if (bulkBusy || selectedVisible.length === 0) return;
    setBulkBusy(true);
    setBulkMoveOpen(false);
    setConfirmBulkDelete(false);
    setSpaceNote(null);
    const skipped = selectedVisible.length - ownedSelected.length;
    const targets = ownedSelected.filter(
      (c) => (spaceOf.get(c.id)?.id ?? null) !== (target?.id ?? null),
    );
    const failed = new Set<string>();
    let done = 0;
    let restored = 0;
    let orphaned = 0;
    try {
      for (const c of targets) {
        const from = spaceOf.get(c.id) ?? null;
        const outcome = await moveCanvasBetweenSpaces({
          canvasId: c.id,
          actorId: actor.id,
          from,
          toId: target?.id ?? null,
          removeFromSpace,
          addToSpace,
        });
        if (outcome.ok) {
          done += 1;
        } else {
          failed.add(c.id);
          if (outcome.rolledBack) restored += 1;
          else if (outcome.orphanedFrom) orphaned += 1;
        }
      }
      if (failed.size > 0 || skipped > 0) {
        const parts: string[] = [];
        if (failed.size > 0) parts.push(`Moved ${done} of ${targets.length} canvases (${failed.size} failed)`);
        if (restored > 0) parts.push(`put ${restored} back in their original workspace`);
        if (orphaned > 0) parts.push(`${orphaned} could not be restored and are now in ${PERSONAL_LABEL}`);
        if (skipped > 0) parts.push(`skipped ${skipped} you do not own`);
        setSpaceNote(parts.join("; "));
      }
      setSelectedIds(failed);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  async function runBulkDelete(): Promise<void> {
    if (bulkBusy || selectedVisible.length === 0) return;
    setBulkBusy(true);
    setConfirmBulkDelete(false);
    setSpaceNote(null);
    const skipped = selectedVisible.length - ownedSelected.length;
    const failed = new Set<string>();
    let done = 0;
    try {
      for (const c of ownedSelected) {
        try {
          await sendOp(c.id, actor, { type: "project.delete" });
          done += 1;
        } catch {
          failed.add(c.id);
        }
      }
      if (failed.size > 0 || skipped > 0) {
        const parts: string[] = [];
        if (failed.size > 0) parts.push(`Deleted ${done} of ${ownedSelected.length} canvases (${failed.size} failed)`);
        if (skipped > 0) parts.push(`skipped ${skipped} you do not own`);
        setSpaceNote(parts.join("; "));
      }
      setSelectedIds(failed);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  const dropOn = (space: Space | null) => (e: React.DragEvent) => {
    e.preventDefault();
    setOver(undefined);
    const canvasId = e.dataTransfer.getData("text/isocan-canvas");
    const canvas = canvases?.find((c) => c.id === canvasId);
    if (canvas) void move(canvas, space);
  };

  const homeMenuButton = (
    <div className="identity-anchor" ref={homeMenuRef}>
      <button
        type="button"
        className={`btn drawer-handle${homeMenuOpen ? " active" : ""}`}
        aria-label="Home menu"
        aria-haspopup="menu"
        aria-expanded={homeMenuOpen}
        onClick={() => setHomeMenuOpen((prev) => !prev)}
      >
        {MENU_ICON}
      </button>
      {homeMenuOpen && (
        <div className="home-card-menu home-nav-menu" role="menu" aria-label="Home menu">
          <button
            type="button"
            role="menuitem"
            className="home-card-menu-row"
            onClick={() => {
              setHomeMenuOpen(false);
              setGroupsOpen(true);
            }}
          >
            Groups…
          </button>
          {lensOn && (
            <Link className="home-card-menu-row" to="/lens" role="menuitem" onClick={() => setHomeMenuOpen(false)}>
              Lens
            </Link>
          )}
          <button
            type="button"
            role="menuitem"
            className="home-card-menu-row"
            onClick={() => {
              setHomeMenuOpen(false);
              setSettingsOpen(true);
            }}
          >
            Settings…
          </button>
        </div>
      )}
    </div>
  );

  function renderCard(canvas: Canvas, sectionKey: string) {
    const cardKey = `${sectionKey}:${canvas.id}`;
    const down = takenDown.get(canvas.id) ?? null;
    const holder = spaceOf.get(canvas.id) ?? null;
    const badgeLabel = holder ? holder.name : PERSONAL_LABEL;
    const isSelected = selectedIds.has(canvas.id);
    const menuOpen = menuCardKey === cardKey;
    const relTime = ago(canvas.updatedAt, nowMs) || "just now";
    const exactTime = canvas.updatedAt ? new Date(canvas.updatedAt).toLocaleString() : "";
    const isWorking = workingIds.has(canvas.id);
    const opLabel = opWords(canvas.lastOp);
    const listLayout = viewMode === "list";

    return (
      <div
        className={`canvas-card${listLayout ? " is-list" : ""}${justMade === canvas.id ? " just-made" : ""}${
          down ? " taken-down" : ""
        }${isSelected ? " is-selected" : ""}`}
        key={cardKey}
        draggable={!down}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/isocan-canvas", canvas.id);
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        {editing === cardKey ? (
          <div className="home-card-edit">
            <CanvasEditor
              title={canvas.title ?? ""}
              description={canvas.description ?? ""}
              onSave={(patch) => edit(canvas, patch)}
              onCancel={() => setEditing(null)}
            />
          </div>
        ) : (
          <>
            {!down && (
              <label
                className={`home-card-check${isSelected || selectedVisible.length > 0 ? " visible" : ""}`}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${canvas.title || "Untitled"}`}
                  checked={isSelected}
                  onChange={() => toggleSelect(canvas.id)}
                />
              </label>
            )}

            {down ? (
              <div className="card-open">
                <HomeCanvasThumb
                  canvasId={canvas.id}
                  title={canvas.title}
                  updatedAt={canvas.updatedAt}
                  compact={listLayout}
                  disabled
                />
                <div className="home-card-body">
                  <h3>{canvas.title || "Untitled"}</h3>
                  <div className="card-taken-down">{down.sentence}</div>
                  <div className="meta">Nothing has been erased, and it can be brought back.</div>
                </div>
              </div>
            ) : (
              <Link className="card-open" to={canvasPath(canvas.id)}>
                <HomeCanvasThumb
                  canvasId={canvas.id}
                  title={canvas.title}
                  updatedAt={canvas.updatedAt}
                  compact={listLayout}
                />
                <div className="home-card-body">
                  <h3>
                    <span className="home-card-title">{canvas.title || "Untitled"}</span>
                    {isShelved(canvas) && <span className="shelf-tag">Archived</span>}
                    {isWorking && <span className="home-working-dot" title="Active now" />}
                  </h3>
                  <div className="meta">
                    <span className="home-space-badge">{badgeLabel}</span>
                    <span
                      title={
                        exactTime
                          ? `${actorNameIn(names, canvas.updatedBy)} ${opLabel ?? "edited"} · ${exactTime}`
                          : undefined
                      }
                    >
                      Edited {relTime}
                    </span>
                  </div>
                </div>
              </Link>
            )}

            <div className={`home-card-menu-anchor${menuOpen ? " open" : ""}`} ref={menuOpen ? cardMenuRef : undefined}>
              <button
                type="button"
                className="home-card-menu-btn"
                aria-label={`Actions for ${canvas.title || "Untitled"}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuCardKey((prev) => (prev === cardKey ? null : cardKey));
                  setConfirmingDelete(null);
                  setMoving(null);
                }}
              >
                ···
              </button>
              {menuOpen && (
                <div
                  className="home-card-menu"
                  role="menu"
                  aria-label="Canvas actions"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setMenuCardKey(null);
                      setConfirmingDelete(null);
                      setMoving(null);
                    }
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="home-card-menu-row"
                    onClick={() => {
                      setEditing(cardKey);
                      setMenuCardKey(null);
                    }}
                  >
                    Rename
                  </button>
                  {!down && (
                    <button
                      type="button"
                      role="menuitem"
                      className="home-card-menu-row"
                      onClick={() => {
                        setCopying({
                          canvasId: canvas.id,
                          title: canvas.title,
                          sourceSpaceId: holder?.id ?? null,
                        });
                        setMenuCardKey(null);
                        setConfirmingDelete(null);
                        setMoving(null);
                      }}
                    >
                      Copy…
                    </button>
                  )}
                  {ownsCanvas(canvas, actor.id) && (mine.length > 0 || holder !== null) && (
                    <button
                      type="button"
                      role="menuitem"
                      className="home-card-menu-row"
                      aria-expanded={moving === cardKey}
                      onClick={() => setMoving((prev) => (prev === cardKey ? null : cardKey))}
                    >
                      Move to workspace…
                    </button>
                  )}
                  {moving === cardKey && (
                    <div className="home-card-move-list">
                      <button
                        type="button"
                        className="home-card-menu-row"
                        disabled={!holder}
                        onClick={() => void move(canvas, null)}
                      >
                        {PERSONAL_LABEL}
                      </button>
                      {mine.map((space) => (
                        <button
                          key={space.id}
                          type="button"
                          className="home-card-menu-row"
                          disabled={holder?.id === space.id}
                          onClick={() => void move(canvas, space)}
                        >
                          {space.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="home-card-menu-row"
                    onClick={() => void toggleArchive(canvas)}
                  >
                    {isShelved(canvas) ? "Unarchive" : "Archive"}
                  </button>
                  {confirmingDelete === cardKey ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="home-card-menu-row danger"
                      onClick={() => void remove(canvas)}
                    >
                      Really delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      className="home-card-menu-row danger"
                      onClick={() => setConfirmingDelete(cardKey)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="canvases-page">
      <div className="canvases-head">
        <div className="canvases-head-left">
          <div className="bar-cluster floats canvases-head-nav">
            <Suspense
              fallback={
                <span className="home-mark" aria-hidden>
                  <HomeGlyph size={14} />
                </span>
              }
            >
              <TopNav
                inline
                actor={actor}
                moreSlot={homeMenuButton}
                canvases={canvases ?? []}
                spaces={spaces}
                activeSpace={activeSpace}
                onSelectSpace={setActiveSpace}
                onSpacesChanged={() => void refresh()}
                onCanvasesChanged={() => void refresh()}
                onCopyCanvas={(target) => setCopying(target)}
                onShareSpace={(space) => setSharing(space.id)}
              />
            </Suspense>
          </div>
          {groupsOpen && (
            <div className="identity-anchor" ref={groupsRef}>
              <div className="identity-popover share-popover">
                <GroupsPanel actor={actor} onClose={() => setGroupsOpen(false)} />
              </div>
            </div>
          )}
        </div>

        <div className="canvases-head-actions">
          <div className="who" ref={whoRef}>
            <button
              className={`who-btn${identityOpen ? " active" : ""}`}
              aria-label={actor.name}
              title={
                isSsoHome()
                  ? `${actor.name} — rename yourself`
                  : `${actor.name} — rename yourself, or enter as someone else`
              }
              onClick={() => setIdentityOpen(!identityOpen)}
            >
              <span className={faceMarkClass(marks, actor)} style={faceMarkStyle(colors, actor)}>
                {faceMark(marks, actor)}
              </span>
              <span className="who-name">{actor.name}</span>
            </button>
            {identityOpen && (
              <div className="identity-popover">
                <Suspense fallback={null}>
                  <IdentityMenu
                    actor={actor}
                    canvasId={null}
                    onIdentity={onIdentity}
                    onClose={() => setIdentityOpen(false)}
                  />
                </Suspense>
              </div>
            )}
          </div>
        </div>
      </div>

      <header className="home-hero">
        <div className="home-hero-copy">
          <h1 className="home-title">Home</h1>
          <p className="home-subtitle">Your workspaces and canvases, ready when you are.</p>
        </div>
        <div className="home-hero-actions">
          {naming ? (
            <form className="canvas-space-new" onSubmit={makeSpace}>
              <input
                className="text-input"
                placeholder="Name a new workspace…"
                aria-label="Name a new workspace"
                value={spaceName}
                autoFocus
                onChange={(e) => setSpaceName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setNaming(false);
                    setSpaceName("");
                  }
                }}
              />
              <button className="btn primary" type="submit" disabled={!spaceName.trim()}>
                Create
              </button>
            </form>
          ) : (
            <button type="button" className="home-pill-btn" onClick={() => setNaming(true)}>
              {FOLDER_PLUS}
              <span>New workspace</span>
            </button>
          )}
        </div>
      </header>

      <div className="home-toolbar">
        <div className="home-filter-chips" role="group" aria-label="Quick filters">
          {HOME_FILTERS.map((chip) => {
            const count =
              chip === "all"
                ? filterCounts.all
                : chip === "working"
                  ? filterCounts.working
                  : chip === "needs-you"
                    ? filterCounts.needsYou
                    : chip === "shared"
                      ? filterCounts.shared
                      : filterCounts.archived;
            const suffix = chip === "working" || chip === "needs-you" ? ` (${count})` : "";
            return (
              <button
                key={chip}
                type="button"
                className={`home-filter-chip${activeChip === chip ? " on" : ""}`}
                aria-pressed={activeChip === chip}
                onClick={() => chooseChip(chip)}
              >
                {HOME_FILTER_LABEL[chip]}
                {suffix}
              </button>
            );
          })}
        </div>

        <div className="home-toolbar-right">
          <label className="home-search">
            <span className="home-search-icon">{SEARCH_ICON}</span>
            <input
              className="canvas-filter"
              type="search"
              placeholder="Search canvases"
              aria-label="Search canvases"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="home-view-toggle" role="group" aria-label="View layout">
            <button
              type="button"
              className={`home-view-btn${viewMode === "grid" ? " on" : ""}`}
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              onClick={() => chooseViewMode("grid")}
            >
              {GRID_ICON}
            </button>
            <button
              type="button"
              className={`home-view-btn${viewMode === "list" ? " on" : ""}`}
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              onClick={() => chooseViewMode("list")}
            >
              {LIST_ICON}
            </button>
          </div>
        </div>
      </div>

      {selectedVisible.length > 0 && (
        <div className="home-bulk-bar" role="region" aria-label="Selected canvases actions">
          <span>{selectedVisible.length} selected</span>
          {mine.length > 0 && ownedSelected.length > 0 && (
            <div className="identity-anchor" ref={bulkMoveRef}>
              <button
                type="button"
                className="home-pill-btn"
                disabled={bulkBusy}
                onClick={() => {
                  setConfirmBulkDelete(false);
                  setBulkMoveOpen((prev) => !prev);
                }}
              >
                Move to workspace…
              </button>
              {bulkMoveOpen && (
                <div className="home-card-menu home-nav-menu">
                  <button type="button" className="home-card-menu-row" onClick={() => void runBulkMove(null)}>
                    {PERSONAL_LABEL}
                  </button>
                  {mine.map((space) => (
                    <button
                      key={space.id}
                      type="button"
                      className="home-card-menu-row"
                      onClick={() => void runBulkMove(space)}
                    >
                      {space.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button type="button" className="home-pill-btn" disabled={bulkBusy} onClick={() => void runBulkArchive()}>
            {allSelectedShelved ? "Unarchive" : "Archive"}
          </button>
          {ownedSelected.length > 0 && (
            confirmBulkDelete ? (
              <>
                <button
                  type="button"
                  className="home-pill-btn danger"
                  disabled={bulkBusy}
                  onClick={() => void runBulkDelete()}
                >
                  Really delete {ownedSelected.length}?
                </button>
                <button
                  type="button"
                  className="home-pill-btn"
                  disabled={bulkBusy}
                  onClick={() => setConfirmBulkDelete(false)}
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                className="home-pill-btn danger"
                disabled={bulkBusy}
                onClick={() => {
                  setBulkMoveOpen(false);
                  setConfirmBulkDelete(true);
                }}
              >
                Delete
              </button>
            )
          )}
          <button
            type="button"
            className="home-pill-btn"
            onClick={() => {
              setSelectedIds(new Set());
              setConfirmBulkDelete(false);
              setBulkMoveOpen(false);
            }}
          >
            Clear
          </button>
        </div>
      )}

      {inboxOn && (
        <Suspense fallback={null}><HomeInbox actor={actor} canvases={canvases ?? []} /></Suspense>
      )}

      {createNote && (
        <p className={`create-note${createNote.kind === "error" ? " bad" : ""}`}>
          {createNote.text}
          {createNote.kind === "elsewhere" && birthHome && (
            <>
              {" "}
              <a href={birthHome} target="_blank" rel="noreferrer">
                Open {new URL(birthHome).host}
              </a>
            </>
          )}
        </p>
      )}
      {spaceNote && <p className="canvases-error">{spaceNote}</p>}
      {listError && <p className="canvases-error">{listError}</p>}

      {recentStrip.length > 0 && (
        <section className="home-recent-section" aria-label="Recent canvases">
          <div className="canvas-space-head">
            <h2>Recent</h2>
          </div>
          <div className={`canvas-grid${viewMode === "list" ? " is-list" : ""}`}>
            {recentStrip.map((canvas) => renderCard(canvas, "recent"))}
          </div>
        </section>
      )}

      {query.trim() !== "" && shown.length === 0 && (
        <p className="canvas-none">
          Nothing matches “{query.trim()}”.{" "}
          <button className="home-pill-btn" onClick={() => setQuery("")}>
            Clear the filter
          </button>
        </p>
      )}

      {sections.map(({ key, label, space, canvases: held }) => {
        const isCollapsed = !filtering && collapsedSpaces.includes(key);
        const canOwnSpace = space !== null && (ownsSpace(space, actor.id) || space.capability === "own");
        const canCreateHere = space === null || canOwnSpace;
        const isRenaming = space !== null && renamingSpaceId === space.id;
        return (
          <section
            key={key}
            className={`canvas-space${over === (space?.id ?? null) ? " over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(space?.id ?? null);
            }}
            onDragLeave={() => setOver(undefined)}
            onDrop={dropOn(space)}
          >
            <div className="canvas-space-head">
              <button
                type="button"
                className="canvas-space-toggle"
                aria-expanded={!isCollapsed}
                aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${label}`}
                onClick={() => toggleSpaceCollapse(key)}
              >
                <span aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span>
              </button>
              {isRenaming && space ? (
                <form
                  className="canvas-space-new"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveSpaceRename(space);
                  }}
                >
                  <input
                    className="text-input"
                    aria-label="Rename workspace"
                    value={spaceDraft}
                    autoFocus
                    onChange={(e) => setSpaceDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setRenamingSpaceId(null);
                    }}
                  />
                  <button type="submit" className="btn primary" disabled={!spaceDraft.trim()}>
                    Save
                  </button>
                </form>
              ) : (
                <h2>{label}</h2>
              )}
              <span className="canvas-space-count">({held.length})</span>

              {canCreateHere && (
                <button
                  type="button"
                  className="home-pill-btn"
                  disabled={creatingIn !== null}
                  onClick={() => void quickCreate(space?.id ?? null)}
                >
                  + {creatingIn === key ? "Creating…" : "New canvas"}
                </button>
              )}

              {canOwnSpace && space && !isRenaming && (
                <button
                  type="button"
                  className="home-icon-btn"
                  title={`Rename ${label}`}
                  aria-label={`Rename ${label}`}
                  onClick={() => {
                    setRenamingSpaceId(space.id);
                    setSpaceDraft(space.name);
                  }}
                >
                  {PENCIL_ICON}
                </button>
              )}

              {space && (
                <div className="identity-anchor" ref={sharing === space.id ? sharingRef : undefined}>
                  <button
                    type="button"
                    className={`home-pill-btn${sharing === space.id ? " active" : ""}`}
                    title="Who may enter every canvas in this workspace"
                    onClick={() => setSharing(sharing === space.id ? null : space.id)}
                  >
                    Share
                  </button>
                  {sharing === space.id && (
                    <div className="identity-popover share-popover">
                      <Suspense fallback={null}>
                        <ShareDialog
                          actor={actor}
                          space={space}
                          canvases={canvases ?? []}
                          onClose={() => setSharing(null)}
                        />
                      </Suspense>
                    </div>
                  )}
                </div>
              )}

              {canOwnSpace && space && (
                confirmDeleteSpaceId === space.id ? (
                  <button
                    type="button"
                    className="home-pill-btn danger"
                    onClick={() => void removeSpace(space)}
                  >
                    Confirm delete
                  </button>
                ) : (
                  <button
                    type="button"
                    className="home-pill-btn danger"
                    title="Delete this workspace — every canvas stays"
                    onClick={() => setConfirmDeleteSpaceId(space.id)}
                  >
                    Delete
                  </button>
                )
              )}
            </div>

            {!isCollapsed && (
              held.length > 0 ? (
                <div className={`canvas-grid${viewMode === "list" ? " is-list" : ""}`}>
                  {held.map((canvas) => renderCard(canvas, key))}
                </div>
              ) : (
                <p className="home-empty-space">No canvases yet in {label}.</p>
              )
            )}
          </section>
        );
      })}

      {canvases === null && <p className="canvases-loading">Loading…</p>}

      <Suspense fallback={<p className="canvases-loading">Loading public canvases…</p>}>
        <PublicCatalogue />
      </Suspense>

      {copying && (
        <Suspense fallback={null}>
          <CopyCanvasDialog
            key={copying.canvasId}
            target={copying}
            actor={actor}
            spaces={spaces}
            onClose={() => setCopying(null)}
            onCopied={async (result) => {
              setCopying(null);
              const found = await refresh();
              if (found.some((c) => c.id === result.canvasId)) {
                setJustMade(result.canvasId);
                navigate(canvasPath(result.canvasId));
                return;
              }
              setCreateNote({
                kind: "elsewhere",
                text: birthHome
                  ? `Copied at ${new URL(birthHome).host} — new canvases are born there, so it will not appear in this list.`
                  : "Copied, but not at this address — new canvases are born at this daemon's home, so it will not appear in this list.",
              });
            }}
          />
        </Suspense>
      )}

      <button
        type="button"
        className="home-settings-fab floats"
        title="Settings (⌘,)"
        aria-label="Settings"
        onClick={() => setSettingsOpen(true)}
      >
        {SLIDERS_ICON}
      </button>
    </div>
  );
}
