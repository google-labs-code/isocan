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

import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Command } from "commander";
import { newItemId, newVersionId, type Placement } from "@isocan/core";
import type { CliHost, CliModule } from "@isocan/cli/modulehost";
import guideText from "../agent-guide.md";
import {
  PROTOTYPE_BUILD_ROUTE,
  PROTOTYPE_TIERS,
  isPrototypeTier,
  prototypeModule,
  prototypeOverwriteRefusal,
  validateSelfContainedHtml,
  type PrototypeBuildResponse,
  type PrototypeTier,
} from "./core.ts";

const MAX_CONFINED_HTML_BYTES = 1024 * 1024;
const ALLOWED_HTML_EXTS = new Set([".html", ".htm"]);

/**
 * Confined local HTML file reader for `prototype publish` / `prototype_publish`
 * (OS1 ADR 0367 Wave 3 Slice 3C `localHtml.mjs`): resolves symlinks via
 * `realpathSync`, enforces containment within `rootDir`, requires a regular
 * `.html`/`.htm` file under 1 MiB, and validates self-contained HTML structure.
 */
export function readConfinedHtmlFile(
  filePath: string,
  rootDir: string = process.cwd(),
): { ok: true; html: string; resolvedPath: string; title: string } | { ok: false; error: string } {
  const raw = filePath.trim();
  if (!raw || raw.includes("\0")) {
    return { ok: false, error: "file_path must be a non-empty relative or workspace-confined path" };
  }
  let rootReal: string;
  try {
    rootReal = realpathSync(rootDir);
  } catch {
    return { ok: false, error: `workspace root does not exist: ${rootDir}` };
  }
  const candidate = path.resolve(rootReal, raw);
  let targetReal: string;
  try {
    const lst = lstatSync(candidate);
    if (lst.isSymbolicLink()) {
      targetReal = realpathSync(candidate);
    } else if (!lst.isFile()) {
      return { ok: false, error: `file_path is not a regular file: ${raw}` };
    } else {
      targetReal = realpathSync(candidate);
    }
  } catch {
    return { ok: false, error: `file_path not found: ${raw}` };
  }

  const rel = path.relative(rootReal, targetReal);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: false, error: `file_path escapes workspace root (${raw})` };
  }
  const ext = path.extname(targetReal).toLowerCase();
  if (!ALLOWED_HTML_EXTS.has(ext)) {
    return { ok: false, error: `file_path must be an .html or .htm file (got "${ext || "none"}")` };
  }

  let statSize: number;
  try {
    const stat = lstatSync(targetReal);
    if (!stat.isFile()) return { ok: false, error: `file_path target is not a regular file: ${raw}` };
    statSize = stat.size;
  } catch {
    return { ok: false, error: `could not inspect file_path: ${raw}` };
  }
  if (statSize > MAX_CONFINED_HTML_BYTES) {
    return {
      ok: false,
      error: `file_path exceeds ${MAX_CONFINED_HTML_BYTES} byte limit (${statSize} bytes)`,
    };
  }

  const rawText = readFileSync(targetReal, "utf8");
  const validated = validateSelfContainedHtml(rawText);
  if (!validated.ok) return { ok: false, error: validated.error };
  const baseName = path.basename(targetReal, ext).replace(/[-_]+/g, " ").trim() || "Prototype";
  return { ok: true, html: validated.html, resolvedPath: targetReal, title: baseName };
}

