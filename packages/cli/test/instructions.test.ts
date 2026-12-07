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

import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { INSTRUCTIONS_MAX_BYTES } from "@isocan/core";
import {
  normalizeBackingPath,
  readContainedRepoFile,
  resolveBoundProjectRoot,
} from "../src/instructions.ts";

const dirs: string[] = [];

afterEach(async () => {
  while (dirs.length > 0) {
    await rm(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

async function makeTemp(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

describe("isocan instructions path & binding jail", () => {
  it("rejects traversal, absolute paths, dot segments, noise dirs, and secret-shaped filenames", () => {
    expect(() => normalizeBackingPath("../secret.md")).toThrow(/invalid backing path/i);
    expect(() => normalizeBackingPath("/etc/passwd")).toThrow(/invalid backing path/i);
    expect(() => normalizeBackingPath(".env")).toThrow(/invalid backing path/i);
    expect(() => normalizeBackingPath(".git/config")).toThrow(/invalid backing path/i);
    expect(() => normalizeBackingPath("config/credentials.json")).toThrow(/file-tree policy/i);
    expect(() => normalizeBackingPath("docs/my-credentials.md")).toThrow(/file-tree policy/i);
    expect(() => normalizeBackingPath("certs/server.key")).toThrow(/file-tree policy/i);
    expect(() => normalizeBackingPath("deploy/id_rsa_backup")).toThrow(/file-tree policy/i);
    expect(() => normalizeBackingPath("node_modules/pkg/README.md")).toThrow(/file-tree policy/i);
    expect(normalizeBackingPath("docs/INSTRUCTIONS.md")).toBe("docs/INSTRUCTIONS.md");
  });

  it("refuses sync when no .isocan/project.json marker exists or when bound to another canvas", async () => {
    const home = await makeTemp("isocan-inst-home-");
    const unbound = await makeTemp("isocan-inst-unbound-");
    await expect(resolveBoundProjectRoot("prj_target", home, unbound)).rejects.toThrow(
      /no bound canvas directory/i,
    );

    const repo = await makeTemp("isocan-inst-repo-");
    await mkdir(path.join(repo, ".isocan"), { recursive: true });
    await writeFile(
      path.join(repo, ".isocan", "project.json"),
      JSON.stringify({ projectId: "prj_other", title: "Other" }),
    );
    const sub = path.join(repo, "nested", "dir");
    await mkdir(sub, { recursive: true });

    await expect(resolveBoundProjectRoot("prj_target", home, sub)).rejects.toThrow(
      /bound to canvas prj_other, not prj_target/i,
    );
    const matched = await resolveBoundProjectRoot("prj_other", home, sub);
    expect(path.basename(matched)).toBe(path.basename(repo));
  });

  it("blocks symlinks escaping the root or targeting secret-shaped files and enforces 32 KiB", async () => {
    const repo = await makeTemp("isocan-inst-files-");
    const outside = await makeTemp("isocan-inst-outside-");
    await writeFile(path.join(outside, "leak.md"), "secret");
    await writeFile(path.join(repo, "credentials.md"), "secret-inside");
    await writeFile(path.join(repo, "INSTRUCTIONS.md"), "## Tone\nClear.\n");
    await writeFile(path.join(repo, "huge.md"), "x".repeat(INSTRUCTIONS_MAX_BYTES + 1));
    await symlink(path.join(outside, "leak.md"), path.join(repo, "escape.md"));
    await symlink(path.join(repo, "credentials.md"), path.join(repo, "innocent.md"));

    await expect(readContainedRepoFile(repo, "escape.md")).rejects.toThrow(/outside/i);
    await expect(readContainedRepoFile(repo, "innocent.md")).rejects.toThrow(/file-tree policy/i);
    await expect(readContainedRepoFile(repo, "huge.md")).rejects.toThrow(/32 KiB/i);
    expect(await readContainedRepoFile(repo, "INSTRUCTIONS.md")).toBe("## Tone\nClear.\n");
  });
});
