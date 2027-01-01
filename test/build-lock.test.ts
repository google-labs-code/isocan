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

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error — a .mjs script with no types
import { acquireBuildLock } from "../scripts/lib/build-lock.mjs";
import { withoutComments } from "./source.ts";

const lib = new URL("../scripts/lib/build-lock.mjs", import.meta.url).href;
const read = (rel: string) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

let dir = "";
let file = "";
let child: ChildProcess | undefined;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "acme-lock-"));
  file = path.join(dir, "dist.lock");
});
afterEach(() => {
  child?.kill("SIGKILL");
  child = undefined;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Another process that takes the lock, says so, and holds it for `ms`. */
async function holder(ms: number) {
  const code = `import { acquireBuildLock } from ${JSON.stringify(lib)};
    const release = acquireBuildLock(${JSON.stringify(file)});
    console.log("held");
    setTimeout(release, ${ms});`;
  child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  await once(child.stdout!, "data");
  return child;
}

describe("the lock on packages/web/dist", () => {
  it("refuses a second builder while the first holds it, and says it is waiting", async () => {
    await holder(60_000);
    let waited = 0;
    expect(() => acquireBuildLock(file, { waitMs: 50, onWait: () => waited++ })).toThrow(/another build still holds/);
    expect(waited).toBe(1);
  });

  it("gives the second builder its turn when the first finishes", async () => {
    await holder(300);
    acquireBuildLock(file, { waitMs: 20_000 })();
  });

  it("is free again when the builder is killed: there is no stale lock to clear", async () => {
    const held = await holder(60_000);
    held.kill("SIGKILL");
    await once(held, "exit");
    let waited = 0;
    acquireBuildLock(file, { waitMs: 5_000, onWait: () => waited++ })();
    expect(waited).toBe(0);
  });

  it("is what the web app's build goes through", () => {
    expect(JSON.parse(read("../packages/web/package.json")).scripts.build).toMatch(/scripts\/web-build\.mjs$/);
    const build = withoutComments(read("../scripts/web-build.mjs"));
    expect(build.indexOf("acquireBuildLock(`${dist}.lock`")).toBeGreaterThan(-1);
    expect(build.indexOf("await import(")).toBeGreaterThan(build.indexOf("acquireBuildLock(`${dist}.lock`"));
  });
});
