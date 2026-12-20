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

/** Result of moving a canvas between workspaces with rollback if the add step fails. */
type SpaceMoveOutcome =
  | { ok: true }
  | { ok: false; err: unknown; rolledBack: boolean; orphanedFrom: string | null };

/**
 * Remove a canvas from `from` (if any) and add it to `toId` (if any).
 * If adding to `toId` fails after removing from `from`, attempts to put the
 * canvas back in `from` so space-inherited sharing is not silently dropped.
 */
export async function moveCanvasBetweenSpaces(opts: {
  canvasId: string;
  actorId: string;
  from: { id: string; name: string } | null;
  toId: string | null;
  removeFromSpace: (spaceId: string, canvasId: string, actorId?: string) => Promise<unknown>;
  addToSpace: (spaceId: string, canvasId: string, actorId?: string) => Promise<unknown>;
}): Promise<SpaceMoveOutcome> {
  const { canvasId, actorId, from, toId, removeFromSpace, addToSpace } = opts;
  let removed = false;
  try {
    if (from) {
      await removeFromSpace(from.id, canvasId, actorId);
      removed = true;
    }
    if (toId) {
      await addToSpace(toId, canvasId, actorId);
    }
    return { ok: true };
  } catch (err) {
    if (removed && from) {
      try {
        await addToSpace(from.id, canvasId, actorId);
        return { ok: false, err, rolledBack: true, orphanedFrom: null };
      } catch {
        return { ok: false, err, rolledBack: false, orphanedFrom: from.name };
      }
    }
    return { ok: false, err, rolledBack: false, orphanedFrom: null };
  }
}
