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

import "./color-lens-bar.css";
import { useEffect, useMemo, useState } from "react";
import {
  governingDesign,
  isArea,
  nearestFreeSpot,
  newGroupId,
  newItemId,
  newVersionId,
  parseDesign,
  titleSlug,
  type Actor,
  type DesignTokens,
} from "@isocan/core";
import {
  COLOR_SWATCHES_PROP,
  DEFAULT_RESONANCE_DELTA_E,
  auditCanvasPalette,
  extractHexSwatchesFromText,
  findResonantItems,
  inspectColor,
  normalizeHex,
  planSpectrumArrange,
  replaceColorsInText,
} from "@isocan/core/dropper";
import {
  archiveItemProperties,
  safeArchiveRasterMime,
  searchColorArchives,
  type ArchiveColorItem,
  type ArchiveSearchResult,
  type ArchiveSource,
} from "@isocan/core/dropper-archive";
import { formatMoodSwatches } from "@isocan/core/mood";
import { readBlobText, uploadBlob } from "../lib/api.ts";
import { useCanEdit } from "../lib/capability.ts";
import { sendEchoed, setNotice, useCanvasStore } from "../stores/canvasStore.ts";
import { useColorLensStore, type ColorLensTab } from "../stores/colorLensStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperCtor {
  new (): { open: () => Promise<EyeDropperResult> };
}

function isTextEditableMime(mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    mime === "image/svg+xml" ||
    mime === "application/json" ||
    mime === "application/xml"
  );
}

function archiveTileFilename(title: string, ext: string): string {
  const slug = titleSlug(title, { max: 42, ascii: true }) || "archive-tile";
  return `${slug}.${ext}`;
}

/**
 * **Color Lens HUD** (`docs/projects/dropper/design.md`, dropper phases 0–3).
 * Lazy-loaded only while the Dropper tool or an active Color Lens is open.
 * Supports multi-drop chords & stroke sampling, perceptual ΔE X-Ray spotlight,
 * OKLCH/pigment/WCAG inspection, Wikipedia + Art Institute open-archive pouring,
 * spectrum/magnet arrange, Palette DNA audit, and Find-and-Repaint refactoring.
 */
