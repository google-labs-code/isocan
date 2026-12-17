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

/** Seconds between slides when the deck turns itself, unless the presenter says otherwise. */
export const AUTO_ADVANCE_DEFAULT_S = 10;
const AUTO_ADVANCE_MIN_S = 2;
const AUTO_ADVANCE_MAX_S = 600;

/**
 * A presenter's typed interval, held to something a deck can run at.
 * Kept apart from `presenting.ts` so `uiStore` does not pull the full-screen
 * keyboard helpers into the entry chunk.
 */
export function autoAdvanceSeconds(value: unknown): number {
  if (typeof value === "string" && !value.trim()) return AUTO_ADVANCE_DEFAULT_S;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return AUTO_ADVANCE_DEFAULT_S;
  return Math.min(AUTO_ADVANCE_MAX_S, Math.max(AUTO_ADVANCE_MIN_S, Math.round(n)));
}
