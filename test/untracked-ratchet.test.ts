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

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * **A ratchet reads the same before and after `git add`** (practice phase 4).
 *
 * The export ratchets listed files with plain `git ls-files`, which answers
 * from the index: a builder's suite was green with a new file on disk and red
 * the moment it was staged. Measured on a fixture repository, not this one,
 * because a file added here would move the real ratchets while they run.
 */
const measure = fileURLToPath(new URL("../scripts/measure.mjs", import.meta.url));
const TIMEOUT_MS = 30_000;

let root = "";
const env = (): NodeJS.ProcessEnv => ({
  PATH: process.env["PATH"] ?? "",
  HOME: root,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  ISOCAN_REPO_ROOT: root,
});
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env: env(), encoding: "utf8", timeout: TIMEOUT_MS });
const take = (metric: string) =>
  Number(execFileSync(process.execPath, [measure, metric], { cwd: root, env: env(), encoding: "utf8", timeout: TIMEOUT_MS }).trim());
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "acme-ratchet-")));
  git("init", "-q");
  write(".gitignore", "ignored/\n");
  write("packages/core/src/used.ts", "/** Acme's. */\nexport const acmeUsed = 1;\n");
  write("packages/core/src/user.ts", 'import { acmeUsed } from "./used.ts";\nconsole.log(acmeUsed);\n');
  git("add", ".");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe("the ratchets count files nobody has staged", () => {
  it.each(["unused-exports", "undocumented-exports"])("%s moves when the file appears, and not again when it is staged", (metric) => {
    expect(take(metric)).toBe(0);
    write("packages/core/src/fresh.ts", "export const acmeFresh = 1;\n");
    expect(take(metric), "an untracked export is invisible").toBe(1);
    git("add", ".");
    expect(take(metric), "`git add` moved the number").toBe(1);
  }, TIMEOUT_MS);

  it("sees a use in an untracked file too", () => {
    write("packages/core/src/fresh.ts", "/** Acme's. */\nexport const acmeFresh = 1;\n");
    expect(take("unused-exports")).toBe(1);
    write("packages/web/src/fresh-user.ts", "console.log(acmeFresh);\n");
    expect(take("unused-exports")).toBe(0);
  }, TIMEOUT_MS);

  it("leaves out what is ignored, and survives a file deleted but still in the index", () => {
    write("packages/core/src/ignored/built.ts", "export const acmeBuilt = 1;\n");
    expect(take("unused-exports")).toBe(0);
    fs.rmSync(path.join(root, "packages/core/src/user.ts"));
    expect(take("unused-exports")).toBe(1);
  }, TIMEOUT_MS);
});
