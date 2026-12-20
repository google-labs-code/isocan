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

import { lazy, Suspense, useEffect, useState, type ComponentProps, type ComponentType } from "react";
import { deskOf, sprintState } from "@isocan/core";
import { usePhone } from "../lib/phone.ts";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useColorLensStore } from "../stores/colorLensStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { useUnreadStore } from "../stores/unreadStore.ts";

type UiState = ReturnType<typeof useUiStore.getState>;

/**
 * **Lazy boundaries for occasional canvas panels and chrome.**
 *
 * Every component here loads its chunk only when its condition becomes true
 * (or on mount for `Viewer`), keeping first paint free of panels a visitor
 * never opens. `lazySticky` latches once opened so panels keep their draft or
 * filter state while closed.
 */
const useAlways = () => true;

function lazyWhen<C extends ComponentType<any>>(
  load: () => Promise<{ default: C }>,
  useActive: (props: ComponentProps<C>) => boolean = useAlways,
) {
  const Inner = lazy(load);
  return function LazyBoundary(props: ComponentProps<C>) {
    const active = useActive(props);
    return active ? <Suspense fallback={null}><Inner {...props} /></Suspense> : null;
  };
}

function lazySticky<C extends ComponentType<any>>(
  load: () => Promise<{ default: C }>,
  selectOpen: (state: UiState) => boolean,
) {
  const Inner = lazy(load);
  return function LazyStickyBoundary(props: ComponentProps<C>) {
    const open = useUiStore(selectOpen);
    const [opened, setOpened] = useState(open);
    useEffect(() => { if (open) setOpened(true); }, [open]);
    return open || opened ? <Suspense fallback={null}><Inner {...props} /></Suspense> : null;
  };
}

export const AgentTray = lazySticky(
  () => import("./AgentTray.tsx").then((m) => ({ default: m.AgentTray })),
  (s) => s.agentsPanelOpen,
);

export const ExtensionPanel = lazySticky(
  () => import("./ExtensionPanel.tsx").then((m) => ({ default: m.ExtensionPanel })),
  (s) => s.extensionPanelOpen,
);

export const FilesPanel = lazySticky(
  () => import("./FilesPanel.tsx").then((m) => ({ default: m.FilesPanel })),
  (s) => s.filesPanelOpen,
);

export const PersonasPanel = lazySticky(
  () => import("./PersonasPanel.tsx").then((m) => ({ default: m.PersonasPanel })),
  (s) => s.personasPanelOpen,
);

export const TrashPanel = lazySticky(
  () => import("./TrashPanel.tsx").then((m) => ({ default: m.TrashPanel })),
  (s) => s.trashOpen,
);

export const ContextPanel = lazyWhen(
  () => import("./ContextPanel.tsx").then((m) => ({ default: m.ContextPanel })),
  (props) => {
    const phone = usePhone();
    const open = useUiStore((s) => s.contextPanelOpen);
    return (!phone && open) || Boolean(props.onClose);
  },
);

export const ReactionBar = lazyWhen(
  () => import("./ReactionBar.tsx").then((m) => ({ default: m.ReactionBar })),
  () => useUiStore((s) => s.marksOpen),
);

export const ColorLensBar = lazyWhen(
  () => import("./ColorLensBar.tsx").then((m) => ({ default: m.ColorLensBar })),
  () => {
    const dropper = useUiStore((s) => s.activeTool === "dropper");
    const open = useColorLensStore((s) => s.colorLens !== null);
    return dropper || open;
  },
);

export const CommentToasts = lazyWhen(
  () => import("./CommentToasts.tsx").then((m) => ({ default: m.CommentToasts })),
  () => useUnreadStore((s) => s.notices.length > 0),
);

export const OfflineBar = lazyWhen(
  () => import("./OfflineBar.tsx").then((m) => ({ default: m.OfflineBar })),
  () => useCanvasStore((s) => s.connection === "offline" || s.refused.length > 0 || s.notice !== null),
);

export const EdgeRadar = lazyWhen(
  () => import("./EdgeRadar.tsx").then((m) => ({ default: m.EdgeRadar })),
  () => {
    const enabled = useUiStore((s) => s.edgeRadar && !s.minimapOpen);
    const hasItems = useCanvasStore((s) => Boolean(s.canvas && Object.keys(s.canvas.items).length > 0));
    return enabled && hasItems;
  },
);

export const SprintChip = lazyWhen(
  () => import("./SprintChip.tsx").then((m) => ({ default: m.SprintChip })),
  () => useCanvasStore((s) => Boolean(s.record && deskOf(s.record)) || Boolean(s.canvas && sprintState(s.canvas))),
);

export const Viewer = lazyWhen(
  () => import("./Viewer.tsx").then((m) => ({ default: m.Viewer })),
);
