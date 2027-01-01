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
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("..", import.meta.url));
const hookPath = path.join(repo, "scripts", "hooks", "prepare-commit-msg");
const TIMEOUT_MS = 10_000;

let tmp = "";
beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "acme-prepare-commit-msg-")));
});
afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env["PATH"] ?? "",
    HOME: tmp,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Acme Test",
    GIT_AUTHOR_EMAIL: "acme@example.com",
    GIT_COMMITTER_NAME: "Acme Test",
    GIT_COMMITTER_EMAIL: "acme@example.com",
  };
  for (const [k, v] of Object.entries(extra)) env[k] = v;
  return env;
}

let seq = 0;
function runHook(
  input: string,
  opts: { source?: string; env?: Record<string, string>; cwd?: string } = {},
): string {
  const file = path.join(tmp, `msg-${++seq}.txt`);
  fs.writeFileSync(file, input, "utf8");
  const args = [hookPath, file];
  if (opts.source !== undefined) args.push(opts.source);
  execFileSync("sh", args, {
    cwd: opts.cwd ?? tmp,
    env: cleanEnv(opts.env),
    timeout: TIMEOUT_MS,
  });
  return fs.readFileSync(file, "utf8");
}

describe("scripts/hooks/prepare-commit-msg", () => {
  it("is executable and leaves human commits untouched", () => {
    fs.accessSync(hookPath, fs.constants.X_OK);
    expect(runHook("feat: acme manual commit\n")).toBe("feat: acme manual commit\n");
  });

  it("appends TAG=agy and CONV when ANTIGRAVITY_AGENT is set", () => {
    const out = runHook("feat: acme change\n", {
      env: { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-acme-123" },
    });
    expect(out).toBe("feat: acme change\n\nTAG=agy\nCONV=conv-acme-123\n");

    const upper = runHook("feat: acme true\n", {
      env: { ANTIGRAVITY_AGENT: "TRUE" },
    });
    expect(upper).toBe("feat: acme true\n\nTAG=agy\n");
  });

  it("honours NO_AUTO_TAG and ISOCAN_NO_AUTO_TAG opt-outs", () => {
    expect(
      runHook("feat: opt out global\n", {
        env: { ANTIGRAVITY_AGENT: "1", NO_AUTO_TAG: "1" },
      }),
    ).toBe("feat: opt out global\n");
    expect(
      runHook("feat: opt out repo\n", {
        env: { ANTIGRAVITY_AGENT: "1", ISOCAN_NO_AUTO_TAG: "1" },
      }),
    ).toBe("feat: opt out repo\n");
  });

  it("skips merge commits and empty or comment-only messages", () => {
    const agent = { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-1" };
    expect(runHook("Merge branch 'main'\n", { source: "merge", env: agent })).toBe(
      "Merge branch 'main'\n",
    );
    expect(runHook("\n# Please enter the commit message\n", { env: agent })).toBe(
      "\n# Please enter the commit message\n",
    );
    expect(runHook("", { env: agent })).toBe("");
  });

  it("is idempotent, recognises comma-separated TAG tokens, and ignores fenced code", () => {
    const agent = { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-new" };
    expect(runHook("feat: already tagged\n\nTAG=foo,agy\nCONV=conv-old\n", { env: agent })).toBe(
      "feat: already tagged\n\nTAG=foo,agy\nCONV=conv-old\n",
    );
    expect(runHook("feat: tag only\n\nTAG=foo,agy\n", { env: agent })).toBe(
      "feat: tag only\n\nTAG=foo,agy\nCONV=conv-new\n",
    );
    expect(
      runHook("feat: example in fence\n\n```\nTAG=agy\nCONV=example\n```\n", { env: agent }),
    ).toBe("feat: example in fence\n\n```\nTAG=agy\nCONV=example\n```\n\nTAG=agy\nCONV=conv-new\n");
    expect(
      runHook("feat: inline span\n\n```TAG=agy``` is mentioned inline.\n\nTAG=agy\nCONV=conv-old\n", {
        env: agent,
      }),
    ).toBe("feat: inline span\n\n```TAG=agy``` is mentioned inline.\n\nTAG=agy\nCONV=conv-old\n");
  });

  it("keeps existing trailer blocks contiguous without gluing onto subjects or prose", () => {
    const agent = { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-2" };
    expect(runHook("feat: acme\n\nBUG=123\n", { env: agent })).toBe(
      "feat: acme\n\nBUG=123\nTAG=agy\nCONV=conv-2\n",
    );
    expect(
      runHook("feat: acme\n\nChange-Id: Iacme123\nTested-by: Acme <a@example.com>\n", { env: agent }),
    ).toBe("feat: acme\n\nChange-Id: Iacme123\nTested-by: Acme <a@example.com>\nTAG=agy\nCONV=conv-2\n");
    expect(runHook("Fixes: single-line subject\n", { env: agent })).toBe(
      "Fixes: single-line subject\n\nTAG=agy\nCONV=conv-2\n",
    );
    expect(runHook("feat: parser\n\nUpdated parser.\nFixes: empty input case.\n", { env: agent })).toBe(
      "feat: parser\n\nUpdated parser.\nFixes: empty input case.\n\nTAG=agy\nCONV=conv-2\n",
    );
  });

  it("inserts trailers before trailing comments and git scissors diffs", () => {
    const input = [
      "feat: verbose commit",
      "",
      "# Please enter the commit message.",
      "# ------------------------ >8 ------------------------",
      "# Do not modify or remove the line above.",
      "diff --git a/a b/a",
      "+TAG=agy",
      "",
    ].join("\n");
    const out = runHook(input, {
      env: { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-3" },
    });
    expect(out).toBe(
      [
        "feat: verbose commit",
        "",
        "TAG=agy",
        "CONV=conv-3",
        "",
        "# Please enter the commit message.",
        "# ------------------------ >8 ------------------------",
        "# Do not modify or remove the line above.",
        "diff --git a/a b/a",
        "+TAG=agy",
        "",
      ].join("\n"),
    );
  });

  it("rejects malformed conversation IDs and preserves CRLF line endings", () => {
    expect(
      runHook("feat: bad conv\n", {
        env: { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "bad conv\ninjected" },
      }),
    ).toBe("feat: bad conv\n\nTAG=agy\n");
    expect(
      runHook("feat: crlf\r\n", {
        env: { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv_4.a" },
      }),
    ).toBe("feat: crlf\r\n\r\nTAG=agy\r\nCONV=conv_4.a\r\n");
  });

  it("appends TAG=agy directly to conductor trailer blocks without splitting them", () => {
    const input = [
      "acme phase 1: synthetic slice",
      "",
      "Verify-Rounds: 2",
      "Claims-Held: 5/6",
      "Wall: 24m",
      "Cost: $1.85",
      "",
    ].join("\n");
    expect(
      runHook(input, {
        env: { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-phase" },
      }),
    ).toBe(
      [
        "acme phase 1: synthetic slice",
        "",
        "Verify-Rounds: 2",
        "Claims-Held: 5/6",
        "Wall: 24m",
        "Cost: $1.85",
        "TAG=agy",
        "CONV=conv-phase",
        "",
      ].join("\n"),
    );
  });

  it("runs cleanly through a real git commit and is listed by install-hooks.mjs", () => {
    const work = path.join(tmp, `repo-${++seq}`);
    fs.mkdirSync(work, { recursive: true });
    const git = (args: string[], extra: Record<string, string> = {}) =>
      execFileSync("git", args, { cwd: work, env: cleanEnv(extra), encoding: "utf8", timeout: TIMEOUT_MS });

    git(["init", "-q"]);
    fs.symlinkSync(hookPath, path.join(work, ".git", "hooks", "prepare-commit-msg"));
    fs.writeFileSync(path.join(work, "a.txt"), "acme\n");
    git(["add", "a.txt"]);
    git(["commit", "-q", "-m", "feat: real commit"], {
      ANTIGRAVITY_AGENT: "1",
      ANTIGRAVITY_CONVERSATION_ID: "conv-real",
    });
    expect(git(["log", "-1", "--pretty=%B"]).trim()).toBe(
      "feat: real commit\n\nTAG=agy\nCONV=conv-real",
    );

    fs.writeFileSync(path.join(work, "a.txt"), "acme-2\n");
    git(["add", "a.txt"]);
    git(["commit", "-q", "--amend", "--no-edit"], {
      ANTIGRAVITY_AGENT: "1",
      ANTIGRAVITY_CONVERSATION_ID: "conv-other",
    });
    expect(git(["log", "-1", "--pretty=%B"]).trim()).toBe(
      "feat: real commit\n\nTAG=agy\nCONV=conv-real",
    );

    const rebaseDir = path.join(work, ".git", "rebase-merge");
    fs.mkdirSync(rebaseDir);
    try {
      expect(
        runHook("feat: replayed commit\n", {
          cwd: work,
          source: "commit",
          env: { ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-rebase" },
        }),
      ).toBe("feat: replayed commit\n");
    } finally {
      fs.rmdirSync(rebaseDir);
    }

    const status = execFileSync(process.execPath, [path.join(repo, "scripts", "install-hooks.mjs"), "--status"], {
      cwd: repo,
      env: cleanEnv(),
      encoding: "utf8",
      timeout: TIMEOUT_MS,
    });
    expect(status).toContain("prepare-commit-msg");
  });
});
