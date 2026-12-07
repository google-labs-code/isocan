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

/** Write a `"1"`/`"0"` boolean flag to localStorage, ignoring storage denials. */
export function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Storage denied: the choice holds for this session and no longer.
  }
}
