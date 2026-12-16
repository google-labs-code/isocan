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

import { afterEach, beforeEach, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Daemon } from "@isocan/server";
import { startDaemon } from "@isocan/server/daemon";
import { cliEnv, runCli, type Run } from "./cli.ts";

const kit = { id: "usr_kit", name: "Kit" };
let homeDir: string;
let work: string;
let daemon: Daemon;

const portOf = (d: Daemon) => {
  const address = d.app.server.address();
  return typeof address === "object" && address ? address.port : 0;
};

beforeEach(async () => {
  homeDir = await fs.mkdtemp(path.join(os.tmpdir(), "isocan-copy-cli-home-"));
  work = await fs.mkdtemp(path.join(os.tmpdir(), "isocan-copy-cli-work-"));
  await fs.writeFile(
    path.join(homeDir, "identity.json"),
    JSON.stringify({ ...kit, createdAt: new Date().toISOString() }),
  );
  daemon = await startDaemon({ port: 0, home: homeDir, birthHome: null });
});

afterEach(async () => {
  await daemon.close();
  await Promise.allSettled(
    [homeDir, work].map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

const cli = (...args: string[]): Promise<Run> =>
  runCli(args, { cwd: work, env: cliEnv({ ISOCAN_HOME: homeDir, ISOCAN_PORT: String(portOf(daemon)) }) });
const ok = (run: Run) => {
  expect(run.code, run.stderr).toBe(0);
  return run;
};

it("copies a canvas by --from with a new name, supports --dry-run, and preserves items and theme", async () => {
  const made = ok(await cli("canvas", "new", "Acme Original", "-d", "Starter layout", "--json"));
  const { canvasId: sourceId } = JSON.parse(made.stdout) as { canvasId: string };

  ok(await cli("--canvas", sourceId, "canvas", "background", "meadow"));
  ok(await cli("--canvas", sourceId, "text", "Hello Acme", "--title", "Note One"));

  // Dry-run previews without creating a second canvas.
  const dry = ok(await cli("canvas", "copy", "Acme Preview", "--from", sourceId, "--dry-run", "--json"));
  const preview = JSON.parse(dry.stdout) as { dryRun: boolean; copiedCount: number; title: string };
  expect(preview.dryRun).toBe(true);
  expect(preview.copiedCount).toBe(1);
  expect(preview.title).toBe("Acme Preview");

  // Real copy creates a new canvas carrying over items and background.
  const copied = ok(await cli("canvas", "copy", "Acme Fork", "--from", sourceId, "--json"));
  const result = JSON.parse(copied.stdout) as {
    dryRun: boolean;
    canvasId: string;
    title: string;
    copiedCount: number;
    skipped: unknown[];
  };
  expect(result.dryRun).toBe(false);
  expect(result.canvasId).not.toBe(sourceId);
  expect(result.title).toBe("Acme Fork");
  expect(result.copiedCount).toBe(1);
  expect(result.skipped).toHaveLength(0);

  const shown = ok(await cli("canvas", "show", result.canvasId, "--json"));
  const details = JSON.parse(shown.stdout) as {
    title: string;
    description: string;
    properties: Record<string, string>;
    itemCount: number;
  };
  expect(details.title).toBe("Acme Fork");
  expect(details.description).toBe("Starter layout");
  expect(details.properties.theme).toBe("meadow");
  expect(details.itemCount).toBe(1);
});
