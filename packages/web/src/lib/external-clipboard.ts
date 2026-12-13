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

/**
 * **External-app clipboard parity & internal marker isolation** (OS1 ADR 0372 D9).
 *
 * Keeps internal isocan node cloning isolated from system clipboard text so
 * pasting images, documents, or notes into Google Slides, Docs, or Chat never
 * leaks internal markers:
 * - Images write clean `image/png` with **no** `text/plain` (so Slides/Docs/Chat
 *   pastes the picture rather than marker text).
 * - Documents/notes write clean sanitized `text/html` alongside clean
 *   `text/plain` with zero internal markers.
 */

import type { Item } from "@isocan/core";
import { itemKind } from "@isocan/core";
import { readBlob } from "./api.ts";

/** Canonical synchronous DataTransfer custom MIME for internal item cloning. */
export const ISOCAN_NODE_CLIPBOARD_MIME = "application/x-isocan-items";

/** Canonical Async Clipboard API custom web MIME for internal item cloning. */
export const ISOCAN_NODE_CLIPBOARD_WEB_MIME = "web application/x-isocan-items";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function renderInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  // Links: [label](url) — allow strict https only; strip unsafe schemes to plain label text.
  out = out.replace(/\[([^\]\n]+)\]\(([^\s)]+)\)/g, (_m, label: string, url: string) => {
    if (!isSafeHttpsUrl(url)) return label;
    return `<a href="${escapeHtml(url)}">${label}</a>`;
  });
  out = out.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  return out;
}

/**
 * Convert markdown/plain text into clean, script-free, class-free semantic HTML
 * suitable for pasting into Google Docs, Slides, or Chat (OS1 ADR 0372 D9).
 */
export function markdownToCleanClipboardHtml(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      blocks.push(`<h${level}>${renderInlineMarkdown(heading[2]!.trim())}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(`<li>${renderInlineMarkdown(lines[i]!.replace(/^\s*[-*+]\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(`<li>${renderInlineMarkdown(lines[i]!.replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        quoteLines.push(renderInlineMarkdown(lines[i]!.replace(/^\s*>\s?/, "")));
        i += 1;
      }
      blocks.push(`<blockquote><p>${quoteLines.join("<br>")}</p></blockquote>`);
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !/^#{1,6}\s+/.test(lines[i]!) &&
      !/^\s*[-*+]\s+/.test(lines[i]!) &&
      !/^\s*\d+\.\s+/.test(lines[i]!) &&
      !/^\s*>\s?/.test(lines[i]!)
    ) {
      paraLines.push(renderInlineMarkdown(lines[i]!));
      i += 1;
    }
    blocks.push(`<p>${paraLines.join("<br>")}</p>`);
  }

  return blocks.join("");
}

/** Pure system-clipboard payload plan produced for a copied canvas item. */
type ExternalClipboardPlan =
  | {
      readonly kind: "image";
      readonly mime: "image/png";
      readonly omitPlainText: true;
      readonly blobHash: string;
    }
  | {
      readonly kind: "rich_text";
      readonly html: string;
      readonly plainText: string;
    };

/**
 * Plan the clean external system-clipboard payload for a single copied item
 * (OS1 ADR 0372 D9):
 * - Ready image items write `image/png` with `omitPlainText: true` (never a raw marker).
 * - Markdown/document/note items write sanitized `text/html` + clean `text/plain`.
 */
export function buildExternalClipboardPlan(
  item: Item,
  textContent?: string | null,
): ExternalClipboardPlan | null {
  const version = item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions.at(-1);
  if (!version) return null;
  const kind = itemKind(item);
  if (kind === "image" && version.mimeType.startsWith("image/") && version.mimeType !== "image/svg+xml") {
    return {
      kind: "image",
      mime: "image/png",
      omitPlainText: true,
      blobHash: version.blobHash,
    };
  }
  const plain = (textContent ?? "").trim();
  if ((kind === "document" || version.mimeType.startsWith("text/")) && plain) {
    return {
      kind: "rich_text",
      html: markdownToCleanClipboardHtml(plain),
      plainText: plain,
    };
  }
  return null;
}

async function blobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    return new Blob([await blob.arrayBuffer()], { type: "image/png" });
  }
  const bmp = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bmp, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("png encode failed"))), "image/png");
    });
  } finally {
    bmp.close();
  }
}

/**
 * Best-effort write of a single copied canvas item to the system clipboard so
 * pasting into Google Slides, Docs, or Chat receives clean PNG or rich HTML
 * with zero internal markers (never throws; internal `uiStore` clipboard always
 * remains authoritative for same-tab/cross-canvas pastes).
 */
export async function syncCopiedItemsToSystemClipboard(
  canvasId: string,
  items: readonly Item[],
): Promise<boolean> {
  if (items.length !== 1) return false;
  if (typeof navigator === "undefined" || !navigator.clipboard || typeof ClipboardItem === "undefined") {
    return false;
  }
  const item = items[0]!;
  const version = item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions.at(-1);
  if (!version) return false;

  try {
    const kind = itemKind(item);
    if (kind === "image" && version.mimeType.startsWith("image/") && version.mimeType !== "image/svg+xml") {
      // Pass a Promise<Blob> directly to ClipboardItem so browsers accept the
      // write inside the synchronous user gesture without awaiting first.
      const pngPromise = readBlob(canvasId, version.blobHash).then((blob) =>
        blobToPng(blob.type ? blob : new Blob([blob], { type: version.mimeType || "image/png" })),
      );
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
      return true;
    }

    if (kind === "document" || (version.mimeType.startsWith("text/") && version.mimeType !== "text/html")) {
      const blob = await readBlob(canvasId, version.blobHash);
      const plain = await blob.text();
      const plan = buildExternalClipboardPlan(item, plain);
      if (!plan || plan.kind !== "rich_text") return false;
      const entry: Record<string, Blob> = {
        "text/plain": new Blob([plan.plainText], { type: "text/plain" }),
        "text/html": new Blob([plan.html], { type: "text/html" }),
      };
      await navigator.clipboard.write([new ClipboardItem(entry)]);
      return true;
    }
  } catch {
    // Clipboard denied or tab hidden: internal clipboard still holds the copy.
  }
  return false;
}