function register(host: CliHost): void {
  const proto = host.program
    .command("prototype")
    .description("Build sandboxed HTML prototypes across quick, standard, and app tiers");

  proto
    .command("build <prompt>")
    .description("Build a sandboxed HTML prototype (or delegate app-tier builds to a workbench session)")
    .option("--tier <tier>", `prototype tier (${PROTOTYPE_TIERS.join("|")})`, "quick")
    .option("--title <title>", "custom screen title")
    .option("--canvas <canvas>")
    .action(
      host.run(async (prompt: string, opts: { tier?: string; title?: string; canvas?: string }, cmd: Command) => {
        const tier: PrototypeTier = isPrototypeTier(opts.tier) ? opts.tier : "quick";
        const ctx = await host.ctxOf(cmd);
        const canvas = await host.resolveCanvas(ctx);
        const answer = await ctx.client.moduleRequest<PrototypeBuildResponse>("POST", PROTOTYPE_BUILD_ROUTE, {
          canvasId: canvas.id,
          prompt,
          tier,
          ...(opts.title ? { title: opts.title } : {}),
          actor: ctx.actor,
        });
        if (ctx.json) return host.printJson(answer);
        if (answer.delegated) {
          console.log(`delegated (${answer.tier}) -> ${answer.route}: ${answer.hint}`);
          return;
        }
        console.log(`built ${answer.tier} prototype ${answer.itemId}@${answer.versionId} (${answer.model})`);
      }),
    );

  proto
    .command("publish <file>")
    .description("Publish a local workspace-confined HTML file as a sandboxed prototype screen")
    .option("--title <title>", "custom screen title")
    .option("--item <item>", "existing prototype item to update in place (refuses multi-file workbench apps)")
    .option("--canvas <canvas>")
    .action(
      host.run(async (file: string, opts: { title?: string; item?: string; canvas?: string }, cmd: Command) => {
        const read = readConfinedHtmlFile(file);
        if (!read.ok) throw new Error(read.error);
        const ctx = await host.ctxOf(cmd);
        const canvas = await host.resolveCanvas(ctx);
        const snapshot = await ctx.client.snapshot(canvas.id);
        const filename = path.basename(read.resolvedPath);
        const bytes = Buffer.from(read.html, "utf8");
        const uploaded = await ctx.client.uploadBlob(canvas.id, bytes, "text/html", filename);
        const versionId = newVersionId();
        if (opts.item) {
          const target = host.resolveItem(snapshot, opts.item.replace(/^#/, ""));
          const refusal = prototypeOverwriteRefusal(target);
          if (refusal) throw new Error(refusal.error);
          await host.sendOp(ctx, canvas.id, {
            type: "item.addVersion",
            itemId: target.id,
            version: {
              id: versionId,
              blobHash: uploaded.blobHash,
              mimeType: "text/html",
              filename,
              size: uploaded.size,
            },
          });
          if (ctx.json) return host.printJson({ itemId: target.id, versionId, blobHash: uploaded.blobHash });
          console.log(`published ${file} -> ${target.id}@${versionId}`);
          return;
        }
        const itemId = newItemId();
        const title = opts.title?.trim() || read.title;
        const placement = host.placementFor(snapshot, {}, { width: 1280, height: 800 }) as Placement;
        await host.sendOp(ctx, canvas.id, {
          type: "item.add",
          itemId,
          title,
          width: 1280,
          height: 800,
          placement,
          version: {
            id: versionId,
            blobHash: uploaded.blobHash,
            mimeType: "text/html",
            filename,
            size: uploaded.size,
          },
          properties: { kind: "screen" },
        });
        if (ctx.json) return host.printJson({ itemId, versionId, blobHash: uploaded.blobHash });
        console.log(`published ${file} -> ${itemId}@${versionId}`);
      }),
    );
}

export const prototypeCli: CliModule = {
  core: prototypeModule,
  register,
  guide: guideText,
  tools: [
    {
      name: "build",
      title: "Build a sandboxed HTML prototype",
      description:
        "Generate a self-contained HTML screen prototype for quick/standard tiers or return the delegated workbench route for app-tier builds.",
      inputSchema: {
        prompt: z.string().trim().min(1).describe("Product or UI prompt for the prototype."),
        tier: z.enum(PROTOTYPE_TIERS).optional().describe("Prototype tier: quick, standard, or app."),
        title: z.string().trim().min(1).optional().describe("Optional title for the screen item."),
      },
      run: async ({ prompt, tier, title }: { prompt: string; tier?: PrototypeTier; title?: string }, host) => {
        const canvas = await host.canvas();
        return canvas.ctx.client.moduleRequest<PrototypeBuildResponse>(
          "POST",
          PROTOTYPE_BUILD_ROUTE,
          {
            canvasId: canvas.id,
            prompt,
            ...(tier ? { tier } : {}),
            ...(title ? { title } : {}),
            actor: canvas.ctx.actor,
          },
          host.signal,
        );
      },
    },
    {
      name: "publish",
      title: "Publish a local HTML file as a prototype screen",
      description:
        "Read a workspace-confined .html/.htm file from disk and publish it as a sandboxed HTML screen item (avoids stuffing large HTML into tool JSON; refuses multi-file workbench app overwrites).",
      inputSchema: {
        file_path: z.string().trim().min(1).describe("Workspace-confined path to a local .html or .htm file."),
        title: z.string().trim().min(1).optional().describe("Optional screen title."),
        itemId: z.string().trim().min(1).optional().describe("Optional existing single-file prototype item id to update."),
      },
      run: async (
        { file_path, title, itemId }: { file_path: string; title?: string; itemId?: string },
        host,
      ) => {
        const read = readConfinedHtmlFile(file_path);
        if (!read.ok) throw new Error(read.error);
        const canvas = await host.canvas();
        if (itemId) {
          const snapshot = await canvas.ctx.client.snapshot(canvas.id);
          const target = snapshot.canvas.items[itemId];
          if (!target) throw new Error(`item not found on ${canvas.id}: ${itemId}`);
          const refusal = prototypeOverwriteRefusal(target);
          if (refusal) throw new Error(refusal.error);
          return canvas.edit(target.id, { content: read.html, mime: "text/html" });
        }
        return canvas.add({
          content: read.html,
          mime: "text/html",
          title: title?.trim() || read.title,
        });
      },
    },
  ],
};

export default prototypeCli;
