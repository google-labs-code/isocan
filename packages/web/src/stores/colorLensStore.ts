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

import { create } from "zustand";

/** Active drawer tab inside `ColorLensBar` when expanded. */
export type ColorLensTab = "inspect" | "archive" | "dna" | "replace";

/** Local state for the chromatic dropper lens (`docs/projects/dropper/design.md`). */
export interface ColorLensState {
  /** Primary sampled colour (`hexes[0] ?? null`). */
  hex: string | null;
  /** Up to 5 colours in the active chord (single click = 1, Shift+click or drag stroke = 2..5). */
  hexes: string[];
  deltaE: number;
  tab: ColorLensTab | null;
}

interface ColorLensStore {
  colorLens: ColorLensState | null;
  /** Item id → minimum CIE L*a*b* ΔE while `colorLens.hex` is active (published by `ColorLensBar`). */
  colorLensMatches: Readonly<Record<string, number>>;
  setColorLens: (next: Partial<ColorLensState> | null) => void;
  addColorStop: (hex: string) => void;
  removeColorStop: (hex: string) => void;
  setChord: (hexes: string[]) => void;
  setColorLensMatches: (matches: Readonly<Record<string, number>>) => void;
}

const MAX_CHORD_STOPS = 5;

/** Zustand store holding local chromatic dropper lens state and per-item ΔE matches. */
export const useColorLensStore = create<ColorLensStore>((set) => ({
  colorLens: null,
  colorLensMatches: {},
  setColorLens: (next) =>
    set((s) => {
      if (next === null) return { colorLens: null, colorLensMatches: {} };
      const prev = s.colorLens;
      let hexes = next.hexes ?? prev?.hexes ?? [];
      if (next.hex !== undefined) {
        hexes = next.hex ? [next.hex] : [];
      }
      const unique = [...new Set(hexes)].slice(0, MAX_CHORD_STOPS);
      return {
        colorLens: {
          hex: unique[0] ?? null,
          hexes: unique,
          deltaE: next.deltaE !== undefined ? next.deltaE : (prev?.deltaE ?? 18),
          tab: next.tab !== undefined ? next.tab : (prev?.tab ?? null),
        },
      };
    }),
  addColorStop: (hex) =>
    set((s) => {
      const prev = s.colorLens;
      const existing = prev?.hexes ?? [];
      const nextHexes = existing.includes(hex)
        ? existing
        : [...existing, hex].slice(0, MAX_CHORD_STOPS);
      return {
        colorLens: {
          hex: nextHexes[0] ?? null,
          hexes: nextHexes,
          deltaE: prev?.deltaE ?? 18,
          tab: prev?.tab ?? null,
        },
      };
    }),
  removeColorStop: (hex) =>
    set((s) => {
      const prev = s.colorLens;
      if (!prev) return {};
      const nextHexes = prev.hexes.filter((h) => h !== hex);
      return {
        colorLens: {
          ...prev,
          hex: nextHexes[0] ?? null,
          hexes: nextHexes,
        },
      };
    }),
  setChord: (hexes) =>
    set((s) => {
      const unique = [...new Set(hexes)].slice(0, MAX_CHORD_STOPS);
      const prev = s.colorLens;
      return {
        colorLens: {
          hex: unique[0] ?? null,
          hexes: unique,
          deltaE: prev?.deltaE ?? 18,
          tab: prev?.tab ?? null,
        },
      };
    }),
  setColorLensMatches: (colorLensMatches) => set({ colorLensMatches }),
}));
