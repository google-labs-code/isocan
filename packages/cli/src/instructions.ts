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

import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import {
  FILE_PROP,
  INSTRUCTIONS_FILENAME,
  INSTRUCTIONS_MAX_BYTES,
  INSTRUCTIONS_TITLE,
  cleanFilePath,
  extractInstructionSection,
  fileOf,
  instructionsItem,
  instructionsProperties,
  instructionsSizeRefusal,
  newItemId,
  newVersionId,
  parseInstructionHeadings,
  type Item,
} from "@isocan/core";
import { findBinding, listable } from "@isocan/server";
import type { Ctx } from "./ctx.ts";
import { printJson } from "./output.ts";
import { onCanvas } from "./run.ts";

async function readStdinUtf8(): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > INSTRUCTIONS_MAX_BYTES) {
      throw new Error(
        `Canvas instructions exceed the ${INSTRUCTIONS_MAX_BYTES.toLocaleString("en-US")}-byte (32 KiB) limit.`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function assertListableSegments(relPosix: string, label: string): void {
  const segs = relPosix.split("/").filter(Boolean);
  if (segs.length === 0) throw new Error(`invalid backing path "${label}"`);
  for (let i = 0; i < segs.length; i++) {
    const kind = i < segs.length - 1 ? "dir" : "file";
    if (!listable(segs[i]!, kind)) {
      throw new Error(
        `refusing path "${label}": segment "${segs[i]!}" is blocked by the file-tree policy`,
      );
    }
  }
}

/** Validate and normalize a repo-relative backing path against `cleanFilePath` and daemon `listable()` rules. */
export function normalizeBackingPath(raw: string): string {
  const cleaned = cleanFilePath(raw);
  if (cleaned === null) {
    throw new Error(
      `invalid backing path "${raw}": must be a relative repo path with no "..", leading "/", or dot segments`,
    );
  }
  assertListableSegments(cleaned, raw);
  return cleaned;
}

/** Resolve the directory bound to `expectedCanvasId` via `.isocan/project.json`; never falls back to `cwd`. */
export async function resolveBoundProjectRoot(
  expectedCanvasId: string,
  home: string,
  startDir = process.cwd(),
): Promise<string> {
  const binding = await findBinding(startDir, home);
  if (!binding) {
    throw new Error(
      "no bound project directory found (missing .isocan/project.json) — run inside a directory bound to this canvas, or use `isocan instructions set --file <path>`",
    );
  }
  if (binding.canvasId !== expectedCanvasId) {
    throw new Error(
      `directory "${binding.root}" is bound to canvas ${binding.canvasId}, not ${expectedCanvasId} — refusing to sync files across canvases`,
    );
  }
  return binding.root;
}

/** Read a regular, listable UTF-8 file contained inside `rootDir` (following symlinks inside the jail) up to 32 KiB. */
export async function readContainedRepoFile(rootDir: string, backingPath: string): Promise<string> {
  const cleaned = normalizeBackingPath(backingPath);
  const realRoot = await fs.realpath(rootDir);
  const candidate = path.resolve(realRoot, cleaned);
  const realFile = await fs.realpath(candidate);
  const rel = path.relative(realRoot, realFile);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`refusing to read "${backingPath}": resolves outside ${rootDir}`);
  }
  assertListableSegments(rel.split(path.sep).join("/"), backingPath);
  const stat = await fs.stat(realFile);
  if (!stat.isFile()) {
    throw new Error(`refusing to read "${backingPath}": not a regular file`);
  }
  if (stat.size > INSTRUCTIONS_MAX_BYTES) {
    throw new Error(
      `Canvas instructions are ${stat.size.toLocaleString("en-US")} bytes, past the ${INSTRUCTIONS_MAX_BYTES.toLocaleString("en-US")}-byte (32 KiB) limit.`,
    );
  }
  return fs.readFile(realFile, "utf8");
}

async function readItemText(ctx: Ctx, canvasId: string, item: Item): Promise<string> {
  const ver = item.versions.find((v) => v.id === item.currentVersionId);
  if (!ver) return "";
  const bytes = await ctx.client.downloadBlob(canvasId, ver.blobHash);
  return new TextDecoder().decode(bytes);
}

