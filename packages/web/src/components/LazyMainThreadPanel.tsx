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

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type ComponentProps } from "react";
import { mainThread } from "@isocan/core";
import { chatHiddenNow, openPanel, storedPanel } from "../lib/panels.ts";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

const Panel = lazy(() =>
  import("./MainThreadPanel.tsx").then((m) => ({ default: m.MainThreadPanel })),
);

/**
 * Lazy door for `MainThreadPanel`: restores the remembered left rail choice
 * synchronously before first paint. When never chosen on this canvas, starts
 * collapsed so empty canvases open wide with the floating `PromptPill`, and
 * opens docked Chat once the snapshot lands if a main thread already exists.
 */
export function MainThreadPanel(props: ComponentProps<typeof Panel>) {
  const open = useUiStore((s) => s.mainPanelOpen);
  const hasMessages = useCanvasStore((s) => {
    if (s.canvasId !== props.canvasId || !s.canvas) return null;
    const t = mainThread(s.canvas);
    return Boolean(t && t.comments.length > 0);
  });
  const initedFor = useRef<string | null>(null);
  const autoOpenedFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (initedFor.current === props.canvasId) return;
    const stored = storedPanel(props.canvasId);
    initedFor.current = props.canvasId;
    openPanel(props.canvasId, stored === undefined ? null : stored, false, false);
  }, [props.canvasId]);

  useEffect(() => {
    if (hasMessages === null || autoOpenedFor.current === props.canvasId) return;
    autoOpenedFor.current = props.canvasId;
    if (storedPanel(props.canvasId) !== undefined || !hasMessages) return;
    openPanel(props.canvasId, "main", false, false);
  }, [props.canvasId, hasMessages]);

  if (!open || chatHiddenNow()) return null;
  return (
    <Suspense fallback={null}>
      <Panel {...props} />
    </Suspense>
  );
}
