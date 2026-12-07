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

import "./SettingsShell.css";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Actor } from "@isocan/core";
import { STITCH_PRESETS, type StitchPresetId } from "@isocan/core/stitch-tokens";
import { EXPERIMENTS } from "../../lib/experiments.ts";
import { DISPLAY_SWITCHES, HIDEABLE } from "../../lib/hideable.ts";
import { openUiDevtools } from "../../lib/uitweaks.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { ChromeControls, ExperimentsList, THEME_OPTIONS, ThemePicker } from "../SettingsControls.tsx";

const KeysDialog = lazy(() => import("../KeysDialog.tsx").then((m) => ({ default: m.KeysDialog })));

/** Built-in section ids for the Stitch centred Settings modal. */
export type CoreSettingsSectionId =
  | "preferences"
  | "appearance"
  | "api-keys"
  | "connections"
  | "experimental";

/** A settings section registered by core or by a module. */
export interface SettingsSectionDef {
  id: string;
  label: string;
  render: () => ReactNode;
}

/** Logical Settings IA sidebar groups (OS1 Release 0360 `18816d65`). */
type SettingsNavGroupId = "workspace" | "agent" | "system";

const SETTINGS_GROUP_LABELS: Readonly<Record<SettingsNavGroupId, string>> = {
  workspace: "Workspace",
  agent: "Agent",
  system: "System",
};

const CORE_NAV_ORDER: readonly { id: CoreSettingsSectionId; label: string; group: SettingsNavGroupId }[] = [
  { id: "preferences", label: "Preferences", group: "workspace" },
  { id: "appearance", label: "Appearance", group: "workspace" },
  { id: "api-keys", label: "API keys", group: "agent" },
  { id: "connections", label: "Connections", group: "agent" },
  { id: "experimental", label: "Experimental", group: "system" },
];

const moduleSections = new Map<string, SettingsSectionDef>();

/** Register a module-provided section into the Settings modal left nav. */
export function registerSettingsSection(section: SettingsSectionDef): () => void {
  moduleSections.set(section.id, section);
  return () => {
    if (moduleSections.get(section.id) === section) {
      moduleSections.delete(section.id);
    }
  };
}

/** Snapshot currently registered module sections. */
export function registeredSettingsSections(): SettingsSectionDef[] {
  return [...moduleSections.values()];
}

export interface SettingsShellProps {
  open: boolean;
  actor: Actor;
  initialSection?: string;
  /** Additional sections provided directly by callers or modules. */
  extraSections?: readonly SettingsSectionDef[];
  /** Optional custom renderers overriding any built-in section. */
  sectionOverrides?: Partial<Record<CoreSettingsSectionId, () => ReactNode>>;
  /** Optional Stitch surface preset selection handler. */
  onSelectPreset?: (preset: StitchPresetId) => void;
  activePreset?: StitchPresetId;
  onClose: () => void;
}

/**
 * Centred Stitch Settings modal dialog with a 210px left navigation rail
 * (`Preferences · Appearance · API keys · Connections · Experimental`) plus
 * module-registered sections. Loaded lazily via `React.lazy`.
 */
/** Searchable settings entry for left-rail Settings search (OS1 `1d67cfbd`, `31a5fa0f`). */
interface SettingsSearchEntry {
  readonly sectionId: string;
  readonly label: string;
  readonly description?: string;
  readonly keywords?: readonly string[];
}

/**
 * Pure substring-ranked Settings search (no dynamic regex construction; OS1 `1d67cfbd`).
 * Returns ranked `{ sectionId, label, score }` matches, highest score first.
 */
export function rankSettingsSearch(
  query: string,
  entries: readonly SettingsSearchEntry[],
): Array<{ sectionId: string; label: string; score: number }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: Array<{ sectionId: string; label: string; score: number }> = [];
  for (const entry of entries) {
    const label = entry.label.toLowerCase();
    const desc = (entry.description ?? "").toLowerCase();
    const kws = (entry.keywords ?? []).map((k) => k.toLowerCase());
    let score = 0;
    if (label === q) score = 100;
    else if (label.startsWith(q)) score = 80;
    else if (label.includes(q)) score = 60;
    else if (kws.some((k) => k === q || k.startsWith(q))) score = 50;
    else if (kws.some((k) => k.includes(q))) score = 40;
    else if (desc.includes(q)) score = 20;
    if (score > 0) out.push({ sectionId: entry.sectionId, label: entry.label, score });
  }
  out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return out;
}