export function ColorLensBar({ canvasId, actor }: { canvasId: string; actor: Actor }) {
  const canvas = useCanvasStore((s) => s.canvas);
  const canEdit = useCanEdit();
  const activeTool = useUiStore((s) => s.activeTool);
  const selectedIds = useUiStore((s) => s.selectedItemIds);
  const lens = useColorLensStore((s) => s.colorLens);
  const setColorLens = useColorLensStore((s) => s.setColorLens);
  const removeColorStop = useColorLensStore((s) => s.removeColorStop);
  const setColorLensMatches = useColorLensStore((s) => s.setColorLensMatches);
  const setActiveTool = useUiStore((s) => s.setActiveTool);

  const [draftHex, setDraftHex] = useState(lens?.hex ?? "");
  const [designTokens, setDesignTokens] = useState<DesignTokens | null>(null);

  // Phase 2: Archive discovery state
  const [archiveSource, setArchiveSource] = useState<ArchiveSource>("all");
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveData, setArchiveData] = useState<ArchiveSearchResult | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [pouringId, setPouringId] = useState<string | null>(null);

  // Phase 3: Repaint state
  const [replaceTo, setReplaceTo] = useState("#1f3fd0");
  const [replaceDelta, setReplaceDelta] = useState(10);
  const [replacing, setReplacing] = useState(false);

  useEffect(() => {
    setDraftHex(lens?.hex ?? "");
  }, [lens?.hex]);

  useEffect(() => {
    return () => {
      useColorLensStore.getState().setColorLensMatches({});
    };
  }, [canvasId]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const ui = useUiStore.getState();
      if (ui.paletteOpen || document.querySelector('[role="dialog"]')) return;
      if (useColorLensStore.getState().colorLens) {
        e.preventDefault();
        useColorLensStore.getState().setColorLens(null);
        if (ui.activeTool === "dropper") ui.setActiveTool("select");
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, []);

  const designBlobHash = useMemo(() => {
    if (!canvas) return null;
    const gov = governingDesign(canvas, []);
    const ver = gov?.item.versions.find((v) => v.id === gov.item.currentVersionId) ?? gov?.item.versions.at(-1);
    return ver?.blobHash ?? null;
  }, [canvas]);

  useEffect(() => {
    if (!designBlobHash) {
      setDesignTokens(null);
      return;
    }
    let alive = true;
    void readBlobText(canvasId, designBlobHash)
      .then((text) => {
        if (alive) setDesignTokens(parseDesign(text).tokens);
      })
      .catch(() => {
        if (alive) setDesignTokens(null);
      });
    return () => {
      alive = false;
    };
  }, [canvasId, designBlobHash]);

  const deltaLimit = lens?.deltaE ?? DEFAULT_RESONANCE_DELTA_E;
  const activeHex = lens?.hex ?? null;
  const activeHexes = useMemo(
    () => lens?.hexes ?? (activeHex ? [activeHex] : []),
    [lens?.hexes, activeHex],
  );
  const tab = lens?.tab ?? null;

  const matches = useMemo(() => {
    if (!canvas || activeHexes.length === 0) return [];
    return findResonantItems(canvas, activeHexes, { maxDeltaE: deltaLimit });
  }, [canvas, activeHexes, deltaLimit]);

  useEffect(() => {
    if (activeHexes.length === 0) {
      setColorLensMatches({});
      return;
    }
    const map: Record<string, number> = {};
    for (const m of matches) map[m.itemId] = m.minDeltaE;
    setColorLensMatches(map);
  }, [activeHexes.length, matches, setColorLensMatches]);

  const report = useMemo(() => {
    if (!activeHex) return null;
    return inspectColor(activeHex, designTokens);
  }, [activeHex, designTokens]);

  const paletteDna = useMemo(() => {
    if (!canvas || tab !== "dna") return null;
    return auditCanvasPalette(canvas, designTokens);
  }, [canvas, designTokens, tab]);

  // Phase 2: auto-query Wikipedia/Wikimedia + Art Institute when Archive tab opens or colour changes.
  useEffect(() => {
    if (tab !== "archive" || !activeHex) return;
    const controller = new AbortController();
    setArchiveLoading(true);
    setArchiveData(null);
    setArchiveError(null);
    void searchColorArchives(activeHex, { source: archiveSource, limit: 8, signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setArchiveData(res);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setArchiveData(null);
          setArchiveError(err instanceof Error ? err.message : "Archive search failed");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setArchiveLoading(false);
      });
    return () => controller.abort();
  }, [tab, activeHex, archiveSource]);

  const hasNativeEyeDropper = typeof window !== "undefined" && "EyeDropper" in window;

  async function pickFromScreen() {
    const Ctor = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
    if (!Ctor) return;
    try {
      const result = await new Ctor().open();
      const hex = normalizeHex(result.sRGBHex);
      if (hex) setColorLens({ hex });
    } catch {
      // User cancelled native picker.
    }
  }

  function applyHex(raw: string) {
    const hex = normalizeHex(raw);
    if (hex) setColorLens({ hex });
  }

  function copyHex(hex: string) {
    void navigator.clipboard?.writeText(hex);
    setNotice(`Copied ${hex}`);
  }

  function toggleTab(next: ColorLensTab) {
    setColorLens({ tab: tab === next ? null : next });
  }

  async function arrangeItems(mode: "spectrum" | "magnet") {
    if (!canvas || !canEdit) return;
    const pool =
      selectedIds.length > 1
        ? selectedIds.map((id) => canvas.items[id]).filter((item): item is NonNullable<typeof item> => Boolean(item && !isArea(item)))
        : matches.length > 1
          ? matches.map((m) => canvas.items[m.itemId]).filter((item): item is NonNullable<typeof item> => Boolean(item && !isArea(item)))
          : Object.values(canvas.items).filter((item) => !isArea(item));
    if (pool.length < 2) {
      setNotice("Need at least two items to arrange");
      return;
    }
    const plan = planSpectrumArrange(pool, {
      mode,
      ...(mode === "magnet" && activeHex ? { anchorHex: activeHex } : {}),
    });
    if (plan.moves.length === 0) return;
    try {
      await sendEchoed(
        canvasId,
        actor,
        plan.moves.length === 1 ? { type: "item.move", ...plan.moves[0]! } : { type: "items.move", moves: plan.moves },
      );
      setNotice(`Arranged ${plan.moves.length} items by ${plan.mode}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not arrange items");
    }
  }

  async function pourArchiveItems(itemsToPour: readonly ArchiveColorItem[]) {
    if (!canvas || !canEdit || !activeHex || itemsToPour.length === 0) return;
    setPouringId(itemsToPour.length === 1 ? itemsToPour[0]!.id : "all");
    try {
      const group = newGroupId();
      const tileW = 300;
      const tileH = 240;
      const cols = Math.min(4, itemsToPour.length);
      const spot = nearestFreeSpot(
        { x: 80, y: 80, width: cols * (tileW + 24), height: Math.ceil(itemsToPour.length / cols) * (tileH + 24) },
        Object.values(canvas.items),
      );
      let added = 0;
      for (const entry of itemsToPour) {
        let res: Response;
        try {
          res = await fetch(entry.thumbUrl);
        } catch {
          continue;
        }
        if (!res.ok) continue;
        const checked = safeArchiveRasterMime(res.headers.get("content-type"));
        if (!checked) continue;
        const rawBlob = await res.blob();
        const blob = rawBlob.type === checked.mime ? rawBlob : new Blob([rawBlob], { type: checked.mime });
        const filename = archiveTileFilename(entry.title, checked.ext);
        const upload = await uploadBlob(canvasId, blob, filename);
        const col = added % cols;
        const row = Math.floor(added / cols);
        await sendEchoed(
          canvasId,
          actor,
          {
            type: "item.add",
            itemId: newItemId(),
            title: entry.title,
            width: tileW,
            height: tileH,
            placement: { x: spot.x + col * (tileW + 24), y: spot.y + row * (tileH + 24), chosen: true },
            properties: archiveItemProperties(entry, activeHex),
            version: {
              id: newVersionId(),
              blobHash: upload.blobHash,
              mimeType: checked.mime,
              filename,
              size: upload.size,
            },
          },
          group,
        );
        added++;
      }
      setNotice(
        added > 0
          ? `Poured ${added} archive tile${added === 1 ? "" : "s"} onto the canvas`
          : "No downloadable raster archive images were available to pour",
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not pour archive image");
    } finally {
      setPouringId(null);
    }
  }

  async function runRepaint() {
    if (!canvas || !canEdit || !activeHex) return;
    const to = normalizeHex(replaceTo);
    if (!to) {
      setNotice("Enter a valid target #hex to repaint");
      return;
    }
    setReplacing(true);
    try {
      const group = newGroupId();
      let updated = 0;
      let totalHits = 0;
      for (const item of Object.values(canvas.items)) {
        const ver = item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions.at(-1);
        if (!ver || !isTextEditableMime(ver.mimeType)) continue;
        let text: string;
        try {
          text = await readBlobText(canvasId, ver.blobHash);
        } catch {
          continue;
        }
        const res = replaceColorsInText(text, activeHex, to, { maxDeltaE: replaceDelta });
        if (!res.changed) continue;
        const blob = new Blob([res.text], { type: ver.mimeType });
        const upload = await uploadBlob(canvasId, blob, ver.filename);
        await sendEchoed(
          canvasId,
          actor,
          {
            type: "item.addVersion",
            itemId: item.id,
            version: {
              id: newVersionId(),
              blobHash: upload.blobHash,
              mimeType: ver.mimeType,
              filename: ver.filename,
              size: upload.size,
            },
          },
          group,
        );
        const nextSwatches = extractHexSwatchesFromText(res.text);
        if (nextSwatches.length > 0) {
          await sendEchoed(
            canvasId,
            actor,
            {
              type: "item.update",
              itemId: item.id,
              patch: { properties: { [COLOR_SWATCHES_PROP]: formatMoodSwatches(nextSwatches) } },
            },
            group,
          );
        }
        updated++;
        totalHits += res.count;
      }
      if (updated > 0) {
        setColorLens({ hex: to });
        setNotice(`Repainted ${totalHits} colour${totalHits === 1 ? "" : "s"} across ${updated} item${updated === 1 ? "" : "s"}`);
      } else {
        setNotice(`No HTML/CSS/SVG/DESIGN.md items matched ${activeHex} within ΔE ${replaceDelta}`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not repaint items");
    } finally {
      setReplacing(false);
    }
  }

  function closeLens() {
    setColorLens(null);
    setColorLensMatches({});
    if (activeTool === "dropper") setActiveTool("select");
  }

  const maxHistShare = paletteDna ? Math.max(0.05, ...paletteDna.hueHistogram.map((h) => h.share)) : 1;

  return (
    <div className="color-lens-hud" role="region" aria-label="Color dropper lens">
      {tab === "inspect" && report && (
        <div className="color-lens-drawer">
          <div>
            <div className="color-lens-section-title">
              OKLCH 50–950 Tonal Ramp · OKLCH({report.oklch.l}, {report.oklch.c}, {report.oklch.h}°) · click any stop to pivot
            </div>
            <div className="color-lens-ramp">
              {report.ramp.map((stop) => (
                <button
                  key={stop.step}
                  type="button"
                  className="color-lens-stop"
                  title={`${stop.step} · ${stop.hex}`}
                  onClick={() => setColorLens({ hex: stop.hex })}
                >
                  <span className="color-lens-stop-chip" style={{ background: stop.hex }} />
                  <span>{stop.step}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="color-lens-grid">
            <div>
              <div className="color-lens-section-title">Pigment & Material Lore</div>
              {report.pigments.map((p) => (
                <div key={p.name} className="color-lens-row">
                  <button
                    type="button"
                    className="color-lens-mini-chip"
                    style={{ background: p.hex }}
                    title={`Pivot to ${p.name} (${p.hex})`}
                    onClick={() => setColorLens({ hex: p.hex })}
                  />
                  <span>
                    <strong>{p.name}</strong> <span className="color-lens-meta">ΔE {p.deltaE} · {p.material}</span>
                  </span>
                </div>
              ))}
            </div>

            <div>
              <div className="color-lens-section-title">WCAG 2.2 Contrast & Lighting</div>
              <div className="color-lens-row">
                <span>
                  Light: <strong>{report.contrast.onLightGround}:1</strong> · Dark:{" "}
                  <strong>{report.contrast.onDarkGround}:1</strong>
                </span>
              </div>
              <div className="color-lens-row">
                <span className="color-lens-mini-chip" style={{ background: report.contrast.recommendedInk }} />
                <span>
                  Safe ink {report.contrast.recommendedInk}{" "}
                  <span className="color-lens-meta">({report.contrast.recommendedInkRatio}:1)</span>
                </span>
              </div>
              <div className="color-lens-row">
                <span className="color-lens-meta">
                  {report.lighting.temperature} (~{report.lighting.kelvinEstimate}K) · {report.lighting.moodHint} · mood push:{" "}
                  <strong>{report.lighting.suggestedPush}</strong>
                </span>
              </div>
            </div>

            <div>
              <div className="color-lens-section-title">Brand Proximity & Harmonies</div>
              {report.brands.map((b) => (
                <div key={b.name} className="color-lens-row">
                  <button
                    type="button"
                    className="color-lens-mini-chip"
                    style={{ background: b.hex }}
                    title={`Pivot to ${b.name} (${b.hex})`}
                    onClick={() => setColorLens({ hex: b.hex })}
                  />
                  <span>
                    {b.name} <span className="color-lens-meta">ΔE {b.deltaE}</span>
                    {b.collision && <span className="color-lens-warn"> · close</span>}
                  </span>
                </div>
              ))}
              <div className="color-lens-row">
                <span className="color-lens-meta">Harmonies:</span>
                {[report.harmonies.complementary, ...report.harmonies.analogous].map((h, i) => (
                  <button
                    key={`${h}-${i}`}
                    type="button"
                    className="color-lens-mini-chip"
                    style={{ background: h }}
                    title={i === 0 ? `Complement ${h}` : `Analogous ${h}`}
                    onClick={() => setColorLens({ hex: h })}
                  />
                ))}
                <span className="color-lens-meta">· CVD:</span>
                {[
                  ["Protanopia", report.cvd.protanopia],
                  ["Deuteranopia", report.cvd.deuteranopia],
                  ["Tritanopia", report.cvd.tritanopia],
                ].map(([label, h]) => (
                  <span key={label} className="color-lens-mini-chip" style={{ background: h }} title={`${label}: ${h}`} />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "archive" && activeHex && (
        <div className="color-lens-drawer">
          <div className="color-lens-archive-bar">
            <div className="color-lens-row">
              <span className="color-lens-section-title">Wikipedia, Wikimedia & Art Institute</span>
              {(["all", "aic", "wikimedia"] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  className={`color-lens-pill${archiveSource === src ? " active" : ""}`}
                  onClick={() => setArchiveSource(src)}
                >
                  {src === "all" ? "All" : src === "aic" ? "Art Institute" : "Wikimedia"}
                </button>
              ))}
            </div>
            <div className="color-lens-row">
              {archiveData?.wikipediaColorArticle && (
                <a
                  className="color-lens-archive-link"
                  href={archiveData.wikipediaColorArticle.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Wikipedia: {archiveData.wikipediaColorArticle.title} ↗
                </a>
              )}
              {canEdit && archiveData && archiveData.items.length > 0 && (
                <button
                  type="button"
                  className="color-lens-pill"
                  disabled={pouringId !== null}
                  onClick={() => void pourArchiveItems(archiveData.items.slice(0, 4))}
                >
                  {pouringId === "all" ? "Pouring…" : "Pour top 4 to canvas"}
                </button>
              )}
            </div>
          </div>

          {archiveLoading && <div className="color-lens-meta">Searching open-access archives for {activeHex}…</div>}

          {!archiveLoading && archiveData && archiveData.items.length > 0 && (
            <div className="color-lens-archive-grid">
              {archiveData.items.map((item) => (
                <div key={item.id} className="color-lens-archive-card">
                  <img className="color-lens-archive-thumb" src={item.thumbUrl} alt={item.title} loading="lazy" />
                  <div className="color-lens-archive-title" title={item.title}>
                    {item.title}
                  </div>
                  <div className="color-lens-meta">
                    {item.source === "aic" ? "Art Institute" : "Wikimedia"} · ΔE {item.deltaE}
                  </div>
                  <div className="color-lens-row">
                    {canEdit && (
                      <button
                        type="button"
                        className="color-lens-pill"
                        disabled={pouringId !== null}
                        onClick={() => void pourArchiveItems([item])}
                      >
                        {pouringId === item.id ? "Pouring…" : "Pour"}
                      </button>
                    )}
                    <a className="color-lens-archive-link" href={item.pageUrl} target="_blank" rel="noreferrer">
                      Source ↗
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}

          {!archiveLoading && archiveError && (
            <div className="color-lens-meta">Could not reach open-access archives: {archiveError}</div>
          )}

          {!archiveLoading && !archiveError && archiveData && archiveData.items.length === 0 && (
            <div className="color-lens-meta">
              No archive matches returned{archiveData.errors.length > 0 ? ` (${archiveData.errors.map((e) => e.message).join("; ")})` : ""}.
            </div>
          )}
        </div>
      )}

      {tab === "dna" && paletteDna && (
        <div className="color-lens-drawer">
          <div>
            <div className="color-lens-section-title">
              Canvas Palette DNA · {paletteDna.indexedItems}/{paletteDna.totalItems} items · Dark {Math.round(paletteDna.luminanceBands.dark * 100)}% · Mid {Math.round(paletteDna.luminanceBands.mid * 100)}% · Light {Math.round(paletteDna.luminanceBands.light * 100)}% · Neutral {Math.round(paletteDna.neutralShare * 100)}%
            </div>
            <div className="color-lens-hist">
              {paletteDna.hueHistogram.map((sector) => (
                <div key={sector.name} className="color-lens-hist-col" title={`${sector.name}: ${sector.count} swatches (${Math.round(sector.share * 100)}%)`}>
                  <span
                    className="color-lens-hist-bar"
                    style={{
                      background: sector.hex,
                      height: `${Math.max(8, Math.round((sector.share / maxHistShare) * 44))}px`,
                      opacity: sector.count > 0 ? 1 : 0.2,
                    }}
                  />
                  <span className="color-lens-hist-lbl">{sector.name.slice(0, 3)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="color-lens-grid">
            <div>
              <div className="color-lens-section-title">Counterpoint Seeds (What&apos;s Missing)</div>
              {paletteDna.counterpointSeeds.length === 0 && (
                <div className="color-lens-meta">Index items first (`isocan color index`) to compute counterpoints.</div>
              )}
              {paletteDna.counterpointSeeds.map((seed) => (
                <div key={seed.role} className="color-lens-row">
                  <button
                    type="button"
                    className="color-lens-mini-chip"
                    style={{ background: seed.hex }}
                    title={`Pivot lens to ${seed.hex}`}
                    onClick={() => setColorLens({ hex: seed.hex })}
                  />
                  <span>
                    <strong>{seed.role}</strong> <span className="color-lens-meta">{seed.hex} · {seed.reason}</span>
                  </span>
                </div>
              ))}
              {paletteDna.missingHues.length > 0 && (
                <div className="color-lens-meta">Unused hues: {paletteDna.missingHues.join(", ")}</div>
              )}
            </div>

            <div>
              <div className="color-lens-section-title">
                DESIGN.md Drift ({paletteDna.designDrift.status})
              </div>
              {paletteDna.designDrift.status === "no-system" && (
                <div className="color-lens-meta">No governing DESIGN.md on this canvas.</div>
              )}
              {paletteDna.designDrift.status !== "no-system" && (
                <>
                  <div className="color-lens-meta">
                    {paletteDna.designDrift.exactCount} exact · {paletteDna.designDrift.closeCount} close ·{" "}
                    {paletteDna.designDrift.offSystemCount} off-system
                  </div>
                  {paletteDna.designDrift.outliers.slice(0, 5).map((o) => (
                    <div key={o.itemId} className="color-lens-row">
                      <button
                        type="button"
                        className="color-lens-mini-chip"
                        style={{ background: o.hex }}
                        title={`Pivot X-Ray to ${o.hex}`}
                        onClick={() => setColorLens({ hex: o.hex })}
                      />
                      <span>
                        {o.title} <span className="color-lens-meta">ΔE {o.deltaE} from {o.nearestToken}</span>
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "replace" && canEdit && activeHex && (
        <div className="color-lens-drawer">
          <div className="color-lens-section-title">Find-and-Repaint (Chromatic Refactor across HTML/CSS/SVG/DESIGN.md)</div>
          <div className="color-lens-row">
            <span className="color-lens-mini-chip" style={{ background: activeHex }} />
            <span>{activeHex}</span>
            <span className="color-lens-meta">→</span>
            <span className="color-lens-mini-chip" style={{ background: normalizeHex(replaceTo) ?? activeHex }} />
            <input
              type="text"
              className="color-lens-hex"
              aria-label="Replacement hex colour"
              value={replaceTo}
              onChange={(e) => setReplaceTo(e.target.value)}
            />
            <label className="color-lens-slider">
              <span>ΔE ≤ {replaceDelta}</span>
              <input
                type="range"
                min={0}
                max={25}
                step={1}
                value={replaceDelta}
                onChange={(e) => setReplaceDelta(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className="color-lens-pill active"
              disabled={replacing || !normalizeHex(replaceTo)}
              onClick={() => void runRepaint()}
            >
              {replacing ? "Repainting…" : "Apply repaint (new versions)"}
            </button>
          </div>
          <div className="color-lens-meta">
            Stacks a new version on every modified HTML, CSS, SVG, or DESIGN.md item in one undoable group.
          </div>
        </div>
      )}

      <div className="color-lens-bar">
        {activeHexes.length > 0 ? (
          <div className="color-lens-chord">
            {activeHexes.map((hex, i) => (
              <span key={hex} className="color-lens-chord">
                <button
                  type="button"
                  className="color-lens-swatch"
                  style={{ background: hex }}
                  title={`Copy ${hex} (Shift+click or drag on an item to build a chord)`}
                  onClick={() => copyHex(hex)}
                />
                {i > 0 && (
                  <button
                    type="button"
                    className="color-lens-stop-rm"
                    aria-label={`Remove ${hex}`}
                    onClick={() => removeColorStop(hex)}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        ) : (
          <span className="color-lens-hint">Click to sample · Shift+click or drag for chord</span>
        )}

        <input
          type="text"
          className="color-lens-hex"
          aria-label="Sampled hex colour"
          placeholder="#2a7b74"
          value={draftHex}
          onChange={(e) => {
            setDraftHex(e.target.value);
            const normalized = normalizeHex(e.target.value);
            if (normalized) setColorLens({ hex: normalized });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") applyHex(draftHex);
          }}
        />

        {hasNativeEyeDropper && (
          <button
            type="button"
            className="color-lens-pill"
            title="Sample any pixel on screen (native EyeDropper)"
            onClick={() => void pickFromScreen()}
          >
            Screen pick
          </button>
        )}

        {activeHex && (
          <>
            <label className="color-lens-slider" title="Perceptual CIE L*a*b* ΔE tolerance">
              <span>ΔE ≤ {deltaLimit}</span>
              <input
                type="range"
                min={4}
                max={36}
                step={1}
                value={deltaLimit}
                onChange={(e) => setColorLens({ deltaE: Number(e.target.value) })}
              />
            </label>

            <button
              type="button"
              className="color-lens-pill"
              disabled={matches.length === 0}
              onClick={() => useUiStore.getState().setSelection(matches.map((m) => m.itemId))}
              title="Select every item resonating within this ΔE threshold"
            >
              {matches.length} resonant
            </button>

            {report?.designSystem.nearest && (
              <button
                type="button"
                className={`color-lens-pill ${report.designSystem.status === "exact" ? "drift-exact" : report.designSystem.status === "off-system" ? "drift-off" : ""}`}
                title={`Pivot X-Ray to DESIGN.md token ${report.designSystem.nearest.name} (${report.designSystem.nearest.hex})`}
                onClick={() => setColorLens({ hex: report.designSystem.nearest!.hex })}
              >
                {report.designSystem.status === "exact" ? "Token" : "Drift"}: {report.designSystem.nearest.name} (ΔE {report.designSystem.nearest.deltaE})
              </button>
            )}

            {canEdit && (
              <button
                type="button"
                className="color-lens-pill"
                title="Arrange items by OKLCH hue × luminance spectrum (one undo)"
                onClick={() => void arrangeItems("spectrum")}
              >
                Spectrum
              </button>
            )}

            <button
              type="button"
              className={`color-lens-pill${tab === "inspect" ? " active" : ""}`}
              onClick={() => toggleTab("inspect")}
            >
              Inspect
            </button>

            <button
              type="button"
              className={`color-lens-pill${tab === "archive" ? " active" : ""}`}
              onClick={() => toggleTab("archive")}
            >
              Archives
            </button>

            {canEdit && (
              <button
                type="button"
                className={`color-lens-pill${tab === "replace" ? " active" : ""}`}
                onClick={() => toggleTab("replace")}
              >
                Repaint
              </button>
            )}
          </>
        )}

        <button
          type="button"
          className={`color-lens-pill${tab === "dna" ? " active" : ""}`}
          onClick={() => toggleTab("dna")}
        >
          Palette DNA
        </button>

        <button type="button" className="color-lens-pill" aria-label="Close color lens" onClick={closeLens}>
          ×
        </button>
      </div>
    </div>
  );
}
