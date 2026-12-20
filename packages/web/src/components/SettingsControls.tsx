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

import { useEffect, useState, type ReactNode } from "react";
import type { TextPictures } from "@isocan/core/text";
import { fetchTextPictures } from "../lib/api.ts";
import { EXPERIMENTS } from "../lib/experiments.ts";
import { DISPLAY_SWITCHES, HIDEABLE, showAllChrome } from "../lib/hideable.ts";
import { type ThemePref, useTheme } from "../lib/theme.ts";
import { loadExperiments } from "../modules.ts";
import { useUiStore } from "../stores/uiStore.ts";

/** Shared theme options rendered by both IdentityMenu and SettingsShell. */
export const THEME_OPTIONS: readonly { value: ThemePref; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

/** Colour theme switcher shared by IdentityMenu (`menu`) and SettingsShell (`shell`). */
export function ThemePicker({ variant }: { variant: "menu" | "shell" }) {
  const pref = useTheme((s) => s.pref);
  const setPref = useTheme((s) => s.setPref);
  const groupClass = variant === "menu" ? "theme-switch segmented" : "shell-settings-pills";
  const ariaLabel = variant === "menu" ? "Theme" : "Colour theme";
  return (
    <div className={groupClass} role="group" aria-label={ariaLabel}>
      {THEME_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={
            variant === "menu"
              ? `theme-opt${pref === opt.value ? " active" : ""}`
              : "shell-settings-pill"
          }
          aria-pressed={pref === opt.value}
          onClick={() => setPref(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** Hideable chrome + display switches shared by IdentityMenu (`menu`) and SettingsShell (`shell`). */
export function ChromeControls({
  variant,
  extraBeforeHideable,
  footer,
}: {
  variant: "menu" | "shell";
  extraBeforeHideable?: ReactNode;
  footer?: ReactNode;
}) {
  const hiddenChrome = useUiStore((s) => s.hiddenChrome);
  const setChromeHidden = useUiStore((s) => s.setChromeHidden);
  const cursorGlow = useUiStore((s) => s.cursorGlow);
  const setCursorGlow = useUiStore((s) => s.setCursorGlow);
  const minimapOpen = useUiStore((s) => s.minimapOpen);
  const setMinimapOpen = useUiStore((s) => s.setMinimapOpen);
  const edgeRadar = useUiStore((s) => s.edgeRadar);
  const setEdgeRadar = useUiStore((s) => s.setEdgeRadar);

  /**
   * Each switch's current answer and how to change it, by the id the registry
   * uses. `hideable.test.ts` fails on a switch the registry names and this map
   * does not — so a row that would render as permanently off cannot ship.
   */
  const display: Record<string, { on: boolean; set: (on: boolean) => void }> = {
    "cursor.glow": { on: cursorGlow, set: setCursorGlow },
    "canvas.minimap": { on: minimapOpen, set: setMinimapOpen },
    "canvas.radar": { on: edgeRadar, set: setEdgeRadar },
  };

  const renderRow = (key: string, name: string, note: string, checked: boolean, onToggle: (checked: boolean) => void) =>
    variant === "menu" ? (
      <label key={key} className="chrome-row">
        <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
        <span className="chrome-name">{name}</span>
        <span className="chrome-where">{note}</span>
      </label>
    ) : (
      <label key={key} className="shell-settings-row">
        <span>
          <strong>{name}</strong>
          <span className="shell-settings-hint"> — {note}</span>
        </span>
        <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
      </label>
    );

  const hideableRows = HIDEABLE.map((entry) =>
    renderRow(
      entry.id,
      entry.name,
      variant === "menu" ? `${entry.where} · ${entry.stillReachable}` : entry.stillReachable,
      !hiddenChrome.includes(entry.id),
      (checked) => setChromeHidden(entry.id, !checked),
    ),
  );

  const displayRows = DISPLAY_SWITCHES.map((entry) => {
    const shown = display[entry.id];
    return renderRow(entry.id, entry.name, entry.what, shown?.on ?? false, (checked) => shown?.set(checked));
  });

  if (variant === "shell") {
    return (
      <>
        {displayRows}
        {extraBeforeHideable}
        {hideableRows}
        <div className="shell-settings-row">
          <span>Restore any hidden interface chrome</span>
          <button type="button" className="btn" onClick={() => showAllChrome()}>
            Show all chrome
          </button>
        </div>
        {footer}
      </>
    );
  }

  return (
    <div className="chrome-list" role="group" aria-label="Controls you can hide">
      {hideableRows}
      {displayRows}
      {hiddenChrome.length > 0 && (
        <button type="button" className="btn chrome-show-all" onClick={showAllChrome}>
          Turn all {hiddenChrome.length} back on
        </button>
      )}
      {footer}
    </div>
  );
}

/** Experiment switches shared by IdentityMenu (`menu`) and SettingsShell (`shell`). */
export function ExperimentsList({ variant, filterQuery = "" }: { variant: "menu" | "shell"; filterQuery?: string }) {
  const experiments = useUiStore((s) => s.experiments);
  const setExperiment = useUiStore((s) => s.setExperiment);
  const askPictures = EXPERIMENTS.some((entry) => entry.needsPictures && (!entry.under || experiments.includes(entry.under)));
  const [pictures, setPictures] = useState<TextPictures | null>(null);

  useEffect(() => {
    if (!askPictures) return;
    let live = true;
    fetchTextPictures().then(
      (answer) => live && setPictures(answer),
      () => live && setPictures({ pictures: false, why: "This home did not say whether its text model takes pictures, so this stays off." }),
    );
    return () => {
      live = false;
    };
  }, [askPictures]);

  if (EXPERIMENTS.length === 0) return null;

  const needle = filterQuery.trim().toLowerCase();
  const base = EXPERIMENTS.filter((entry) => !entry.under || experiments.includes(entry.under));
  const visible = needle
    ? base.filter((entry) => `${entry.name} ${entry.what} ${entry.id}`.toLowerCase().includes(needle))
    : base;
  const toggle = (id: string, checked: boolean) => {
    setExperiment(id, checked);
    if (checked) {
      for (const child of EXPERIMENTS) {
        if (child.under === id && child.withParent) setExperiment(child.id, true);
      }
    }
    void loadExperiments();
  };

  if (variant === "shell") {
    const packs = visible.filter((entry) => entry.group === "pack");
    const labs = visible.filter((entry) => entry.group !== "pack");
    const renderShellRow = (entry: (typeof visible)[number]) => {
      const refused = entry.needsPictures && !pictures?.pictures;
      const note = `${entry.what ?? ""}${refused && pictures?.why ? ` ${pictures.why}` : ""}`.trim();
      return (
        <label key={entry.id} className="shell-settings-row">
          <span>
            <strong>{entry.name}</strong>
            {note && <span className="shell-settings-hint"> — {note}</span>}
          </span>
          <input
            type="checkbox"
            checked={!refused && experiments.includes(entry.id)}
            disabled={refused}
            onChange={(e) => toggle(entry.id, e.target.checked)}
          />
        </label>
      );
    };
    return (
      <>
        {packs.length > 0 && (
          <>
            <div className="shell-settings-group-label">Capability packs</div>
            {packs.map(renderShellRow)}
          </>
        )}
        {labs.length > 0 && (
          <>
            <div className="shell-settings-group-label">Labs &amp; optional views</div>
            {labs.map(renderShellRow)}
          </>
        )}
        {visible.length === 0 && (
          <p className="shell-settings-hint">No matching capabilities or experiments.</p>
        )}
      </>
    );
  }

  return (
    <>
      <div className="identity-menu-head">Experiments</div>
      <div className="chrome-list" role="group" aria-label="Experiments you can turn on">
        {visible.map((entry) => {
          const refused = entry.needsPictures && !pictures?.pictures;
          return (
            <label key={entry.id} className="chrome-row">
              <input
                type="checkbox"
                checked={!refused && experiments.includes(entry.id)}
                disabled={refused}
                onChange={(e) => toggle(entry.id, e.target.checked)}
              />
              <span className="chrome-name">{entry.name}</span>
              <span className="chrome-where">{entry.what}{refused && pictures?.why ? ` ${pictures.why}` : ""}</span>
            </label>
          );
        })}
      </div>
    </>
  );
}
