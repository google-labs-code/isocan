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

const HIDDEN_CHROME_KEY = "isocan.hiddenChrome";

/** Controls hidden on a fresh browser (every one stays reachable via shortcut, ⌘K, ···, or Settings). */
export const DEFAULT_HIDDEN_CHROME: readonly string[] = [
  "zoom.undo",
  "rail.zoom",
  "rail.design",
  "rail.reactions",
  "rail.history",
];

/** Read a string-id list from localStorage; anything unreadable returns `[]`. */
export function readIdList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

/** Persist a string-id list to localStorage, ignoring storage denials. */
export function writeIdList(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Storage denied: the choice holds for this session and no longer.
  }
}

/** Read hidden chrome ids; fresh browsers start with `DEFAULT_HIDDEN_CHROME`. */
export function readHiddenChrome(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_CHROME_KEY);
    if (raw === null) return [...DEFAULT_HIDDEN_CHROME];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

/** Persist hidden chrome ids for this browser. */
export function writeHiddenChrome(ids: string[]): void {
  writeIdList(HIDDEN_CHROME_KEY, ids);
}

/** Read a `"1"`/`"0"` boolean flag from localStorage with a default when unset. */
export function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === "1";
  } catch {
    return fallback;
  }
}

/** Coarse capability pack owning each legacy per-module experiment id. */
export const PACK_FOR: Readonly<Record<string, string>> = {
  moodboard: "pack.media",
  motion: "pack.media",
  "modules.image": "pack.media",
  "modules.video": "pack.media",
  "modules.audio": "pack.media",
  "modules.model3d": "pack.media",
  "modules.media-edit": "pack.media",
  critique: "pack.design",
  "modules.research": "pack.design",
  "modules.design-system": "pack.design",
  "modules.prototype": "pack.design",
  "modules.describe": "pack.design",
  "modules.memory": "pack.design",
  "modules.workspace": "pack.design",
  "modules.clipper": "pack.design",
  "modules.anatomy": "pack.code",
  "modules.workbench": "pack.code",
};

/** Fold legacy per-module experiment ids into their owning capability pack once. */
export function migrateExperimentIds(ids: readonly string[]): { next: string[]; changed: boolean } {
  const out: string[] = [];
  const seen = new Set<string>();
  let changed = false;
  for (const id of ids) {
    const mapped = PACK_FOR[id];
    const target = mapped ?? id;
    if (mapped) changed = true;
    if (!seen.has(target)) {
      seen.add(target);
      out.push(target);
    } else {
      changed = true;
    }
  }
  return { next: out, changed };
}

/** Read experiments from localStorage, migrating legacy per-module ids to their pack in place. */
export function readExperiments(key: string): string[] {
  const raw = readIdList(key);
  const { next, changed } = migrateExperimentIds(raw);
  if (changed) writeIdList(key, next);
  return next;
}

/** Compute the updated experiment list when toggling `id` (`!on` on a pack also clears its legacy ids). */
export function toggleExperimentId(current: readonly string[], id: string, on: boolean): string[] {
  if (on) return current.includes(id) ? [...current] : [...current, id];
  return current.filter((one) => one !== id && PACK_FOR[one] !== id);
}

/** Write a `"1"`/`"0"` boolean flag to localStorage, ignoring storage denials. */
export function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Storage denied: the choice holds for this session and no longer.
  }
}