async function writeInstructions(
  ctx: Ctx,
  canvasId: string,
  existing: Item | null,
  content: string,
  backingPath?: string,
): Promise<{ itemId: string; versionId: string; created: boolean; bytes: number }> {
  const refused = instructionsSizeRefusal(content);
  if (refused) throw new Error(refused);
  const bytes = new TextEncoder().encode(content);
  const uploaded = await ctx.client.uploadBlob(
    canvasId,
    bytes,
    "text/markdown",
    INSTRUCTIONS_FILENAME,
  );
  const versionId = newVersionId();
  if (existing) {
    const props = backingPath
      ? { ...instructionsProperties(), [FILE_PROP]: backingPath }
      : undefined;
    await ctx.client.sendOp(canvasId, ctx.actor, {
      type: "item.edit",
      itemId: existing.id,
      expectedVersionId: existing.currentVersionId,
      patch: props ? { properties: props } : {},
      version: {
        id: versionId,
        blobHash: uploaded.blobHash,
        mimeType: "text/markdown",
        filename: INSTRUCTIONS_FILENAME,
        size: uploaded.size,
      },
    });
    return { itemId: existing.id, versionId, created: false, bytes: bytes.byteLength };
  }
  const itemId = newItemId();
  const properties = {
    ...instructionsProperties(),
    ...(backingPath ? { [FILE_PROP]: backingPath } : {}),
  };
  await ctx.client.sendOp(canvasId, ctx.actor, {
    type: "item.add",
    itemId,
    title: INSTRUCTIONS_TITLE,
    width: 420,
    height: 320,
    // not chosen: server collision search resolves an open spot beside existing work.
    placement: { x: 80, y: 80 },
    properties,
    version: {
      id: versionId,
      blobHash: uploaded.blobHash,
      mimeType: "text/markdown",
      filename: INSTRUCTIONS_FILENAME,
      size: uploaded.size,
    },
  });
  return { itemId, versionId, created: true, bytes: bytes.byteLength };
}

/**
 * **`isocan instructions` — governing plain-language canvas guidance (`INSTRUCTIONS.md`).**
 *
 * Zero new ops: stores one pinned Markdown item (`role=instructions`,
 * `context=pinned`, ≤ 32 KiB) that agents read automatically via `context`,
 * summons payloads, and `@house`. People own edits; enrolled agents are
 * refused by the engine (HTTP 403 `instructions-people-only`) and propose
 * changes via `isocan propose` or a comment instead.
 */
