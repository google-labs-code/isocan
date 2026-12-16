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

import type { Command } from "commander";
import {
  governingDesign,
  isArea,
  nearestFreeSpot,
  newGroupId,
  newItemId,
  newVersionId,
  parseDesign,
  titleSlug,
  type CanvasContents,
  type DesignTokens,
  type Item,
} from "@isocan/core";
import {
  COLOR_SWATCHES_PROP,
  DEFAULT_RESONANCE_DELTA_E,
  auditCanvasPalette,
  extractHexSwatchesFromText,
  findResonantItems,
  inspectColor,
  itemColorSwatches,
  matchDesignTokens,
  normalizeHex,
  planSpectrumArrange,
  replaceColorsInText,
} from "@isocan/core/dropper";
import {
  archiveItemProperties,
  safeArchiveRasterMime,
  searchColorArchives,
  type ArchiveSource,
} from "@isocan/core/dropper-archive";
import { formatMoodSwatches } from "@isocan/core/mood";
import type { Ctx } from "./ctx.ts";
import { printJson, printTable } from "./output.ts";
import { onCanvas, withContext } from "./run.ts";

function currentVersion(item: Item) {
  return item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions.at(-1) ?? null;
}

function resolveItemRef(canvas: CanvasContents, ref: string): Item | null {
  const needle = ref.trim();
  if (!needle) return null;
  if (canvas.items[needle]) return canvas.items[needle]!;
  const lower = needle.toLowerCase();
  const items = Object.values(canvas.items);
  return (
    items.find((i) => i.id.toLowerCase().startsWith(lower)) ??
    items.find((i) => i.title.toLowerCase() === lower) ??
    items.find((i) => i.title.toLowerCase().startsWith(lower)) ??
    null
  );
}

async function readGoverningTokens(ctx: Ctx, canvasId: string, canvas: CanvasContents): Promise<DesignTokens | null> {
  const gov = governingDesign(canvas, []);
  if (!gov) return null;
  const ver = currentVersion(gov.item);
  if (!ver) return null;
  try {
    const bytes = await ctx.client.downloadBlob(canvasId, ver.blobHash);
    const text = new TextDecoder().decode(bytes);
    return parseDesign(text).tokens;
  } catch {
    return null;
  }
}

function isTextExtractable(mimeType: string): boolean {
  return (
    mimeType.startsWith("text/") ||
    mimeType === "image/svg+xml" ||
    mimeType === "application/json" ||
    mimeType === "application/xml"
  );
}

function archiveFilename(title: string, ext: string): string {
  const slug = titleSlug(title, { max: 48, ascii: true }) || "archive-image";
  return `${slug}.${ext}`;
}

/**
 * **`isocan color` — Dropper on the CLI** (`docs/projects/dropper/design.md`,
 * dropper phases 0–3). Shares `@isocan/core/dropper` and `@isocan/core/dropper-archive`
 * with the browser so ΔE resonance, spectrum arrange, open-archive search,
 * chromatic refactor, and Palette DNA audit match identically on both surfaces.
 */