export function SettingsShell({
  open,
  actor,
  initialSection = "preferences",
  extraSections = [],
  sectionOverrides,
  onSelectPreset,
  activePreset = "frosted",
  onClose,
}: SettingsShellProps) {
  const [activeId, setActiveId] = useState<string>(initialSection);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sectionBeforeSearchRef = useRef<string | null>(null);
  const [keysModalOpen, setKeysModalOpen] = useState(false);
  const stickyHeader = useUiStore((s) => s.stickyHeader);
  const setStickyHeader = useUiStore((s) => s.setStickyHeader);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if ((e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !inField) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f")) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (searchQuery.trim().length > 0) {
          setSearchQuery("");
          if (sectionBeforeSearchRef.current) {
            setActiveId(sectionBeforeSearchRef.current);
            sectionBeforeSearchRef.current = null;
          }
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose, searchQuery]);

  const sections = useMemo<SettingsSectionDef[]>(() => {
    const core: SettingsSectionDef[] = CORE_NAV_ORDER.map(({ id, label }) => {
      const override = sectionOverrides?.[id];
      if (override) return { id, label, render: override };

      switch (id) {
        case "preferences":
          return {
            id,
            label,
            render: () => (
              <div className="shell-settings-group">
                <div className="shell-settings-group-label">Canvas controls</div>
                <ChromeControls
                  variant="shell"
                  extraBeforeHideable={
                    <label className="shell-settings-row">
                      <span>
                        <strong>Sticky header</strong>
                        <span className="shell-settings-hint"> — pin all top pills into a single full-width bar along the top edge</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={stickyHeader}
                        onChange={(e) => setStickyHeader(e.target.checked)}
                      />
                    </label>
                  }
                />
              </div>
            ),
          };

        case "appearance":
          return {
            id,
            label,
            render: () => (
              <div className="shell-settings-group">
                <div className="shell-settings-group-label">Colour theme</div>
                <ThemePicker variant="shell" />

                <div className="shell-settings-group-label">Stitch surface preset</div>
                <div className="shell-settings-pills" role="group" aria-label="Stitch surface preset">
                  {STITCH_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="shell-settings-pill"
                      title={preset.description}
                      aria-pressed={activePreset === preset.id}
                      onClick={() => onSelectPreset?.(preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="shell-settings-row">
                  <span>UI Devtools — edit all 33 Stitch tokens live</span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      openUiDevtools();
                      onClose();
                    }}
                  >
                    Open Devtools
                  </button>
                </div>
              </div>
            ),
          };

        case "api-keys":
          return {
            id,
            label,
            render: () => (
              <div className="shell-settings-group">
                <p className="shell-settings-hint">
                  Manage sealed personal or home provider keys (`anthropic`, `openai`, `gemini`, `typesafe`).
                </p>
                <div className="shell-settings-row">
                  <span>Provider keys</span>
                  <button type="button" className="btn primary" onClick={() => setKeysModalOpen(true)}>
                    Manage keys…
                  </button>
                </div>
                {keysModalOpen && (
                  <Suspense fallback={<p className="shell-settings-hint">Loading keys…</p>}>
                    <KeysDialog onClose={() => setKeysModalOpen(false)} />
                  </Suspense>
                )}
              </div>
            ),
          };

        case "connections":
          return {
            id,
            label,
            render: () => (
              <div className="shell-settings-group">
                <div className="shell-settings-row">
                  <span>Signed in as</span>
                  <strong>{actor.name}</strong>
                </div>
                <p className="shell-settings-hint">
                  CLI agents join this canvas with <code>isocan wait</code> or your local daemon pass.
                </p>
              </div>
            ),
          };

        case "experimental":
          return {
            id,
            label,
            render: () => (
              <div className="shell-settings-group">
                <div className="shell-settings-group-label">Experiments</div>
                <ExperimentsList variant="shell" />
              </div>
            ),
          };
      }
    });

    const seen = new Set(core.map((s) => s.id));
    const extras: SettingsSectionDef[] = [];
    for (const sec of [...registeredSettingsSections(), ...extraSections]) {
      if (seen.has(sec.id)) continue;
      seen.add(sec.id);
      extras.push(sec);
    }
    return [...core, ...extras];
  }, [
    sectionOverrides,
    activePreset,
    onSelectPreset,
    onClose,
    keysModalOpen,
    actor.name,
    stickyHeader,
    setStickyHeader,
    extraSections,
  ]);

  const searchEntries = useMemo<SettingsSearchEntry[]>(() => {
    const entries: SettingsSearchEntry[] = [
      ...DISPLAY_SWITCHES.map((sw) => ({
        sectionId: "preferences",
        label: sw.name,
        description: sw.what,
        keywords: ["preferences", "canvas", sw.id],
      })),
      ...HIDEABLE.map((h) => ({
        sectionId: "preferences",
        label: h.name,
        description: h.where,
        keywords: ["preferences", "chrome", "hide", h.id],
      })),
      ...THEME_OPTIONS.map((t) => ({
        sectionId: "appearance",
        label: `${t.label} theme`,
        keywords: ["appearance", "theme", "color", t.value],
      })),
      ...STITCH_PRESETS.map((p) => ({
        sectionId: "appearance",
        label: p.label,
        keywords: ["appearance", "surface", "preset", p.id],
      })),
      {
        sectionId: "api-keys",
        label: "Provider keys",
        description: "Manage sealed personal or home provider keys (anthropic, openai, gemini, typesafe).",
        keywords: ["api", "keys", "anthropic", "openai", "gemini", "typesafe", "byok"],
      },
      {
        sectionId: "connections",
        label: "Connections",
        description: "Signed in actor and local CLI daemon connection.",
        keywords: ["connections", "daemon", "cli", "pass", "wait"],
      },
      ...EXPERIMENTS.map((exp) => ({
        sectionId: "experimental",
        label: exp.name,
        description: exp.what,
        keywords: ["experimental", "experiments", exp.id],
      })),
      ...sections
        .filter((s) => !CORE_NAV_ORDER.some((c) => c.id === s.id))
        .map((s) => ({
          sectionId: s.id,
          label: s.label,
          keywords: [s.id],
        })),
    ];
    return entries;
  }, [sections]);

  const searchMatches = useMemo(
    () => rankSettingsSearch(searchQuery, searchEntries),
    [searchQuery, searchEntries],
  );

  const matchedSectionIds = useMemo(
    () => new Set(searchMatches.map((m) => m.sectionId)),
    [searchMatches],
  );

  function handleSearchChange(next: string): void {
    const trimmed = next.trim();
    if (trimmed && sectionBeforeSearchRef.current === null) {
      sectionBeforeSearchRef.current = activeId;
    }
    setSearchQuery(next);
    if (!trimmed) {
      if (sectionBeforeSearchRef.current) {
        setActiveId(sectionBeforeSearchRef.current);
        sectionBeforeSearchRef.current = null;
      }
      return;
    }
    const top = rankSettingsSearch(next, searchEntries)[0];
    if (top) setActiveId(top.sectionId);
  }

  if (!open) return null;

  const active = sections.find((s) => s.id === activeId) ?? sections[0]!;
  const isSearching = searchQuery.trim().length > 0;
  const visibleSections = isSearching
    ? sections.filter((s) => matchedSectionIds.has(s.id))
    : sections;

  const coreGroupById = new Map<string, SettingsNavGroupId>(
    CORE_NAV_ORDER.map((c) => [c.id, c.group]),
  );
  const groups: Array<{ id: SettingsNavGroupId; label: string; items: SettingsSectionDef[] }> = [
    { id: "workspace", label: SETTINGS_GROUP_LABELS.workspace, items: [] },
    { id: "agent", label: SETTINGS_GROUP_LABELS.agent, items: [] },
    { id: "system", label: SETTINGS_GROUP_LABELS.system, items: [] },
  ];
  const byGroup = new Map(groups.map((g) => [g.id, g]));
  for (const sec of visibleSections) {
    const gid = coreGroupById.get(sec.id) ?? "system";
    byGroup.get(gid)!.items.push(sec);
  }
  const groupedVisibleSections = groups.filter((g) => g.items.length > 0);

  return (
    <div
      className="shell-settings-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="shell-settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-settings-dialog="true"
      >
        <nav className="shell-settings-nav" aria-label="Settings sections">
          <h3 className="shell-settings-nav-title">Settings</h3>
          <div className="shell-settings-search-wrap">
            <input
              ref={searchInputRef}
              type="search"
              className="shell-settings-search"
              aria-label="Search settings"
              placeholder="Search settings…"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
            {!isSearching && (
              <kbd className="shell-settings-search-kbd" aria-hidden="true">
                /
              </kbd>
            )}
          </div>
          {visibleSections.length === 0 ? (
            <p className="shell-settings-search-empty">No matching settings.</p>
          ) : (
            groupedVisibleSections.map((group) => (
              <div key={group.id} className="shell-settings-nav-group" data-settings-group={group.id}>
                <div className="shell-settings-nav-group-label">{group.label}</div>
                {group.items.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    className="shell-settings-nav-btn"
                    aria-current={active.id === section.id ? "page" : undefined}
                    onClick={() => {
                      sectionBeforeSearchRef.current = null;
                      setActiveId(section.id);
                    }}
                  >
                    {section.label}
                  </button>
                ))}
              </div>
            ))
          )}
        </nav>

        <div className="shell-settings-main">
          <header className="shell-settings-head">
            <h2>{active.label}</h2>
            <button
              type="button"
              className="shell-settings-close"
              aria-label="Close settings"
              onClick={onClose}
            >
              ×
            </button>
          </header>
          <div className="shell-settings-content" data-settings-section={active.id}>
            {active.render()}
          </div>
        </div>
      </div>
    </div>
  );
}

export default SettingsShell;
