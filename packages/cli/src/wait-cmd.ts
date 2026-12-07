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

import path from "node:path";
import type { Command } from "commander";
import {
  ENDED,
  INSTALL_SPEC,
  NOT_ADMITTED,
  PARK_ADOPTED_CODE,
  TAKEN_DOWN,
  WITHDRAWN,
  dispatchReason,
  findArea,
  namesFor,
  threadTargetItem,
  type AgentRules,
  type CanvasSnapshotResponse,
  type Item,
  type LogEntry,
  type UpdateSessionRequest,
  type WatchedLogEntry,
} from "@isocan/core";
import { packageRoot } from "@isocan/core/packageroot";
import { ApiError, resolveCanvas, resolveCanvasGroupRef, shaOfRoot } from "@isocan/api";
import { itemCenter, threadLocus } from "@isocan/rc";
import { makeWaitAgentChecker } from "./agent-semantics.ts";
import type { Ctx } from "./ctx.ts";
import { autoUpgrade } from "./managed.ts";
import { printJson } from "./output.ts";
import { run } from "./run.ts";
import { whichInstall } from "./upgrade.ts";

interface WaitSessionFile {
  canvasId: string;
  sessionId: string;
  label?: string;
  onThread?: string;
  onThreadAt?: string;
  bridge?: { at: number; message: Record<string, unknown> };
}

/** Host helpers handed by `main.ts` so `isocan wait` avoids circular imports. */
export interface WaitDeps {
  ctxOf: (cmd: Command) => Promise<Ctx>;
  readSessionFile: (home: string, actorId: string) => Promise<WaitSessionFile | null>;
  writeSessionFile: (home: string, actorId: string, session: WaitSessionFile | null) => Promise<void>;
  touchSession: (ctx: Ctx, canvasId: string, patch: UpdateSessionRequest) => Promise<void>;
  resolveItem: (snapshot: CanvasSnapshotResponse, ref: string) => Item;
  describeEntry: (entry: LogEntry) => string;
}

const myRoot = () => packageRoot();

