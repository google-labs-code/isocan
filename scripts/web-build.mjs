#!/usr/bin/env node
/**
 * **`vite build` for the web app, one at a time.** What `npm run build` runs.
 *
 * Vite empties `packages/web/dist` and then fills it. Two builds in one
 * checkout (two agents, or a build beside an `npm install` that builds) did
 * that over each other and left a `dist` matching neither (practice phase 4).
 * The second now waits for the first, then builds: the sources may have moved
 * since the first one read them.
 *
 * Arguments go to vite unchanged. A build aimed elsewhere with `--outDir`
 * (`release.mjs`) writes its own scratch directory and takes no lock.
 *
 * Vite runs in THIS process rather than in a child, so the lock lasts exactly
 * as long as the thing writing `dist`, whichever way that ends.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { acquireBuildLock } from "./lib/build-lock.mjs";

const web = fileURLToPath(new URL("../packages/web/", import.meta.url));
const dist = path.join(web, "dist");
const args = process.argv.slice(2);

process.chdir(web);

/** Where this build writes: the last `--outDir`, in either spelling, or `dist`. */
function outDir() {
  let out = dist;
  args.forEach((arg, i) => {
    if (arg === "--outDir" && args[i + 1]) out = path.resolve(web, args[i + 1]);
    else if (arg.startsWith("--outDir=")) out = path.resolve(web, arg.slice("--outDir=".length));
  });
  return out;
}

if (outDir() === dist) {
  const release = acquireBuildLock(`${dist}.lock`, {
    onWait: () => console.error("isocan: another build is writing packages/web/dist — waiting for it to finish"),
  });
  process.on("exit", release);
}

const vite = path.dirname(createRequire(path.join(web, "package.json")).resolve("vite/package.json"));
process.argv = [process.argv[0], path.join(vite, "bin/vite.js"), "build", ...args];
await import(pathToFileURL(process.argv[1]).href);
