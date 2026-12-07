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

import { lazy, Suspense } from "react";
import { deckTransitionOf, isDeckTransitionPiece } from "@isocan/core";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useTransitionsOn } from "../lib/deckflip.ts";

const MorphStage = lazy(() =>
  import("./MorphStage.tsx").then((m) => ({ default: m.MorphStage })),
);

/** Loads `MorphStage` only when presentation transitions are enabled and the deck uses a piece transition. */
export function LazyMorphStage({ canvasId, itemId }: { canvasId: string; itemId: string }) {
  const transitionsOn = useTransitionsOn();
  const morphing = useCanvasStore((s) => isDeckTransitionPiece(deckTransitionOf(s.record ?? {})));
  if (!transitionsOn || !morphing) return null;
  return (
    <Suspense fallback={null}>
      <MorphStage canvasId={canvasId} itemId={itemId} />
    </Suspense>
  );
}
