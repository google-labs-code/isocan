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

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * **The opt-in push gate, through a real `git push`** (practice phase 4).
 *
 * The fixture repository carries this repo's hook and installer, a bare
 * remote, and a `test:deep` that writes down that it ran.
 */
const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const TIMEOUT_MS = 30_000;

let tmp = "";
let work = "";
let ran = "";
const run = (cmd: string, ...args: string[]) => {
  const r = spawnSync(cmd, args, {
    cwd: work,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: tmp,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Acme Test",
      GIT_AUTHOR_EMAIL: "acme@example.com",
      GIT_COMMITTER_NAME: "Acme Test",
      GIT_COMMITTER_EMAIL: "acme@example.com",
      NO_UPDATE_NOTIFIER: "1",
    },
  });
  return { status: r.status, out: r.stdout + r.stderr };
};
const ok = (cmd: string, ...args: string[]) => {
  const r = run(cmd, ...args);
  expect(r.status, `${cmd} ${args.join(" ")}\n${r.out}`).toBe(0);
  return r.out;
};
const hooks = (...args: string[]) => ok(process.execPath, "scripts/install-hooks.mjs", ...args);
const push = (...args: string[]) => run("git", "push", "-q", "origin", ...args);
const commit = (file: string, text: string) => {
  fs.writeFileSync(path.join(work, file), text);
  ok("git", "add", file);
  ok("git", "commit", "-q", "-m", `acme ${file}`);
};
const suite = (exit: number) =>
  JSON.stringify({
    private: true,
    scripts: { "test:deep": `node -e "require('fs').writeFileSync(process.argv[1], String(process.env.GIT_DIR)); process.exit(${exit})" ${JSON.stringify(ran)}` },
  });

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "acme-pre-push-")));
  work = path.join(tmp, "work");
  ran = path.join(tmp, "ran");
  fs.mkdirSync(path.join(work, "scripts"), { recursive: true });
  fs.cpSync(path.join(scripts, "hooks"), path.join(work, "scripts/hooks"), { recursive: true });
  fs.copyFileSync(path.join(scripts, "install-hooks.mjs"), path.join(work, "scripts/install-hooks.mjs"));
  ok("git", "init", "-q", "-b", "main");
  ok("git", "init", "-q", "--bare", path.join(tmp, "remote.git"));
  ok("git", "remote", "add", "origin", path.join(tmp, "remote.git"));
  ok("git", "add", "scripts");
  commit("package.json", suite(0));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe("test:deep before a push", () => {
  it("does not run for somebody who only installed the hooks", () => {
    hooks();
    expect(hooks("--status")).toContain("test:deep before a push: off");
    expect(push("main").status).toBe(0);
    expect(fs.existsSync(ran)).toBe(false);
  }, 60_000);

  it("runs once asked for, free of git's own hook environment, and stops when told to", () => {
    hooks("--deep");
    expect(hooks("--status")).toContain("test:deep before a push: on");
    expect(push("main").status).toBe(0);
    // A suite that inherited GIT_DIR would run its fixtures' git on this repo.
    expect(fs.readFileSync(ran, "utf8")).toBe("undefined");

    fs.rmSync(ran);
    hooks("--no-deep");
    commit("a.txt", "acme\n");
    expect(push("main").status).toBe(0);
    expect(fs.existsSync(ran)).toBe(false);
  }, 60_000);

  it("refuses the push when the suite is red", () => {
    hooks("--deep");
    commit("package.json", suite(1));
    const red = push("main");
    expect(red.status).not.toBe(0);
    expect(red.out).toContain("test:deep failed");
    expect(fs.existsSync(ran)).toBe(true);
  }, 60_000);

  it("refuses to vouch for commits the working tree is not", () => {
    hooks("--deep");
    // The half of a change that was never staged: green here, red on main.
    fs.writeFileSync(path.join(work, "left-behind.txt"), "acme\n");
    const dirty = push("main");
    expect(dirty.status).not.toBe(0);
    expect(dirty.out).toContain("left-behind.txt");
    fs.rmSync(path.join(work, "left-behind.txt"));

    ok("git", "branch", "older");
    commit("b.txt", "acme\n");
    const elsewhere = push("older");
    expect(elsewhere.status).not.toBe(0);
    expect(elsewhere.out).toContain("not checked out");
    expect(fs.existsSync(ran)).toBe(false);
  }, 60_000);

  it("has nothing to test when a push only deletes a branch", () => {
    ok("git", "push", "-q", "origin", "main:old");
    hooks("--deep");
    expect(push("--delete", "old").status).toBe(0);
    expect(fs.existsSync(ran)).toBe(false);
  }, 60_000);
});