export function registerInstructions(program: Command, ctxOf: (cmd: Command) => Promise<Ctx>): void {
  const cmd = program
    .command("instructions")
    .description("Read, set, or sync the canvas's governing INSTRUCTIONS.md (people edit; agents read)")
    .option("--canvas <canvas>")
    .addHelpText(
      "after",
      `
Plain-language rules every agent reads first on this canvas (tone, audience,
constraints, overnight norms, learned preferences — up to 32 KiB).

  isocan instructions                             # print INSTRUCTIONS.md
  isocan instructions --headings                  # list ## section headings
  isocan instructions --section "Visual Style"    # print one ## section
  isocan instructions set --file INSTRUCTIONS.md  # replace from a file (people only)
  isocan instructions set --text "## Tone\\n…"     # replace inline (people only)
  isocan instructions set --clear                 # move INSTRUCTIONS.md to trash
  isocan instructions sync [--path FILE]          # pull updates from a repo file`,
    );

  cmd
    .command("show", { isDefault: true })
    .description("Print the canvas's INSTRUCTIONS.md, its headings, or one section")
    .option("--headings", "List level-2 (##) headings only")
    .option("--section <name>", "Print a single level-2 (##) section (case-insensitive)")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const opts = (args[0] ?? {}) as { headings?: boolean; section?: string };
        const snapshot = await ctx.client.snapshot(handle.id);
        const inst = instructionsItem(snapshot.canvas);
        if (!inst) {
          if (ctx.json) {
            printJson({
              canvasId: handle.id,
              present: false,
              itemId: null,
              headings: [],
              content: null,
            });
            return;
          }
          console.log(
            "No canvas instructions (INSTRUCTIONS.md) set yet.\n" +
              'Run `isocan instructions set --file INSTRUCTIONS.md` or `isocan instructions set --text "…"`.',
          );
          return;
        }
        const content = await readItemText(ctx, handle.id, inst);
        const headings = parseInstructionHeadings(content);
        const backingPath = fileOf(inst);
        const bytes = new TextEncoder().encode(content).byteLength;

        if (opts.section !== undefined) {
          const section = extractInstructionSection(content, opts.section);
          if (section === null) {
            throw new Error(
              `no "## ${opts.section}" section in INSTRUCTIONS.md` +
                (headings.length ? ` (available: ${headings.join(", ")})` : ""),
            );
          }
          if (ctx.json) {
            printJson({ canvasId: handle.id, itemId: inst.id, section: opts.section, content: section });
            return;
          }
          console.log(section);
          return;
        }

        if (opts.headings) {
          if (ctx.json) {
            printJson({ canvasId: handle.id, itemId: inst.id, headings });
            return;
          }
          if (headings.length === 0) {
            console.log("(no ## headings in INSTRUCTIONS.md)");
          } else {
            for (const h of headings) console.log(h);
          }
          return;
        }

        if (ctx.json) {
          printJson({
            canvasId: handle.id,
            present: true,
            itemId: inst.id,
            title: inst.title,
            versionId: inst.currentVersionId,
            versionCount: inst.versions.length,
            updatedAt: inst.updatedAt,
            backingPath,
            bytes,
            headings,
            content,
          });
          return;
        }
        process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
      }),
    );

  cmd
    .command("set")
    .description("Set or clear the canvas's INSTRUCTIONS.md (people only, ≤ 32 KiB)")
    .option("--text <markdown>", "Inline Markdown content")
    .option("--file <path>", "Read Markdown from a file path (use - for stdin)")
    .option("--path <repo-file>", "Link a relative repo file path for future `sync` calls")
    .option("--clear", "Remove INSTRUCTIONS.md (moves to trash; undoable)")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const opts = (args[0] ?? {}) as {
          text?: string;
          file?: string;
          path?: string;
          clear?: boolean;
        };
        const snapshot = await ctx.client.snapshot(handle.id);
        const existing = instructionsItem(snapshot.canvas);

        if (opts.clear) {
          if (opts.text !== undefined || opts.file !== undefined || opts.path !== undefined) {
            throw new Error("--clear cannot be combined with --text, --file, or --path");
          }
          if (!existing) {
            if (ctx.json) printJson({ canvasId: handle.id, cleared: false });
            else console.log("No canvas instructions to clear.");
            return;
          }
          await ctx.client.sendOp(handle.id, ctx.actor, {
            type: "item.delete",
            itemId: existing.id,
          });
          if (ctx.json) printJson({ canvasId: handle.id, cleared: true, itemId: existing.id });
          else console.log(`Cleared INSTRUCTIONS.md (${existing.id}, moved to trash).`);
          return;
        }

        if (opts.text !== undefined && opts.file !== undefined) {
          throw new Error("pass either --text or --file, not both");
        }
        let content: string;
        if (opts.text !== undefined) {
          content = opts.text;
        } else if (opts.file !== undefined) {
          if (opts.file === "-") {
            content = await readStdinUtf8();
          } else {
            const filePath = path.resolve(opts.file);
            const stat = await fs.stat(filePath);
            if (stat.size > INSTRUCTIONS_MAX_BYTES) {
              throw new Error(
                `Canvas instructions are ${stat.size.toLocaleString("en-US")} bytes, past the ${INSTRUCTIONS_MAX_BYTES.toLocaleString("en-US")}-byte (32 KiB) limit.`,
              );
            }
            content = await fs.readFile(filePath, "utf8");
          }
        } else {
          throw new Error("pass --text <markdown>, --file <path>, or --clear");
        }

        const backingPath = opts.path !== undefined ? normalizeBackingPath(opts.path) : undefined;
        const result = await writeInstructions(ctx, handle.id, existing, content, backingPath);
        if (ctx.json) {
          printJson({ canvasId: handle.id, ...result, ...(backingPath ? { backingPath } : {}) });
          return;
        }
        const verb = result.created ? "Created" : "Updated";
        console.log(
          `${verb} INSTRUCTIONS.md (${result.itemId}, ${result.bytes.toLocaleString("en-US")} bytes)` +
            (backingPath ? ` · linked to ${backingPath}` : ""),
        );
      }),
    );

  cmd
    .command("sync")
    .description("Sync INSTRUCTIONS.md from its linked repo file (or --path)")
    .option("--path <repo-file>", "Repo file path to read and link")
    .option("--canvas <canvas>")
    .action(
      onCanvas(ctxOf, async (handle, ctx, args) => {
        const opts = (args[0] ?? {}) as { path?: string };
        const snapshot = await ctx.client.snapshot(handle.id);
        const existing = instructionsItem(snapshot.canvas);
        const rawPath = opts.path ?? (existing ? fileOf(existing) : null);
        if (!rawPath) {
          throw new Error(
            "no linked repo file on INSTRUCTIONS.md — pass `--path <file>` to link and sync one",
          );
        }
        const backingPath = normalizeBackingPath(rawPath);
        if (opts.path === undefined && !/\.(?:md|markdown)$/i.test(backingPath)) {
          throw new Error(
            `refusing to auto-sync non-Markdown linked file "${backingPath}" — pass \`--path ${backingPath}\` explicitly to confirm`,
          );
        }
        const rootDir = await resolveBoundProjectRoot(handle.id, ctx.home);
        const content = await readContainedRepoFile(rootDir, backingPath);
        if (existing) {
          const current = await readItemText(ctx, handle.id, existing);
          if (current === content && fileOf(existing) === backingPath) {
            if (ctx.json) {
              printJson({ canvasId: handle.id, itemId: existing.id, changed: false, backingPath });
              return;
            }
            console.log(`INSTRUCTIONS.md is already up to date with ${backingPath}.`);
            return;
          }
        }
        const result = await writeInstructions(ctx, handle.id, existing, content, backingPath);
        if (ctx.json) {
          printJson({ canvasId: handle.id, ...result, changed: true, backingPath });
          return;
        }
        console.log(
          `Synced INSTRUCTIONS.md from ${backingPath} (${result.itemId}, ${result.bytes.toLocaleString("en-US")} bytes).`,
        );
      }),
    );
}
