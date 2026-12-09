# Phase 8 verification attempt — 9 December 2026

For Unison #525, against source commit
`1c38d391a7af6e3f7fe00a342f51b0a1480a2ea0`. **Phase 8 remains PART-DONE.**
The container-image walk could not start in this worker environment. This
record does not replace the [September source/runtime proof](verification-2026-09-13.md#remove-and-restore).

## Source proof rerun

From the repository root, the verification record's command passed:

```sh
npx vitest run packages/modules/design-competition/test packages/cli/test/rc-records.test.ts packages/cli/test/rc.test.ts
```

Five files, 67 tests passed, including the synthetic CLI bout and rc
publication/rollback tests. This does not exercise container packaging or
the browser removal/restoration walk.

## Repository checks

- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm test`: 907 files passed, eight failed, 11 skipped; 9,511 tests passed,
  20 failed, 113 skipped. The failures were 11 `tree.test.ts` attempts to
  create directories under the user's home; `ratchetroot.test.ts` and
  `roadmap.test.ts` attempts to write `~/.isocan/daemon.log` (all `EPERM`);
  six browser failures/timeouts across `design-partner-results.test.ts`,
  `design-partner-tools.test.ts`, `graders.test.ts` and
  `voicepageserved.test.ts`; and `sandbox.test.ts` expecting `~/.codex` in
  the harness write policy. The browser diagnostics included no
  `DevToolsActivePort` endpoint. An outside-sandbox `npm test` retry was
  rejected with `approval request failed`; no green full-suite claim is made.
- `git diff --check`: passed.

Only documentation changed. The deep and CI lanes were not run.

## Container preflight

`docker context ls` selected `desktop-linux`, using
`unix:///Users/dionalmaer/.docker/run/docker.sock`. `docker info` was
interrupted after it stalled; it printed client information and an empty
`Server:` section. A bounded probe made the failure explicit:

```sh
curl --max-time 10 --unix-socket /Users/dionalmaer/.docker/run/docker.sock http://localhost/_ping
```

It exited 28 after 10 seconds with zero bytes received. The request to repeat
the probe outside the sandbox was rejected with `approval request failed`.
These observations do not establish whether the engine itself is unavailable
or the sandbox prevents reaching it. No image was built, no container was
started, and no new snapshot or oplog digest is claimed.

## Outstanding walk — not executed

Use a disposable build context and synthetic canvas data; the checkout's
module must stay installed. No hosted deployment or paid fighter run is needed.

1. Build the repository's hosted-home `Dockerfile` and save a runtime module
   with `node --import tsx scripts/module-build.mjs design-competition --out
   <runtime-directory>`. Record the source commit and image ID.
2. Run that image locally with isolated persistent data and three synthetic
   finished arenas. Capture the snapshot, oplog digest, ballots, entry bytes
   and fighter-card count; confirm the picker and fighter cards in a browser.
3. In the disposable context, remove the module directory, its imports and
   registrations in `packages/cli/src/modules.ts` and
   `packages/web/src/modules.ts`, and its Dockerfile manifest COPY. Build a
   second image from that Dockerfile and run it against the same data.
4. Check that `isocan ls` classifies fighter cards as `other`, `DESIGN.md`
   items and entries remain readable files, and every ballot remains a
   reaction in the log. Check that `--help` has no `competition` and the
   browser's ⌘K palette has no competition picker. Compare the snapshot and
   oplog digest with the baseline.
5. Add the saved runtime build with `isocan module add`, using the runtime
   module flags documented by the installed CLI. Confirm the command,
   picker, fighter cards and assets return in that same container-backed
   home. Compare the snapshot and oplog again.
6. Record actual commands, image IDs, counts, digests and browser observations.
   Only a passing walk closes phase 8 and removes container-image removal
   from the journey's outstanding work.