export function registerColor(program: Command, ctxOf: (cmd: Command) => Promise<Ctx>): void {
  const color = program
    .command("color")
    .description("Dropper resonance, pigment/OKLCH inspection, spectrum arrange, Wikipedia/museum archives, repaint, and Palette DNA audit")
    .option("--canvas <canvas>");

  color
    .command("find <hexOrItem> [moreHexes...]")
    .description("Find canvas items near one or more hex colours (or another item's swatches) within perceptual CIE L*a*b* ΔE")
    .option("--delta <n>", `maximum CIE L*a*b* ΔE distance (default ${DEFAULT_RESONANCE_DELTA_E})`, String(DEFAULT_RESONANCE_DELTA_E))
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const target = String(args[0] ?? "").trim();
        const extra = ((args[1] as string[] | undefined) ?? []).map((s) => s.trim()).filter(Boolean);
        const opts = (args[2] ?? {}) as { delta?: string };
        const maxDeltaE = Number(opts.delta ?? DEFAULT_RESONANCE_DELTA_E);
        if (!Number.isFinite(maxDeltaE) || maxDeltaE < 0) {
          throw new Error(`invalid --delta "${opts.delta}" — expected a non-negative number`);
        }

        const { canvas } = await ctx.client.snapshot(handle.id);
        const directHex = normalizeHex(target);
        let queries: string[];
        let sourceItem: Item | null = null;

        if (directHex) {
          queries = [directHex];
          for (const raw of extra) {
            const h = normalizeHex(raw);
            if (!h) throw new Error(`invalid chord colour "${raw}" — expected #rgb or #rrggbb`);
            if (!queries.includes(h)) queries.push(h);
          }
        } else {
          sourceItem = resolveItemRef(canvas, target);
          if (!sourceItem) {
            throw new Error(`"${target}" is neither a #hex colour nor an item on this canvas`);
          }
          queries = itemColorSwatches(sourceItem).map((s) => s.hex);
          if (queries.length === 0) {
            throw new Error(`"${sourceItem.title}" has no indexed swatches yet — run \`isocan color index ${sourceItem.id}\` first`);
          }
        }

        const matches = findResonantItems(canvas, queries, {
          maxDeltaE,
          ...(sourceItem ? { excludeIds: new Set([sourceItem.id]) } : {}),
        });
        const tokens = await readGoverningTokens(ctx, handle.id, canvas);
        const designSystem = matchDesignTokens(queries[0]!, tokens);

        if (ctx.json) {
          printJson({
            canvasId: handle.id,
            query: queries,
            sourceItemId: sourceItem?.id ?? null,
            maxDeltaE,
            designSystem,
            matches,
          });
          return;
        }

        const label = sourceItem ? `${sourceItem.title} (${queries.join(", ")})` : queries.join(" + ");
        console.log(`Resonance for ${label} (ΔE ≤ ${maxDeltaE}): ${matches.length} item${matches.length === 1 ? "" : "s"}`);
        if (designSystem.nearest) {
          console.log(
            `DESIGN.md: ${designSystem.status} — nearest ${designSystem.nearest.name} (${designSystem.nearest.hex}, ΔE ${designSystem.nearest.deltaE})`,
          );
        }
        if (matches.length === 0) {
          console.log("No matching items. Run `isocan color index` to extract swatches from images and HTML/SVG screens.");
          return;
        }
        console.log("");
        printTable(
          matches.map((m) => ({
            id: m.itemId,
            title: m.title,
            deltaE: String(m.minDeltaE),
            stops: `${m.matchedStops}/${queries.length}`,
            matched: m.matchedHex,
            source: m.source,
          })),
        );
      }),
    );

  color
    .command("inspect <hex>")
    .description("Reverse-engineer a hex colour locally: OKLCH ramp, WCAG contrast, pigments, brand radar, lighting & harmonies")
    .option("--canvas <canvas>")
    .action(
      withContext(ctxOf, async (ctx, args) => {
        const raw = String(args[0] ?? "").trim();
        const opts = (args[1] ?? {}) as { canvas?: string };
        if (opts.canvas) ctx.canvasRef = opts.canvas;

        let tokens: DesignTokens | null = null;
        try {
          const { resolveCanvas } = await import("@isocan/api");
          const handle = await resolveCanvas(ctx);
          const { canvas } = await ctx.client.snapshot(handle.id);
          tokens = await readGoverningTokens(ctx, handle.id, canvas);
        } catch {
          // Local inspection still works with no bound canvas or offline daemon.
        }

        const report = inspectColor(raw, tokens);
        if (!report) {
          throw new Error(`invalid colour "${raw}" — expected #rgb or #rrggbb`);
        }

        if (ctx.json) {
          printJson(report);
          return;
        }

        console.log(`${report.hex}  (${report.spoken ?? "unclassified"})`);
        console.log(
          `RGB(${report.rgb.r}, ${report.rgb.g}, ${report.rgb.b})  HSL(${report.hsl.h}°, ${Math.round(report.hsl.s * 100)}%, ${Math.round(report.hsl.l * 100)}%)  OKLCH(${report.oklch.l}, ${report.oklch.c}, ${report.oklch.h}°)`,
        );
        console.log(
          `Contrast: light ${report.contrast.onLightGround}:1 · dark ${report.contrast.onDarkGround}:1 · recommended ink ${report.contrast.recommendedInk} (${report.contrast.recommendedInkRatio}:1)`,
        );
        if (report.designSystem.nearest) {
          console.log(
            `DESIGN.md: ${report.designSystem.status} — nearest ${report.designSystem.nearest.name} (${report.designSystem.nearest.hex}, ΔE ${report.designSystem.nearest.deltaE})`,
          );
        }
        console.log(
          `Lighting: ${report.lighting.temperature} (~${report.lighting.kelvinEstimate}K) · ${report.lighting.moodHint} · mood push → ${report.lighting.suggestedPush}`,
        );
        console.log(
          `Pigments: ${report.pigments.map((p) => `${p.name} (${p.hex}, ΔE ${p.deltaE} — ${p.material})`).join("; ")}`,
        );
        const brandLine = report.brands
          .map((b) => `${b.name} (${b.hex}, ΔE ${b.deltaE}${b.collision ? " ⚠ close" : ""})`)
          .join("; ");
        console.log(`Brands:   ${brandLine}`);
        console.log(
          `Harmonies: complement ${report.harmonies.complementary} · analogous ${report.harmonies.analogous.join(", ")}`,
        );
        console.log(
          `CVD:      protan ${report.cvd.protanopia} · deutan ${report.cvd.deuteranopia} · tritan ${report.cvd.tritanopia}`,
        );
        console.log(`OKLCH ramp: ${report.ramp.map((s) => `${s.step}:${s.hex}`).join(" ")}`);
      }),
    );

  color
    .command("index [items...]")
    .description("Extract and cache canonical `colorSwatches` on canvas items (images, HTML, CSS, SVG, DESIGN.md)")
    .option("--force", "recompute swatches even on items that already have `colorSwatches`")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const refs = (args[0] as string[] | undefined) ?? [];
        const opts = (args[1] ?? {}) as { force?: boolean };
        const { canvas } = await ctx.client.snapshot(handle.id);

        const targets: Item[] =
          refs.length > 0
            ? refs.map((ref) => {
                const found = resolveItemRef(canvas, ref);
                if (!found) throw new Error(`no item matching "${ref}"`);
                return found;
              })
            : Object.values(canvas.items);

        const group = newGroupId();
        const indexed: Array<{ itemId: string; title: string; count: number; topHex: string }> = [];
        const skipped: Array<{ itemId: string; title: string; reason: string }> = [];

        for (const item of targets) {
          if (!opts.force && item.properties[COLOR_SWATCHES_PROP]) {
            skipped.push({ itemId: item.id, title: item.title, reason: "already indexed" });
            continue;
          }
          const ver = currentVersion(item);
          if (!ver) {
            skipped.push({ itemId: item.id, title: item.title, reason: "no version" });
            continue;
          }

          let swatches = [] as ReturnType<typeof extractHexSwatchesFromText>;
          if (ver.mimeType.startsWith("image/") && ver.mimeType !== "image/svg+xml") {
            try {
              const res = await ctx.client.imageSwatches({ canvasId: handle.id, itemId: item.id });
              swatches = res.swatches;
            } catch {
              skipped.push({ itemId: item.id, title: item.title, reason: "image swatches unavailable on home" });
              continue;
            }
          } else if (isTextExtractable(ver.mimeType)) {
            try {
              const bytes = await ctx.client.downloadBlob(handle.id, ver.blobHash);
              const text = new TextDecoder().decode(bytes);
              swatches = extractHexSwatchesFromText(text);
            } catch {
              skipped.push({ itemId: item.id, title: item.title, reason: "blob unreadable" });
              continue;
            }
          } else {
            skipped.push({ itemId: item.id, title: item.title, reason: `unsupported mime ${ver.mimeType}` });
            continue;
          }

          if (swatches.length === 0) {
            skipped.push({ itemId: item.id, title: item.title, reason: "no hex colours found" });
            continue;
          }

          await ctx.client.sendOp(
            handle.id,
            ctx.actor,
            {
              type: "item.update",
              itemId: item.id,
              patch: { properties: { [COLOR_SWATCHES_PROP]: formatMoodSwatches(swatches) } },
            },
            group,
          );
          indexed.push({
            itemId: item.id,
            title: item.title,
            count: swatches.length,
            topHex: swatches[0]!.hex,
          });
        }

        if (ctx.json) {
          printJson({ canvasId: handle.id, indexed, skipped });
          return;
        }

        console.log(
          `Indexed ${indexed.length} item${indexed.length === 1 ? "" : "s"} (${skipped.length} skipped).`,
        );
        if (indexed.length > 0) {
          printTable(
            indexed.map((row) => ({
              id: row.itemId,
              title: row.title,
              swatches: String(row.count),
              dominant: row.topHex,
            })),
          );
        }
      }),
    );

  color
    .command("arrange [items...]")
    .description("Arrange canvas items into an OKLCH hue × luminance spectrum or gather by ΔE proximity to --hex")
    .option("--by <mode>", "spectrum (default) or magnet", "spectrum")
    .option("--hex <hex>", "anchor hex colour for --by magnet")
    .option("--columns <n>", "grid column count")
    .option("--gap <px>", "spacing between items in world px", "32")
    .option("--dry-run", "preview the arrangement without moving items")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const refs = (args[0] as string[] | undefined) ?? [];
        const opts = (args[1] ?? {}) as {
          by?: string;
          hex?: string;
          columns?: string;
          gap?: string;
          dryRun?: boolean;
        };
        const rawMode = (opts.by ?? "spectrum").trim().toLowerCase();
        if (rawMode !== "spectrum" && rawMode !== "magnet") {
          throw new Error(`invalid --by "${opts.by}" — expected "spectrum" or "magnet"`);
        }
        const mode = rawMode;
        if (mode === "magnet" && (!opts.hex || !normalizeHex(opts.hex))) {
          throw new Error("--by magnet requires a valid --hex <#rrggbb>");
        }
        let columns: number | undefined;
        if (opts.columns !== undefined) {
          const parsed = Number(opts.columns);
          if (!Number.isInteger(parsed) || parsed < 1) {
            throw new Error(`invalid --columns "${opts.columns}" — expected a positive integer`);
          }
          columns = parsed;
        }
        let gap: number | undefined;
        if (opts.gap !== undefined) {
          const parsed = Number(opts.gap);
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error(`invalid --gap "${opts.gap}" — expected a non-negative number`);
          }
          gap = parsed;
        }
        const { canvas } = await ctx.client.snapshot(handle.id);
        const targets: Item[] =
          refs.length > 0
            ? refs.map((ref) => {
                const found = resolveItemRef(canvas, ref);
                if (!found) throw new Error(`no item matching "${ref}"`);
                return found;
              })
            : Object.values(canvas.items).filter((item) => !isArea(item));

        const plan = planSpectrumArrange(targets, {
          mode,
          ...(opts.hex ? { anchorHex: opts.hex } : {}),
          ...(columns !== undefined ? { columns } : {}),
          ...(gap !== undefined ? { gap } : {}),
        });

        if (!opts.dryRun && plan.moves.length > 0) {
          await ctx.client.sendOp(
            handle.id,
            ctx.actor,
            plan.moves.length === 1
              ? { type: "item.move", ...plan.moves[0]! }
              : { type: "items.move", moves: plan.moves },
          );
        }

        if (ctx.json) {
          printJson({ canvasId: handle.id, applied: !opts.dryRun, ...plan });
          return;
        }
        console.log(
          `${opts.dryRun ? "Planned" : "Arranged"} ${plan.moves.length} item${plan.moves.length === 1 ? "" : "s"} by ${plan.mode}.`,
        );
        if (plan.order.length > 0) {
          printTable(
            plan.order.map((row) => ({
              id: row.itemId,
              title: row.title,
              hex: row.hex ?? "—",
              hue: row.hue !== null ? `${row.hue}°` : "neutral",
              deltaE: row.deltaE !== null ? String(row.deltaE) : "—",
            })),
          );
        }
      }),
    );

  color
    .command("archive <hex>")
    .description("Find real-world images matching a colour on Wikipedia, Wikimedia Commons, and the Art Institute of Chicago; --add pours them onto the canvas")
    .option("--source <source>", "all (default), wikimedia, or aic", "all")
    .option("--n <count>", "number of results (1..24)", "8")
    .option("--add", "download thumbnails and add them to the canvas as mood=candidate tiles")
    .option("--canvas <canvas>")
    .action(
      withContext(ctxOf, async (ctx, args) => {
        const rawHex = String(args[0] ?? "").trim();
        const opts = (args[1] ?? {}) as { source?: string; n?: string; add?: boolean; canvas?: string };
        if (opts.canvas) ctx.canvasRef = opts.canvas;

        const rawSource = (opts.source ?? "all").trim().toLowerCase();
        if (rawSource !== "all" && rawSource !== "wikimedia" && rawSource !== "aic") {
          throw new Error(`invalid --source "${opts.source}" — expected "all", "wikimedia", or "aic"`);
        }
        const source: ArchiveSource = rawSource;
        const limit = Number(opts.n ?? 8);
        if (!Number.isInteger(limit) || limit < 1) {
          throw new Error(`invalid --n "${opts.n}" — expected a positive integer`);
        }

        const result = await searchColorArchives(rawHex, { source, limit });
        const added: Array<{ itemId: string; title: string; source: string; sourceUrl: string }> = [];

        if (opts.add && result.items.length > 0) {
          const { resolveCanvas } = await import("@isocan/api");
          const handle = await resolveCanvas(ctx);
          const { canvas } = await ctx.client.snapshot(handle.id);
          const group = newGroupId();
          const tileW = 300;
          const tileH = 240;
          const cols = Math.min(4, Math.max(1, result.items.length));
          const rows = Math.ceil(result.items.length / cols);
          const spot = nearestFreeSpot(
            { x: 80, y: 80, width: cols * (tileW + 24), height: rows * (tileH + 24) },
            Object.values(canvas.items),
          );

          for (const entry of result.items) {
            let res: Response;
            try {
              res = await fetch(entry.thumbUrl);
            } catch {
              continue;
            }
            if (!res.ok) continue;
            const checked = safeArchiveRasterMime(res.headers.get("content-type"));
            if (!checked) continue;
            const bytes = new Uint8Array(await res.arrayBuffer());
            const filename = archiveFilename(entry.title, checked.ext);
            const upload = await ctx.client.uploadBlob(handle.id, bytes, checked.mime, filename);
            const itemId = newItemId();
            const slot = added.length;
            const col = slot % cols;
            const row = Math.floor(slot / cols);
            await ctx.client.sendOp(
              handle.id,
              ctx.actor,
              {
                type: "item.add",
                itemId,
                title: entry.title,
                width: tileW,
                height: tileH,
                placement: { x: spot.x + col * (tileW + 24), y: spot.y + row * (tileH + 24), chosen: true },
                properties: archiveItemProperties(entry, result.queryHex),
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
            added.push({ itemId, title: entry.title, source: entry.source, sourceUrl: entry.pageUrl });
          }
        }

        if (ctx.json) {
          printJson({ ...result, added });
          return;
        }

        console.log(
          `Archive matches for ${result.queryHex} (nearest pigment: ${result.nearestPigment}): ${result.items.length} found`,
        );
        if (result.wikipediaColorArticle) {
          console.log(`Wikipedia: ${result.wikipediaColorArticle.title} — ${result.wikipediaColorArticle.url}`);
        }
        if (result.errors.length > 0) {
          for (const err of result.errors) console.log(`Note (${err.source}): ${err.message}`);
        }
        if (result.items.length > 0) {
          console.log("");
          printTable(
            result.items.map((item) => ({
              source: item.source,
              deltaE: String(item.deltaE),
              hex: item.matchedHex,
              title: item.title.slice(0, 40),
              license: item.license.slice(0, 20),
              url: item.pageUrl,
            })),
          );
        }
        if (opts.add) {
          console.log(`\nPoured ${added.length} archive tile${added.length === 1 ? "" : "s"} onto the canvas.`);
        }
      }),
    );

  color
    .command("replace <fromHex> <toHex> [items...]")
    .description("Chromatic refactor: shift colours within --delta of <fromHex> to <toHex> across HTML/CSS/SVG/DESIGN.md items (stacks new versions)")
    .option("--delta <n>", "maximum CIE L*a*b* ΔE distance (default 10)", "10")
    .option("--dry-run", "report affected items without writing new versions")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const fromHex = normalizeHex(String(args[0] ?? ""));
        const toHex = normalizeHex(String(args[1] ?? ""));
        const refs = (args[2] as string[] | undefined) ?? [];
        const opts = (args[3] ?? {}) as { delta?: string; dryRun?: boolean };

        if (!fromHex) throw new Error(`invalid <fromHex> "${args[0]}"`);
        if (!toHex) throw new Error(`invalid <toHex> "${args[1]}"`);
        const maxDeltaE = Number(opts.delta ?? 10);
        if (!Number.isFinite(maxDeltaE) || maxDeltaE < 0) {
          throw new Error(`invalid --delta "${opts.delta}"`);
        }

        const { canvas } = await ctx.client.snapshot(handle.id);
        const targets: Item[] =
          refs.length > 0
            ? refs.map((ref) => {
                const found = resolveItemRef(canvas, ref);
                if (!found) throw new Error(`no item matching "${ref}"`);
                return found;
              })
            : Object.values(canvas.items);

        const group = newGroupId();
        const changed: Array<{ itemId: string; title: string; replacements: number }> = [];

        for (const item of targets) {
          const ver = currentVersion(item);
          if (!ver || !isTextExtractable(ver.mimeType)) continue;
          let text: string;
          try {
            const bytes = await ctx.client.downloadBlob(handle.id, ver.blobHash);
            text = new TextDecoder().decode(bytes);
          } catch {
            continue;
          }
          const res = replaceColorsInText(text, fromHex, toHex, { maxDeltaE });
          if (!res.changed) continue;

          if (!opts.dryRun) {
            const nextBytes = new TextEncoder().encode(res.text);
            const upload = await ctx.client.uploadBlob(handle.id, nextBytes, ver.mimeType, ver.filename);
            await ctx.client.sendOp(
              handle.id,
              ctx.actor,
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
              await ctx.client.sendOp(
                handle.id,
                ctx.actor,
                {
                  type: "item.update",
                  itemId: item.id,
                  patch: { properties: { [COLOR_SWATCHES_PROP]: formatMoodSwatches(nextSwatches) } },
                },
                group,
              );
            }
          }

          changed.push({ itemId: item.id, title: item.title, replacements: res.count });
        }

        if (ctx.json) {
          printJson({ canvasId: handle.id, fromHex, toHex, maxDeltaE, dryRun: Boolean(opts.dryRun), changed });
          return;
        }
        console.log(
          `${opts.dryRun ? "Would repaint" : "Repainted"} ${changed.length} item${changed.length === 1 ? "" : "s"} (${fromHex} → ${toHex}, ΔE ≤ ${maxDeltaE}).`,
        );
        if (changed.length > 0) {
          printTable(
            changed.map((row) => ({
              id: row.itemId,
              title: row.title,
              replacements: String(row.replacements),
            })),
          );
        }
      }),
    );

  color
    .command("audit")
    .description("Audit the canvas Palette DNA: 12-hue histogram, luminance balance, DESIGN.md drift outliers, and counterpoint seeds")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx) => {
        const { canvas } = await ctx.client.snapshot(handle.id);
        const tokens = await readGoverningTokens(ctx, handle.id, canvas);
        const audit = auditCanvasPalette(canvas, tokens);

        if (ctx.json) {
          printJson({ canvasId: handle.id, ...audit });
          return;
        }

        console.log(`Palette DNA (${audit.indexedItems}/${audit.totalItems} items have colour signatures)`);
        if (audit.dominantPalette.length > 0) {
          console.log(
            `Dominant: ${audit.dominantPalette.map((d) => `${d.hex} (${Math.round(d.share * 100)}%)`).join("  ")}`,
          );
        }
        console.log(
          `Luminance: dark ${Math.round(audit.luminanceBands.dark * 100)}% · mid ${Math.round(audit.luminanceBands.mid * 100)}% · light ${Math.round(audit.luminanceBands.light * 100)}% · neutral ${Math.round(audit.neutralShare * 100)}%`,
        );
        if (audit.designDrift.status !== "no-system") {
          console.log(
            `DESIGN.md drift: ${audit.designDrift.status} (${audit.designDrift.exactCount} exact, ${audit.designDrift.closeCount} close, ${audit.designDrift.offSystemCount} off-system)`,
          );
        }
        if (audit.missingHues.length > 0) {
          console.log(`Missing hues: ${audit.missingHues.join(", ")}`);
        }
        if (audit.counterpointSeeds.length > 0) {
          console.log("\nCounterpoint seeds:");
          for (const seed of audit.counterpointSeeds) {
            console.log(`  ${seed.hex}  ${seed.role} — ${seed.reason}`);
          }
        }
        if (audit.designDrift.outliers.length > 0) {
          console.log("\nOff-system outliers:");
          printTable(
            audit.designDrift.outliers.map((o) => ({
              id: o.itemId,
              title: o.title,
              hex: o.hex,
              nearest: o.nearestToken,
              deltaE: String(o.deltaE),
            })),
          );
        }
      }),
    );
}
