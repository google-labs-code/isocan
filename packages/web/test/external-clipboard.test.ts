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

import { describe, expect, it } from "vitest";
import type { Item } from "@isocan/core";
import {
  ISOCAN_NODE_CLIPBOARD_MIME,
  ISOCAN_NODE_CLIPBOARD_WEB_MIME,
  buildExternalClipboardPlan,
  markdownToCleanClipboardHtml,
} from "../src/lib/external-clipboard.ts";

function makeItem(id: string, mimeType: string): Item {
  const actor = { id: "u1", name: "Dion" };
  return {
    id,
    title: "Sample",
    description: "",
    x: 0,
    y: 0,
    width: 480,
    height: 360,
    createdAt: "2026-12-12T00:00:00Z",
    createdBy: actor,
    updatedAt: "2026-12-12T00:00:00Z",
    updatedBy: actor,
    currentVersionId: "v1",
    versions: [
      {
        id: "v1",
        blobHash: `blob_${id}`,
        mimeType,
        filename: "sample",
        size: 120,
        createdAt: "2026-12-12T00:00:00Z",
        createdBy: actor,
      },
    ],
    properties: {},
  };
}

describe("External-app clipboard parity (OS1 ADR 0372 D9)", () => {
  it("keeps custom internal clipboard MIME isolated from plain text", () => {
    expect(ISOCAN_NODE_CLIPBOARD_MIME).toBe("application/x-isocan-items");
    expect(ISOCAN_NODE_CLIPBOARD_WEB_MIME).toBe("web application/x-isocan-items");
  });

  it("plans PNG-only image clipboard payloads with omitPlainText so external apps paste pictures", () => {
    const plan = buildExternalClipboardPlan(makeItem("img1", "image/jpeg"));
    expect(plan).toEqual({
      kind: "image",
      mime: "image/png",
      omitPlainText: true,
      blobHash: "blob_img1",
    });
  });

  it("renders clean semantic HTML without scripts, app classes, or internal markers for documents", () => {
    const md = [
      "# Launch Plan",
      "",
      "Check **bold**, *italic*, `code`, and [docs](https://example.com/a) plus [bad](javascript:alert(1)).",
      "",
      "- First <script>alert(1)</script>",
      "- Second",
    ].join("\n");
    const html = markdownToCleanClipboardHtml(md);
    expect(html).toContain("<h1>Launch Plan</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain('<a href="https://example.com/a">docs</a>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("isocan-items");

    const plan = buildExternalClipboardPlan(makeItem("doc1", "text/markdown"), md);
    expect(plan?.kind).toBe("rich_text");
    if (plan?.kind === "rich_text") {
      expect(plan.plainText).toBe(md);
      expect(plan.html).toBe(html);
    }
  });
});