/** Register `isocan wait` (extracted from `main.ts` to keep the command registry thin). */
export function registerWait(program: Command, deps: WaitDeps): void {
  const { ctxOf, readSessionFile, writeSessionFile, touchSession, resolveItem, describeEntry } = deps;

  /**
   * The wake IS the status: the moment `wait` returns with a summons, land the
   * agent's presence on the summoning canvas — cursor at the thread, status
   * "reading your comment…" — before it runs a single command. This closes the
   * silent stretch between "summoned" and "first op" without the agent having
   * to remember anything; the daemon retires the status when the reply lands.
   */
  async function landPresence(
    ctx: Ctx,
    entry: WatchedLogEntry,
    snap: () => Promise<CanvasSnapshotResponse>,
  ): Promise<void> {
    const op = entry.envelope.op as { threadId: string; comment?: { items?: string[] } };
    const snapshot = await snap();
    const thread = snapshot.canvas.threads[op.threadId];
    const target = threadTargetItem(snapshot.canvas, thread, op.comment?.items);
    const cursor = target ? itemCenter(target) : thread ? threadLocus(snapshot, thread) : null;
    const patch: import("@isocan/core").UpdateSessionRequest = {
      status: "reading your comment…",
      statusSource: "lifecycle",
      // Claim the thread, not just the spot: the person who asked is looking at
      // the thread, and "somebody's cursor is near that pin" is a guess the
      // renderer should not have to make. This is what puts "reading your
      // comment…" under their message a second after they send it.
      activity: { kind: "working", threadId: op.threadId },
      onThread: op.threadId,
      ...(cursor ? { cursor } : {}),
    };
    const active = await readSessionFile(ctx.home, ctx.actor.id);
    if (active && active.canvasId === entry.canvasId) {
      return touchSession(ctx, entry.canvasId, patch);
    }
    // Summoned to a canvas the session isn't on: move over, keeping the label
    // the human knows this agent by.
    if (active) await ctx.client.endSession(active.canvasId, active.sessionId).catch(() => {});
    const created = await ctx.client.createSession(entry.canvasId, ctx.actor, active?.label, ctx.harness ?? undefined);
    await writeSessionFile(ctx.home, ctx.actor.id, {
      canvasId: entry.canvasId,
      sessionId: created.sessionId,
      ...(active?.label !== undefined ? { label: active.label } : {}),
    });
    await ctx.client.updateSession(entry.canvasId, created.sessionId, patch);
  }

  program
    .command("wait")
    .description(
      "Block until someone comments for you on this canvas — the agent's feedback loop",
    )
    .option("--all-ops", "wake on any operation by another actor, not just comments")
    .option(
      "--item <ref>",
      "only wake on changes touching this item (repeatable) — implies --all-ops",
      (value: string, prev: string[]) => [...prev, value],
      [],
    )
    .option(
      "--op <type>",
      'only wake on these operations, e.g. item.addVersion or "item.*" (repeatable) — implies --all-ops',
      (value: string, prev: string[]) => [...prev, value],
      [],
    )
    .option(
      "--in <area>",
      "only wake on changes inside this area (repeatable) — an item there, or a thread pinned there; implies --all-ops",
      (value: string, prev: string[]) => [...prev, value],
      [],
    )
    .option("--timeout <sec>", "give up after this many seconds (exit code 2)")
    .option(
      "--since <seq>",
      "start from this oplog position instead of your stored cursor (a repair tool — it also resets the stored cursor)",
    )
    .addHelpText(
      "after",
      `
  The wait is on ONE canvas — this directory's (#60), or the one --canvas or
  --since names. An agent belongs to the canvas of the directory it works in,
  and that canvas is where the human reaches it.

  A comment wakes you when it @-mentions you (identity name or session label),
  lands in a MAIN thread (\`comment main\`), or lands in a thread you wrote
  in or were mentioned in. Everything else — including comments that mention
  nobody — is ether: visible in \`tail\`, but not actionable. --all-ops wakes
  on everything.

  --item, --op and --in narrow which CHANGES wake you, so a watcher does not
  spend a turn deciding it does not care:

    isocan wait --item itm_abc --op item.addVersion --json --timeout 900
    isocan wait --in "Sketches" --op "thread.*" --json --timeout 900

  A summons still wakes you through any filter. Being told to stop is not noise,
  and an agent you cannot reach is worse than one that wakes too often — the
  JSON says which it was (\`reason\`: "summons" or "change").

  Run this in the FOREGROUND, as one tool call: the call returning is your
  wake-up. Detached (\`nohup\`, \`&\`, output redirected to a file you poll) it
  still holds your cursor but cannot wake you — a file is not a notification.
  Size --timeout to the longest call your harness allows. Exit 2 is silence,
  not dismissal: park again. A wait that expires never means the collaboration
  is over — only the human saying so does.

  Your place in the log outlives the process: the daemon keeps a cursor per
  actor per canvas, so a park that is killed — mid-gap, mid-turn, however —
  resumes exactly where it left off when you park again. Nothing lands in a
  gap unseen, and --since is a repair tool, not something to remember. An
  entry handed to a turn that died before finishing comes back flagged
  \`redelivered\` — you may already have answered it; check the thread before
  answering twice. One park per actor per canvas: parking again adopts the
  cursor, and the older park exits 3 ("another park adopted this actor's
  cursor") — that exit means stand down, not park again.

  While parked, the cursor you left on the canvas says "waiting for you…";
  waking on a summons then moves your presence for you: your cursor lands on
  the thread that woke you, showing "reading your comment…" until your next
  command or reply. No \`session start\` needed after a wake.`,
    )
    .action(
      run(async (
        opts: { allOps?: boolean; timeout?: string; since?: string; item: string[]; op: string[]; in: string[] },
        cmd: Command,
      ) => {
        const ctx = await ctxOf(cmd);
        // ONE canvas, always (#60): the --canvas/--since one, or whatever
        // this directory resolves to. There is no home-wide mode — an agent
        // belongs to the canvas of the directory it works in, and its canvas
        // is where the human reaches it.
        const p = await resolveCanvas(ctx);
        // Seed from the watch route itself — the very call the loop will live
        // on — even when --since already names the position. Proving it works
        // HERE is what keeps a wait that cannot poll from ever advertising
        // itself as parked: it dies before it touches presence.
        // Item refs are resolved ONCE, here: a filter naming something that does
        // not exist is a typo, and finding out by waiting forever is the worst
        // way to learn it.
        const snapshot = await ctx.client.snapshot(p.id);
        const wantedItems = opts.item.map((ref) => resolveItem(snapshot, ref).id);
        const wantedTypes = opts.op;
        // Areas by name, resolved once like items: a lane that does not exist is a
        // typo, and finding out by waiting forever is the worst way to learn it.
        const wantedAreas = opts.in.map((ref) => {
          const area = snapshot.project.groupMode === "groups" ? resolveCanvasGroupRef(snapshot.canvas, ref, true) : findArea(snapshot.canvas, ref);
          if (!area) throw new Error(`no area called "${ref}" here — \`isocan area ls\` lists them`);
          return area.id;
        });
        const filtered = wantedItems.length > 0 || wantedTypes.length > 0 || wantedAreas.length > 0;
        const seeded = (await ctx.client.watchLog({ only: [p.id] })).cursors;
        /**
         * **The durable cursor** (on-demand phase 1). The daemon keeps one row
         * per actor per canvas, so the park's place in the log is no longer a
         * `let` that dies with the process — a killed park resumes exactly, and
         * `--since` is a repair tool rather than required knowledge. Claiming
         * ADOPTS the row (one reader, newest wins): the lease below is what a
         * delivery or advance must carry, and a refusal means another park has
         * taken over and this one stands down (exit 3).
         *
         * `redeliverUpTo` is the third door's mechanism: entries a previous
         * park handed to a turn that left no trace come back FLAGGED, never as
         * new — the turn may already have answered them.
         */
        let lease: string | null = null;
        let redeliverUpTo: number | null = null;
        let start =
          opts.since !== undefined
            ? Number(opts.since)
            : (seeded[p.id] ?? (await ctx.client.snapshot(p.id)).lastSeq);
        try {
          const claim = await ctx.client.parkClaim({
            canvasId: p.id,
            actorId: ctx.actor.id,
            ...(opts.since !== undefined ? { since: Number(opts.since) } : {}),
          });
          lease = claim.parkId;
          start = claim.cursor;
          redeliverUpTo = claim.redeliverUpTo;
        } catch (err) {
          // A daemon from before the row existed: park the old way — the
          // in-process cursor — rather than refusing to park at all.
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }
        let cursors: Record<string, number> = { [p.id]: start };
        // Called with `return` from inside the loop, so the presence teardown
        // in the `finally` below still runs — a displaced park must not leave
        // a "waiting" cursor behind on its way out.
        const standDown = () => {
          console.error(
            "wait: another park adopted this actor's cursor — it is answering now. " +
              "Standing down; do not park again unless that park is yours to replace.",
          );
          process.exitCode = 3;
        };
        const deadline = opts.timeout ? Date.now() + Number(opts.timeout) * 1000 : null;

        // Waiting is presence: show it, and keep it alive while parked. The
        // canvas session — the cursor the human actually sees — says it is
        // waiting. Torn down on every way out — a canvas must never show an
        // agent listening when no process is.
        const session = await readSessionFile(ctx.home, ctx.actor.id);
        // Retract everything the wait advertised. The canvas status is sticky
        // text on a session that outlives us — nothing clears it but this. A
        // wake that landed a handoff status is the one exception: that claim
        // is now the truth, and the daemon retires it when the reply lands.
        let woken = false;
        const stopPresence = async () => {
          if (session && !woken) {
            // Don't resurrect an expired session just to blank it: if it is
            // gone, nothing is left claiming to wait. (Re-read the file: the
            // heartbeat may have revived the session under a new id.)
            const active = await readSessionFile(ctx.home, ctx.actor.id);
            if (active) {
              await ctx.client
                .updateSession(active.canvasId, active.sessionId, { status: null })
                .catch(() => {});
            }
          }
        };
        for (const signal of ["SIGINT", "SIGTERM"] as const) {
          process.once(signal, () => {
            void stopPresence().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
          });
        }
        const say = async (status: string) => {
          // The visible cursor must say it too: a parked agent whose canvas
          // session read as silent (or worse, "working") is exactly the lie
          // this narration exists to prevent. touchSession also keeps that
          // session alive for the whole park instead of letting it expire.
          if (session) {
            await touchSession(ctx, session.canvasId, { status, statusSource: "lifecycle" }).catch(
              () => {},
            );
          }
        };

        // Names I answer to: identity name, plus my session label if any.
        const selfNames = namesFor(ctx.actor, session?.label ?? null);

        // The flags, restated as the rule grammar core's `dispatchReason`
        // reads — the same `AgentRules` an enrolment stores, so this park and
        // the rc's dispatch apply ONE composition: mentioned / main-thread /
        // in-your-thread pierces any filter, your own ops never wake you, and
        // filters narrow the changes. `--all-ops` is the `["*"]` spelling.
        const waitRules: AgentRules | undefined = filtered
          ? { items: wantedItems, ops: wantedTypes, ...(wantedAreas.length ? { areas: wantedAreas } : {}) }
          : opts.allOps
            ? { ops: ["*"] }
            : undefined;

        // Null while the daemon is answering; the moment it stopped, otherwise.
        let offlineSince: number | null = null;
        let complained = false;

        /**
         * **The first idle point** (auto-upgrade phase 4). An agent waiting for
         * feedback is idle by definition, so this is the one moment in a
         * session when swapping the build under it costs nobody anything.
         *
         * Checked on every lap rather than once at the top, because a park lasts
         * minutes to hours and the home moves during it — a single check when
         * the park opened would miss every build cut while the agent was
         * actually waiting, which is all of them.
         *
         * It runs CONCURRENTLY with the long-poll and never blocks it. That is
         * why `installBuild` spawns instead of `spawnSync`: a synchronous npm
         * install here would stop the poll answering and stop the presence
         * heartbeat beating, and the canvas would show a frozen agent for a
         * minute as a side effect of keeping itself current.
         */
        const install = await whichInstall(path.resolve(myRoot()), ctx.home);
        // The build this park is running out of: cleanup deleting it would not
        // stop this process, it would break it mid-park.
        const parkedOn = shaOfRoot(ctx.home, myRoot());
        let upgraded: string | null = null;
        let upgrading = false;
        const considerUpgrade = () => {
          if (upgrading || upgraded) return;
          upgrading = true;
          void (async () => {
            const health = await ctx.client.healthz().catch(() => null);
            upgraded = await autoUpgrade({
              home: ctx.home,
              install,
              health,
              spec: INSTALL_SPEC,
              ...(parkedOn ? { protect: [parkedOn] } : {}),
            });
          })()
            .catch(() => {})
            .finally(() => {
              upgrading = false;
            });
        };

        try {
          await say("waiting for you…");

          for (;;) {
            considerUpgrade();
            const remaining = deadline === null ? Infinity : deadline - Date.now();
            if (remaining <= 0) {
              // Exit 2 is silence, not dismissal. Say so on the way out: an
              // agent that reads "timed out" as "we're done here" is the most
              // common way a session dies with nobody deciding to end it.
              if (upgraded) console.error(upgraded);
              console.error(
                "wait: timed out with no feedback — nobody came yet. Park again; " +
                  "the session ends when the human says so, not when a wait expires.",
              );
              process.exitCode = 2;
              return;
            }
            const window = Math.max(1, Math.min(30_000, remaining === Infinity ? 30_000 : remaining));
            /**
             * **A daemon that goes away mid-park is not the end of the park.**
             *
             * This is a LONG-POLL against the local daemon — always, even for a
             * canvas whose home is elsewhere, because the CLI's one address is
             * `127.0.0.1`. So anything that restarts that daemon severs the
             * connection under a parked agent: `isocan restart`, an upgrade, a
             * laptop waking up. Before this, the fetch rejected and the whole
             * command exited 1 with `error: fetch failed` — an agent that had
             * done nothing wrong, told nothing useful, and dropped out of a
             * session it was supposed to be holding. Found the hard way: a
             * developer restarting a daemon all afternoon knocked every parked
             * agent off, and one of them wrote its own retry loop to survive.
             *
             * A connection-level failure is therefore a PAUSE, not an end. The
             * cursors are unchanged, so nothing is missed on the way back —
             * `watchLog` resumes exactly where it was, and the ops written while
             * the daemon was down are still in the log to be read.
             *
             * The deadline is still the deadline: retrying cannot outlive the
             * `--timeout` the caller asked for, so a daemon that never comes
             * back still ends the park on time rather than hanging forever.
             */
            let batch;
            try {
              batch = await ctx.client.watchLog({ cursors, waitMs: window, only: [p.id] });
              // Back after a gap: say so, and put presence back. The daemon that
              // went away took the session with it, so the canvas has been
              // showing nothing where this agent should be.
              if (offlineSince !== null) {
                const gap = Math.round((Date.now() - offlineSince) / 1000);
                console.error(`wait: daemon back after ${gap}s — still parked, nothing missed`);
                offlineSince = null;
                await say("waiting for you…");
              }
            } catch (err) {
              // The daemon ANSWERING with a refusal is a different thing
              // entirely and must not be retried into a loop — an `ApiError`
              // means somebody was there to say no. Only a connection that
              // never got an answer is a blip.
              if (err instanceof ApiError) {
                /**
                 * **Withdrawn** (roles journey 3 step 2): an owner removed this
                 * badge from the canvas while it was parked, and the watch
                 * said so rather than falling silent. Exit 4, its own code
                 * beside 2 (silence) and 3 (displaced), because the answer to
                 * "what now?" is different again: do not park here again
                 * unless an owner lets you back in. Presence is retracted in
                 * the `finally` below, as on every other way out.
                 */
                if (err.code === NOT_ADMITTED && err.reason === WITHDRAWN) {
                  if (upgraded) console.error(upgraded);
                  console.error(
                    `wait: ${WITHDRAWN} — ${err.message}. This park is over; do not park on ` +
                      "this canvas again unless an owner lets you back in.",
                  );
                  if (ctx.json) printJson({ reason: WITHDRAWN, canvasId: p.id });
                  process.exitCode = 4;
                  return;
                }
                /**
                 * **The home took this canvas down** (operator phase 2; journey
                 * 4 step 2: *Sonia's `isocan wait` exits at once with the same
                 * sentence and a non-zero status, and she does not re-park*).
                 *
                 * The same shape as `withdrawn` above and the same exit code,
                 * and both of those are deliberate: the answer to "what now?" is
                 * the same one — this park is over, do not come back on your own
                 * — and an agent that branched on a new number would be an agent
                 * that had to be taught something to behave correctly.
                 *
                 * What is NOT the same is the message, and it is the home's
                 * rather than this file's: `err.message` is the sentence, with
                 * the date, the reason and the address to write to. Printing a
                 * sentence of our own here would be the CLI explaining, to a
                 * person it cannot see, an act it did not witness.
                 */
                if (err.code === NOT_ADMITTED && err.reason === TAKEN_DOWN) {
                  if (upgraded) console.error(upgraded);
                  console.error(
                    `wait: ${TAKEN_DOWN} — ${err.message} This park is over; nothing you wrote ` +
                      "is lost, and do not park on this canvas again.",
                  );
                  if (ctx.json) printJson({ reason: TAKEN_DOWN, canvasId: p.id, error: err.message });
                  process.exitCode = 4;
                  return;
                }
                /**
                 * **This badge was ended while it was parked** (operator phase
                 * 4; journey 7 step 3: *his parked wait exits*). The same shape
                 * and the same exit code as the two above, for the same reason:
                 * this park is over and the agent must not come back on its
                 * own. The message is the home's — the tombstone's sentence,
                 * with the date and, when the operator ended it, the reason and
                 * the address to write to. Not `withdrawn`: nobody removed this
                 * badge from a canvas, it was ended everywhere at once, and the
                 * next command this machine runs meets the 401 that says so.
                 */
                if (err.code === NOT_ADMITTED && err.reason === ENDED) {
                  if (upgraded) console.error(upgraded);
                  console.error(
                    `wait: ${ENDED} — ${err.message} This park is over; this badge is not ` +
                      "recognised here any more.",
                  );
                  if (ctx.json) printJson({ reason: ENDED, canvasId: p.id, error: err.message });
                  process.exitCode = 4;
                  return;
                }
                throw err;
              }
              /**
               * **A park that outlives its daemon brings it back.**
               *
               * Retrying a dead socket forever was half a fix. It stopped the
               * park exiting on a restart, which was the reported bug — but if
               * nothing else happened to run a command, nothing ever started
               * the daemon again, and the agent sat in a silent loop looking
               * parked while hearing nothing. Which is the same failure as
               * before wearing a calmer face, and harder to notice: the first
               * version at least said `error: fetch failed`.
               *
               * Every other verb in this CLI auto-starts the daemon it needs.
               * A park is the one command that runs for minutes with no daemon
               * of its own to lean on, so it is the one that most needs to.
               * `ensureDaemon` no-ops when something is already answering, so
               * this costs a health check per retry and nothing else.
               */
              if (offlineSince === null) offlineSince = Date.now();
              await ctx.client.ensureDaemon().catch(() => {});
              // …and say it out loud, once, after long enough that a restart
              // is not worth mentioning. Silence is what made this look like a
              // healthy park; three seconds of it is a fact worth one line.
              if (!complained && Date.now() - offlineSince > 3000) {
                complained = true;
                console.error(
                  "wait: the daemon stopped answering — retrying, and starting it if it is gone. " +
                    "Still parked; nothing that lands meanwhile is missed.",
                );
              }
              await new Promise((r) => setTimeout(r, 400));
              continue;
            }
            cursors = batch.cursors;
            const snaps = new Map<string, Promise<CanvasSnapshotResponse>>();
            const snapOf = (canvasId: string) => () => {
              let pending = snaps.get(canvasId);
              if (!pending) snaps.set(canvasId, (pending = ctx.client.snapshot(canvasId)));
              return pending;
            };
            const matches: WatchedLogEntry[] = [];
            let summoned = false;
            for (const entry of batch.entries) {
              const op = entry.envelope.op;
              // THE routing composition, imported (core's `dispatchReason`,
              // phase 4): self never wakes, a summons pierces any filter, a
              // change is taken when the rules ask. The snapshot is fetched
              // only when the decision needs canvas state — a comment's
              // thread, or an item filter.
              const needCanvas =
                op.type === "thread.create" ||
                op.type === "thread.reply" ||
                (waitRules?.items?.length ?? 0) > 0 ||
                (waitRules?.areas?.length ?? 0) > 0;
              const snapshot = needCanvas ? await snapOf(entry.canvasId)() : null;
              const isAgent = op.type === "thread.create" || op.type === "thread.reply"
                ? await makeWaitAgentChecker(ctx.client, snapshot)
                : undefined;
              const reason = dispatchReason(
                op,
                entry.envelope.actor.id,
                {
                  actorId: ctx.actor.id,
                  names: selfNames,
                  rules: waitRules,
                  ...(isAgent ? { isAgent } : {}),
                  ...(snapshot?.joined !== undefined ? { joined: snapshot.joined } : {}),
                },
                snapshot?.canvas ?? null,
              );
              if (!reason) continue;
              if (reason !== "change") summoned = true;
              matches.push(entry);
            }
            if (matches.length > 0) {
              // Record the delivery BEFORE anything is shown or advertised: a
              // lease refusal here means another park owns this actor's cursor
              // now, and this one must vanish without emitting a single entry —
              // two parks both presenting the same comment as new is the exact
              // failure the row exists to prevent. Any other failure is fatal
              // for the same reason in mirror: a wake the row never heard about
              // would come back unmarked next time.
              if (lease) {
                try {
                  await ctx.client.parkDelivered({
                    canvasId: p.id,
                    actorId: ctx.actor.id,
                    parkId: lease,
                    tip: cursors[p.id] ?? 0,
                  });
                } catch (err) {
                  if (err instanceof ApiError && err.code === PARK_ADOPTED_CODE) {
                    return standDown();
                  }
                  throw err;
                }
              }
              // Entries a previous park handed to a turn that died carry the
              // flag: the turn may already have answered them.
              const flagged =
                redeliverUpTo === null
                  ? matches
                  : matches.map((m) =>
                      m.seq <= redeliverUpTo ? { ...m, redelivered: true } : m,
                    );
              // A summons (a comment for me) lands presence on its canvas
              // automatically — cursor on the thread, "reading your comment…"
              // — so the canvas never goes silent between wake and first op.
              const summons = matches.find(
                (m) =>
                  m.envelope.op.type === "thread.create" ||
                  m.envelope.op.type === "thread.reply",
              );
              if (summons) {
                woken = await landPresence(ctx, summons, snapOf(summons.canvasId)).then(
                  () => true,
                  () => false,
                );
              }
              // The documented loop parks with --json, so the nudge the
              // human-readable branch prints below has to live here too —
              // otherwise the agents who follow the skill are the only ones
              // who never get told what comes next.
              if (ctx.json) {
                return printJson({
                  cursors,
                  entries: flagged,
                  reason: summoned ? "summons" : "change",
                  /**
                   * **The wake carries the upgrade** (auto-upgrade phase 4), in
                   * the same message as the feedback it woke for, because an
                   * agent reads one payload and then acts. A separate channel
                   * would be a notice nobody read. `agent-guide.md` ships inside
                   * the build, so the line tells the agent to re-read it.
                   */
                  ...(upgraded ? { upgraded } : {}),
                  next: summoned
                    ? "reply on the thread, then `isocan wait` again — a lap ends parked"
                    : "do the work the change asks for, then `isocan wait` again — a lap ends parked",
                });
              }
              if (upgraded) console.error(upgraded);
              for (const entry of flagged) {
                const again = entry.redelivered
                  ? " (delivered before — you may already have answered; check the thread)"
                  : "";
                console.log(`${describeEntry(entry)}${again}`);
                const op = entry.envelope.op;
                if (op.type === "thread.create" || op.type === "thread.reply") {
                  console.log(`  → isocan comment reply ${op.threadId} "…"`);
                }
              }
              if (woken && summons) {
                console.log(
                  `(your cursor already sits on that thread — it shows ` +
                    `"reading your comment…" until your next command or reply)`,
                );
              }
              return;
            }
            // Nothing matched: settle the noise so no future park re-reads it.
            // A lease refusal is the displaced park finding out; any other
            // failure is survivable — the next claim merely re-scans noise.
            if (lease) {
              try {
                await ctx.client.parkAdvance({
                  canvasId: p.id,
                  actorId: ctx.actor.id,
                  parkId: lease,
                  to: cursors[p.id] ?? 0,
                });
              } catch (err) {
                if (err instanceof ApiError && err.code === PARK_ADOPTED_CODE) {
                  return standDown();
                }
              }
            }
            await say("waiting for you…"); // heartbeat between polls
          }
        } finally {
          // Woken, timed out, or thrown out by a daemon that cannot watch —
          // every way out of the loop retracts the presence it advertised.
          await stopPresence();
        }
      }),
    );
}
