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
  INSTALL_SPEC,
  answerPolicy,
  listenGrants,
  listenUntil,
  policyWords,
  rulesOf,
  untilWords,
  type Actor,
  type Canvas,
  type CanvasSnapshotResponse,
  type EnrolledAgent,
  type ListenEntry,
  type RcPolicy,
} from "@isocan/core";
import { packageRoot } from "@isocan/core/packageroot";
import { ApiError, harnessSessions, readIdentity, resolveCanvas, shaOfRoot } from "@isocan/api";
import { mapState, nameResolver, runRoom, type RoomAdapter, type RoomState, type RoomTurn } from "@isocan/rc";
import { readConfigFile } from "@isocan/server";
import { AcpAgentProcess, adapterEnv } from "./acp.ts";
import { agentSessionOf, keysMovedLines, machineAgentKey, moveToMachineKeys } from "./agent-key.ts";
import { codexSandboxAsked, codexSandboxSpec } from "./codex-sandbox.ts";
import { canvasRefOf, type Ctx } from "./ctx.ts";
import {
  adapterFor,
  defaultLine,
  noDefaultLine,
  noNeedLine,
  passedEnv,
  scanHarnesses,
  setDefaultHarness,
  storedAgentKeys,
  type AdapterSpec,
} from "./harnesses.ts";
import { autoUpgrade } from "./managed.ts";
import { printJson, printTable } from "./output.ts";
import { decide, discoverEvery, heldAgents, survey } from "./rc-discover.ts";
import {
  announceRule,
  fileRcRows,
  readRcAgents,
  rollMemory,
  setRcSessionId,
  upsertRcAgent,
  type RcAgentRow,
} from "./rc.ts";
import { run } from "./run.ts";
import {
  noSandboxLine,
  policyFor,
  sandboxAsked,
  sandboxLine,
  scanSandbox,
  wrapSpec,
  writeSandboxSettings,
} from "./sandbox.ts";
import { whichInstall } from "./upgrade.ts";

interface RcSessionFile {
  canvasId: string;
  sessionId: string;
  label?: string;
  onThread?: string;
  onThreadAt?: string;
  bridge?: { at: number; message: Record<string, unknown> };
}

/** Host helpers handed by `main.ts` so `isocan rc` avoids circular imports. */
export interface RcDeps {
  ctxOf: (cmd: Command) => Promise<Ctx>;
  readSessionFile: (home: string, actorId: string) => Promise<RcSessionFile | null>;
  writeSessionFile: (home: string, actorId: string, session: RcSessionFile | null) => Promise<void>;
  prepareFromTemplate: (
    home: string,
    canvasId: string,
    name: string,
    id: string,
    args: Readonly<Record<string, string>>,
  ) => Promise<{
    dir: string;
    harness?: string;
    budget?: { turnsPerRun?: number; usdPerRun?: number };
    color?: string;
  }>;
  viewerIdOf: (ctx: Ctx) => string | undefined;
  gateOf: (
    record: EnrolledAgent,
    snapshot: CanvasSnapshotResponse,
    policies: Readonly<Record<string, RcPolicy>> | undefined,
    here: { person: Actor | null; rows: readonly RcAgentRow[]; canvasId: string },
    viewerId: string | undefined,
    sayDefault: boolean,
  ) => { policy: RcPolicy | null; words: string | null };
  resolveListen: (
    ctx: Ctx,
    canvasIds: readonly string[],
    spec: string,
    until?: string | null,
  ) => Promise<ListenEntry[]>;
  mintAndEnrol: (
    ctx: Ctx,
    canvasId: string,
    name: string,
    opts: {
      cwd: string;
      harness: string | null;
      model?: string | null | undefined;
      rules?: unknown;
      say?: (line: string) => void;
      budget?: RcAgentRow["budget"];
    },
  ) => Promise<Actor>;
  enrolAgent: (
    cmd: Command,
    name: string,
    opts: { dir?: string; harness?: string; model?: string; rules?: string; listen?: string },
    contained: boolean,
  ) => Promise<void>;
  withdrawAgent: (cmd: Command, name: string, contained: boolean) => Promise<void>;
}

const myRoot = () => packageRoot();

/** Register `isocan rc` and its room loop (extracted from `main.ts` to keep the registry thin). */
export function registerRc(program: Command, deps: RcDeps): void {
  const {
    ctxOf,
    readSessionFile,
    writeSessionFile,
    prepareFromTemplate,
    viewerIdOf,
    gateOf,
    resolveListen,
    mintAndEnrol,
    enrolAgent,
    withdrawAgent,
  } = deps;

  const rcCommand = program
    .command("rc")
    .description("Answer for this canvas's enrolled agents — a person's long-running command")
    .addHelpText(
      "after",
      `
  Bare \`isocan rc\` takes no arguments: the directory's binding supplies the
  canvas, the enrolment records supply the roster. Starting it spawns nothing
  — it enables. It narrates events as they happen (an enrolment, a
  withdrawal, a summons); the roster is read where rosters are read,
  \`isocan who\`. Ctrl-C stops answering for everyone; the enrolments survive
  to its next start.

  An agent enrolled without a harness named runs on this machine's default:
  the only harness installed here, or the one \`--default-harness <name>\` picked
  (kept in ~/.isocan/config.json as defaultHarness). With two installed and
  none picked, a terminal start asks; a start with no terminal refuses and
  names the flag. \`isocan harness\` prints what is installed and runnable.

  A summoned agent's environment is a list, not your shell: what a process
  needs (PATH, HOME, locale, proxies), isocan's own variables, and each
  vendor's namespace (ANTHROPIC_*, CLAUDE_*, OPENAI_*, CODEX_*, GEMINI_*, PI_*).
  Anything else you export stays behind. A harness that needs more is named
  once in ~/.isocan/config.json: {"adapterEnv": ["MY_VAR", "MY_PREFIX_*"]}.
  Permission prompts are answered for the one call only; an option that
  would outlast the turn (a standing rule, a mode switch) is refused and said.

  Whose word starts a turn is yours to say, because the turn spends your
  tokens here: an agent answers only you (and anything this machine speaks
  as) until you widen it — \`isocan rc listen <name> --to <names|everyone>\`.
  Somebody else's mention is answered in its thread by isocan, naming you and
  that command; nothing starts and nothing counts against the ceiling. The rc
  tells the canvas whose word each agent takes, so the tray and \`isocan who\`
  can say it before anybody asks.

  --sandbox goes further and fences the adapter from outside the harness, so
  the limit holds whatever the harness does: it writes only its own directory,
  ~/.isocan and /tmp, reads nothing else of your home, and reaches only this
  daemon and its harness's API. It needs srt on the PATH (npm i -g
  @anthropic-ai/sandbox-runtime) and, on Linux, bubblewrap and socat; asking
  for a fence this machine cannot build is refused rather than run open.
  {"sandbox": true} in ~/.isocan/config.json is the standing answer, and
  --unsandboxed overrides it. sandboxDomains, sandboxRead and sandboxWrite
  there add what the derived policy cannot know. \`isocan harness\` says
  whether this machine could fence at all.

  An agent never starts an rc — inside a harness session this refuses, and
  the agent's spelling of the verbs is \`isocan agent\`.`,
    );

  rcCommand
    .command("add <name>")
    .description("Enrol an agent — the person's point-anywhere form")
    .option("--dir <path>", "the agent's working directory (default: here)")
    .option("--harness <name>", "how its sessions start: claude-code, pi, codex, antigravity (default: yours, else unsaid)")
    .option("--model <id>", "pin this agent's model, spelled as its harness spells it (e.g. claude-opus-5-5) — see `isocan --agent-help agents`")
    .option("--rules <json>", "routing rules, stored as handed over (interpreted from phase 4)")
    .option("--listen <who>", "whose word wakes it besides its owner: names/ids comma-separated, or everyone (default: its owner alone — the person whose rc answers)")
    .action(
      run(async (name: string, opts: { dir?: string; harness?: string; model?: string; rules?: string; listen?: string }, cmd: Command) =>
        enrolAgent(cmd, name, opts, false),
      ),
    );

  /**
   * **`isocan rc listen <name> --to <who>` — the gate, changed everywhere at
   * once** (the sheepdog design's *"whom it listens to"*, on the machine's
   * own agents).
   *
   * The gate lives in canvas state, on the enrolment, because a person who
   * mentions an agent that will not answer them must be able to SEE why —
   * the design's first failure mode is a silent gate, and a machine-local
   * setting is silent by construction. But a gate is a fact about the AGENT,
   * not about a room, so a person must never have to type it twenty times:
   * this verb writes the same gate to every canvas the agent stands on, and
   * `--canvas` narrows it to one when that is really what was meant.
   *
   * What it is NOT: the sheepdog's on/off switch. That one is flipped from a
   * phone, in a hurry, and N ops with a failure in the middle would leave a
   * pet half asleep — which is exactly why the design puts it in a kennel
   * record at the home rather than on the enrolments. `listen` changes
   * rarely and reads on every surface, so the enrolment is the right home
   * for it and the wrong home for the switch.
   *
   * **Since owner-only summons (11 Sep 2026) this is how an agent is WIDENED.**
   * With nothing written, an agent answers only the person whose rc runs it;
   * `--to` adds people, `--to everyone` makes it a team's agent, `--to me`
   * puts it back. The rc honours the gate only when its owner wrote it, so
   * this verb is the person's and refuses inside a harness session, like bare
   * `isocan rc`: consent to spend somebody's tokens is not an agent's to give.
   */
  rcCommand
    .command("listen <name>")
    .description("Whose word wakes an agent — read it, or widen or narrow it everywhere they stand")
    .option("--to <who>", "names/ids comma-separated, everyone, or me (only you — the default); omit to read what stands")
    .option(
      "--until <when>",
      "how long the grant lasts: tonight, 7d, 24h, a date, or never (the default — it stands until you change it)",
    )
    .addHelpText(
      "after",
      `
  An agent answers only its owner — the person whose \`isocan rc\` runs it,
  since a summoned turn spends that person's tokens on that person's machine —
  and the agents that person's machine speaks as. Nobody else's word wakes it
  until the owner says so here. A mention from outside the gate is answered in
  its thread by isocan, saying whose word the agent takes and this command.

  Without --to this reads: one line per canvas this machine's records say the
  agent stands on, and what its gate says there. With --to it writes the same
  gate to all of them, so a gate cannot mean two things in two rooms.

  Outside the gate nothing happens at all: an op from somebody it does not
  admit is not a summons, is not a change, and is never counted against the
  agent's hourly ceiling. A mention pierces every other filter; it does not
  pierce this one.

  A grant may run out. \`--until\` writes how long beside the name it grants
  to; when it lapses the agent refuses in the same words as a gate that never
  had it, plus one saying it lapsed, and the gate is back where it was with
  nobody having to remember. Without --until a grant stands until you change
  it.

    isocan rc listen Scout --to Usama         you and Usama
    isocan rc listen Scout --to everyone      anyone admitted here — a team's agent
    isocan rc listen Scout --to me            only you again (the default)
    isocan rc listen Scout --to Usama --until 7d       a week, then it lapses
    isocan --canvas <ref> rc listen Scout --to Usama    one canvas only`,
    )
    .action(
      run(async (name: string, opts: { to?: string; until?: string }, cmd: Command) => {
        const ctx = await ctxOf(cmd);
        if (opts.until !== undefined && opts.to === undefined) {
          throw new Error("`--until` says how long a grant lasts — it wants a `--to` to grant");
        }
        if (opts.to !== undefined && (await harnessSessions(ctx.home)).length > 0) {
          throw new Error(
            "`isocan rc listen --to` is the owner's gesture — it decides whose word may spend their tokens — and " +
              "this is a harness session. Tell the person the command; reading (no --to) is fine from here.",
          );
        }
        const person = (await readIdentity(ctx.home).catch(() => null)) ?? ctx.actor;
        const pointed = canvasRefOf(cmd.optsWithGlobals() as { canvas?: string; project?: string }, null) !== undefined;
        // Where this agent stands, from the machine's own records — the same
        // set `rc --all` answers on. Pointing at one canvas narrows it, for
        // the person who really does want one room to differ.
        const rows = (await readRcAgents(ctx.home)).filter(
          (r) => r.name.toLowerCase() === name.toLowerCase(),
        );
        const canvasIds = pointed ? [(await resolveCanvas(ctx)).id] : [...new Set(rows.map((r) => r.canvasId))];
        if (canvasIds.length === 0) {
          throw new Error(
            `this machine has no enrolment for "${name}" — \`isocan rc add ${name}\` stands one up, ` +
              "and only the machine that answers for an agent can speak for its gate",
          );
        }
        const canvases = await ctx.client.listCanvases();
        const titleOf = (id: string) => canvases.find((c) => c.id === id)?.title ?? id;

        if (opts.to === undefined) {
          const read: {
            canvas: string;
            canvasId: string;
            listens: string;
            until?: string;
            policy?: RcPolicy;
          }[] = [];
          const allRows = await readRcAgents(ctx.home);
          for (const canvasId of canvasIds) {
            const snapshot = await ctx.client.snapshot(canvasId);
            const record = Object.values(snapshot.canvas.agents ?? {}).find(
              (a) => a.actor.name.toLowerCase() === name.toLowerCase(),
            );
            // Read as this machine's rc reads it — the owner is this machine's
            // person — so what is printed here is what a summons will meet.
            const gate = record
              ? gateOf(record, snapshot, undefined, { person, rows: allRows, canvasId }, viewerIdOf(ctx), true)
              : null;
            // How long each named grant has left, beside the gate rather than
            // inside its words: `policyWords` is the one wording every surface
            // shares, and a timed grant nobody can SEE is the silent gate in a
            // slower form — it lapses and the person is left guessing.
            const timed = listenGrants(gate?.policy?.listen)
              .filter((g) => g.until !== undefined)
              .map((g) => `${nameResolver(snapshot)(g.id) ?? g.id} ${untilWords(g.until!)}`)
              .join(", ");
            read.push({
              canvas: titleOf(canvasId),
              canvasId,
              listens: record ? (gate?.words ?? "everyone") : "— not enrolled here",
              ...(timed ? { until: timed } : {}),
              ...(gate?.policy ? { policy: gate.policy } : {}),
            });
          }
          if (ctx.json) return printJson(read);
          return printTable(
            read.map((r) => ({ canvas: r.canvas, listens: r.listens, ...(r.until ? { until: r.until } : {}) })),
          );
        }

        const until = opts.until === undefined ? null : listenUntil(opts.until);
        const listen = await resolveListen(ctx, canvasIds, opts.to, until);
        const written: string[] = [];
        for (const canvasId of canvasIds) {
          const snapshot = await ctx.client.snapshot(canvasId);
          const record = Object.values(snapshot.canvas.agents ?? {}).find(
            (a) => a.actor.name.toLowerCase() === name.toLowerCase(),
          );
          if (!record) continue;
          // Re-enrolment updates the record in place (`agent.enroll`), so the
          // gate rides the op everybody already reads. The other rule keys are
          // carried through untouched: this verb owns one key.
          await ctx.client.sendOp(canvasId, ctx.actor, {
            type: "agent.enroll",
            agent: record.actor,
            rules: { ...rulesOf(record.rules), listen },
          });
          written.push(titleOf(canvasId));
        }
        const policy = answerPolicy({ listen }, { owner: person }, undefined);
        const firstNames = nameResolver(await ctx.client.snapshot(canvasIds[0]!));
        const gate =
          policyWords(policy, (id) => (id === person.id ? person.name : firstNames(id)), viewerIdOf(ctx)) ??
          "listens to everyone";
        if (ctx.json) return printJson({ agent: name, listen, canvases: written, policy });
        if (written.length === 0) {
          throw new Error(
            `"${name}" has rc records here but no standing on ${canvasIds.length === 1 ? "that canvas" : "any of those canvases"} — ` +
              "the home half is the authority, and `isocan rc` reaps records it no longer backs",
          );
        }
        console.log(
          `${name} ${gate}${until ? ` ${untilWords(until)}` : ""} — on ${written.length} canvas${written.length === 1 ? "" : "es"} (${written.join(", ")}). ` +
            "A running `isocan rc` reads this on its next lap; nothing needs restarting.",
        );
      }),
    );

  rcCommand
    .command("remove <name>")
    .description("Withdraw an agent's standing on this canvas")
    .action(run(async (name: string, _opts: unknown, cmd: Command) => withdrawAgent(cmd, name, false)));

  rcCommand
    .command("turn <name> <prompt...>")
    .description("Start one turn in an enrolled agent and read its stopReason (phase 3 plumbing)")
    .addHelpText(
      "after",
      `
  The machinery dispatch (phase 4) will drive on a summons, driven by hand:
  spawn the agent's ACP adapter, resume its session (or start one), send the
  prompt, narrate the turn, print the stopReason. The session survives this
  process — the resume handle is stored in the enrolment's rc half, and a
  handle that fails to load twice is replaced by a fresh session rather than
  an error. Adapters: claude-code, pi, codex and antigravity ship known — each
  the ACP registry's current bridge, fetched on first use (Antigravity's is a
  300 MB binary and wants GEMINI_API_KEY); others are declared in
  ~/.isocan/config.json as {"acpAdapters": {"<harness>": ["cmd", "arg"]}}.

  --sandbox fences the adapter the way a fenced rc does, which is the way to
  try a policy against one agent before starting an rc with it.`,
    )
    .option("--sandbox", "fence the adapter: its own directory, ~/.isocan, /tmp, this daemon and its harness's API")
    .option("--codex-sandbox", "opt in to Codex tool sandboxing; exact daemon host and configured domains, no escalation")
    .option("--unsandboxed", "run the adapter with your own reach, overriding config.json's sandbox")
    .action(
      run(async (name: string, promptWords: string[], _opts: unknown, cmd: Command) => {
        const ctx = await ctxOf(cmd);
        // A person's verb, like bare rc: an agent puppeting another agent's
        // turns is not a gesture this phase grants.
        if ((await harnessSessions(ctx.home)).length > 0) {
          throw new Error(
            "`isocan rc turn` is a person's verb, and this is a harness session — an agent reaches " +
              "another agent by commenting, not by driving its turns.",
          );
        }
        const p = await resolveCanvas(ctx);
        const snapshot = await ctx.client.snapshot(p.id);
        const record = Object.values(snapshot.canvas.agents ?? {}).find(
          (a) => a.actor.name.toLowerCase() === name.toLowerCase() || a.actor.id === name,
        );
        if (!record) throw new Error(`no standing agent "${name}" on "${p.title}"`);
        // The rc half: where and how. Missing (a web add, no rc ever parked
        // here) means this process supplies them, the same adoption the
        // parked rc makes.
        let row = (await readRcAgents(ctx.home)).find(
          (r) => r.canvasId === p.id && r.actorId === record.actor.id,
        );
        if (!row) {
          row = {
            canvasId: p.id,
            actorId: record.actor.id,
            name: record.actor.name,
            harness: null,
            cwd: process.cwd(),
            sessionId: null,
          };
          await upsertRcAgent(ctx.home, row);
        }
        const spec = await adapterFor(ctx.home, row.harness, process.env, row.model);
        if (!spec) {
          throw new Error(
            row.harness === null
              ? `${record.actor.name} named no harness, and ${noDefaultLine(await scanHarnesses(ctx.home))}`
              : `no ACP adapter is known for harness "${row.harness}" — declare one in ~/.isocan/config.json: ` +
                  `{"acpAdapters": {"${row.harness}": ["command", "arg"]}}`,
          );
        }
        // The binding: make the machine badge answer for the enrolled actor
        // under the key the injected environment presents. For a CLI-added
        // agent this is the mint claim resuming (a no-op); for a web-added
        // one it is the one rebinding the spike showed is needed.
        const agentKey = await machineAgentKey(ctx.home, record.actor.name);
        await ctx.client.claimActor({
          type: "actor.claim",
          sessionKey: agentKey,
          as: record.actor.id,
        });

        // The fence, if this machine was asked for one (`sandbox.ts`). The
        // line still names the harness's own command: what the person wants to
        // read is which bridge started, with what is holding it beside it.
        // `optsWithGlobals`, not this command's own options: `rc` declares
        // --sandbox too, and commander gives a flag to the ancestor that
        // declares it — so `rc turn --sandbox` lands on the parent and this
        // command's own opts come through empty.
        const fence = await fenceSpec(
          ctx,
          spec,
          row,
          await sandboxAsked(ctx.home, cmd.optsWithGlobals() as { sandbox?: boolean; unsandboxed?: boolean }),
          await codexSandboxAsked(ctx.home, cmd.optsWithGlobals() as { codexSandbox?: boolean; unsandboxed?: boolean }),
        );
        console.error(
          rcLine(
            "",
            `${record.actor.name} · starting ${spec.harness} (${spec.command})${fenceNote(fence)} in ${row.cwd}`,
          ),
        );
        const agent = await AcpAgentProcess.spawn(fence.spec, {
          cwd: row.cwd,
          env: adapterEnv(p.id, agentSessionOf(agentKey), { pass: await passedEnv(ctx.home), keys: await storedAgentKeys(ctx.home) }),
        });
        try {
          const session = await agent.ensureSession(row.cwd, row.sessionId);
          console.error(
            rcLine(
              "",
              session.resumed
                ? `${record.actor.name} · session ${session.sessionId} resumed`
                : `${record.actor.name} · session ${session.sessionId} started${row.sessionId ? " (the stored one would not load — rebuilt)" : ""}`,
            ),
          );
          await setRcSessionId(ctx.home, p.id, record.actor.id, session.sessionId);
          const turn = await agent.prompt(session.sessionId, promptWords.join(" "), (event) => {
            if (event.kind === "chunk" && event.text) process.stdout.write(event.text);
            else if (event.kind === "tool") console.error(rcLine("", `${record.actor.name} · tool ${event.detail}`));
            else if (event.kind === "permission") console.error(rcLine("", `${record.actor.name} · permission ${event.detail}`));
          });
          process.stdout.write("\n");
          console.error(rcLine("", `${record.actor.name} · turn ended — ${turn.stopReason}`));
          if (turn.stopReason !== "end_turn") process.exitCode = 1;
        } finally {
          agent.close();
        }
      }),
    );

  /**
   * **What every room of one rc shares** (standing agents, phase 2). One
   * process holds and cursors on every canvas its rows name; what must NOT
   * be per canvas lives here. The ceiling and the cycle guard are per AGENT —
   * one Percy on six canvases is one Percy's twelve turns an hour, not six
   * times a budget nobody approved — so the guard state is keyed by actor and
   * handed to every room. The ACP session is per agent too: a summons on any
   * canvas resumes the same conversation, with `ISOCAN_CANVAS` saying which
   * canvas asked. Auto-upgrade runs once for the process, and Ctrl-C stands
   * every announcement down.
   */
  interface Fence {
    spec: AdapterSpec;
    /** What holds this agent in: srt around a local adapter, Codex's own
     * sandbox, or nothing. */
    holding: "srt" | "codex" | null;
  }

  /**
   * **The fence, applied to one spawn** (`sandbox.ts`). Both dispatch paths —
   * a person's `rc turn` and a summons — come through here, so there is no
   * door that fences and no door that forgets. Asked for and not buildable is
   * a refusal, said in the words of what is missing.
   */
  async function fenceSpec(
    ctx: Ctx,
    spec: AdapterSpec,
    row: RcAgentRow,
    asked: boolean,
    nativeCodex = false,
  ): Promise<Fence> {
    if (asked && nativeCodex) throw new Error("Choose --sandbox or --codex-sandbox; nested fences are not supported");
    if (nativeCodex && spec.harness === "codex") return { spec: await codexSandboxSpec(spec, ctx.home, ctx.client.base), holding: "codex" };
    if (!asked) return { spec, holding: null };
    const scan = await scanSandbox(ctx.home);
    if (!scan.can) throw new Error(noSandboxLine(scan));
    const policy = await policyFor({
      cwd: row.cwd,
      home: ctx.home,
      daemon: ctx.client.base,
      harness: spec.harness,
      sandboxRoot: scan.root,
      npx: spec.command === "npx" || spec.command.endsWith("/npx"),
    });
    const file = await writeSandboxSettings(ctx.home, `${row.canvasId}-${row.actorId}`, policy);
    return { spec: wrapSpec(spec, scan, file), holding: "srt" };
  }

  /** The spawn line's fence marker, so a person never has to infer which
   * boundary a turn is running behind. */
  function fenceNote(fence: Fence): string {
    return fence.holding === "codex" ? ", Codex workspace sandbox (escalation refused)" : fence.holding === "srt" ? ", fenced" : "";
  }

  interface RcShared {
    rooms: number;
    /** Whether adapters are fenced — resolved once at start, so a refusal
     * lands before anything parks rather than at the first summons. */
    sandbox: boolean;
    codexSandbox: boolean;
    /**
     * What the rooms keep across one another (`RoomState`): the guards per
     * agent, the session handle per agent, and whose word each agent's latest
     * turn carries (owner-only summons) — per agent across rooms, so one Percy
     * on six canvases is one budget and one conversation — and what each room
     * has said. A `Map`, so nothing survives a restart, as before the room was
     * a module.
     */
    state: RoomState;
    /** Whether `--announce` asked for arrivals in the Chat for every agent this
     * run; otherwise `config.json`'s `rcAnnounce` decides per room (off when
     * absent). */
    announce: boolean;
    upgrade: { upgrading: boolean; upgraded: string | null };
    standDowns: (() => Promise<void>)[];
  }

  /**
   * The door (phase 2, decided at the door): `isocan rc --all` — an explicit
   * word, because a bare `rc` in an unbound directory doing something large by
   * default is what the on-demand rule frowns on. Every canvas this machine's
   * enrolment records name, plus the bound one if there is one; a canvas the
   * records name that the home no longer has is said and skipped.
   *
   * **And every canvas an agent this machine holds was brought to** (pets
   * phase 1): the same look the running rc repeats (`rc-discover.ts`), once
   * here, so a restart finds a canvas it was only ever invited to.
   */
  async function rcRooms(ctx: Ctx, bound: Canvas | null, look: RcLook): Promise<Canvas[]> {
    const canvases = await ctx.client.listCanvases();
    const wanted = new Set((await readRcAgents(ctx.home)).map((row) => row.canvasId));
    if (bound) wanted.add(bound.id);
    const rooms: Canvas[] = [];
    for (const id of wanted) {
      const canvas = canvases.find((c) => c.id === id);
      if (canvas) rooms.push(canvas);
      else console.log(`rc: the records name ${id}, which this home no longer has — skipped`);
    }
    const found = await lookForInvites(ctx, canvases, look);
    for (const canvas of decide(found, new Set(rooms.map((c) => c.id)), bound?.id ?? null).open) rooms.push(canvas);
    return rooms;
  }

  /** What the looks keep between them (`survey` in `rc-discover.ts`). */
  interface RcLook {
    stamps: Map<string, string>;
    held: string;
  }

  /** One look at the home: which canvases have an agent this machine holds
   * standing on them, read only where something moved since the last. */
  async function lookForInvites(ctx: Ctx, canvases: Canvas[], look: RcLook) {
    const [bindings, rows] = await Promise.all([ctx.client.actorBindings().catch(() => []), readRcAgents(ctx.home)]);
    const held = heldAgents(bindings, rows, ctx.actor.id);
    return survey(canvases, held, look, async (id) => (await ctx.client.snapshot(id).catch(() => null))?.canvas.agents ?? null);
  }

  rcCommand
    .option("--all", "answer on every canvas this machine's enrolments name, not only this directory's — and, while running, any its agents are brought to")
    .option("--default-harness <name>", "the harness agents that named none run on — kept as config.json's defaultHarness")
    .option("--sandbox", "fence every adapter: its own directory, ~/.isocan, /tmp, this daemon and its harness's API")
    .option("--codex-sandbox", "opt in to Codex tool sandboxing; exact daemon host and configured domains, no escalation")
    .option("--unsandboxed", "run adapters with your own reach, overriding config.json's sandbox")
    .option("--announce", "also say in the Chat when an agent arrives, comes back or steps away (config.json's rcAnnounce: true, always)")
    .action(
    run(async (opts: { all?: boolean; defaultHarness?: string; sandbox?: boolean; unsandboxed?: boolean; codexSandbox?: boolean; announce?: boolean }, cmd: Command) => {
      const ctx = await ctxOf(cmd);
      /**
       * The user/agent divide, enforced (the naming door's residue, decided
       * 2026-08-30): an rc inside a harness session would block the tool call
       * until the harness kills it, while standing up a parent-of-agents no
       * person started. The divide lives in the vocabulary; this is the
       * vocabulary holding.
       */
      const sessions = await harnessSessions(ctx.home);
      if (sessions.length > 0) {
        throw new Error(
          "`isocan rc` is a person's verb, and this is a harness session — a bare rc here would block " +
            "this turn until the harness kills it. Your spelling of its verbs is `isocan agent`.",
        );
      }
      const look: RcLook = { stamps: new Map(), held: "" };
      const bound = opts.all ? await resolveCanvas(ctx).catch(() => null) : null;
      const rooms = opts.all ? await rcRooms(ctx, bound, look) : [await resolveCanvas(ctx)];
      if (rooms.length === 0) {
        throw new Error("`isocan rc --all` found no canvas to answer on — nothing is enrolled from this machine yet (`isocan rc add <name>` on a bound canvas)");
      }
      await settleDefaultHarness(ctx, rooms, opts.defaultHarness);
      // This badge's agents still claimed under the key their names derive
      // move to this machine's own keys (agent-key.ts) before any room claims
      // under them. Quiet when there is nothing to move.
      const moved = await moveToMachineKeys(ctx.client, ctx.home).catch((err: Error) => {
        console.log(`rc: could not move agents to this machine's own keys — ${err.message}`);
        return null;
      });
      if (moved) for (const line of keysMovedLines(moved)) console.log(`rc: ${line}`);
      /**
       * The fence, settled before anything parks — and refused here if it was
       * asked for and cannot be built, because a machine missing `bwrap`
       * discovered at the first summons is an agent already running unfenced.
       */
      const fence = await sandboxAsked(ctx.home, opts);
      const nativeCodex = await codexSandboxAsked(ctx.home, opts);
      if (fence && nativeCodex) throw new Error("Choose --sandbox or --codex-sandbox; nested fences are not supported");
      const sandboxScan = await scanSandbox(ctx.home);
      if (fence && !sandboxScan.can) throw new Error(noSandboxLine(sandboxScan));
      // Only when it holds: the start stays three lines otherwise (see
      // `sandboxLine`), and `isocan harness` is where "could this machine
      // fence?" is answered.
      if (fence) console.log(`rc: ${sandboxLine(sandboxScan)}`);
      const shared: RcShared = {
        rooms: rooms.length,
        sandbox: fence,
        codexSandbox: nativeCodex,
        state: rollMemory(ctx.home, mapState()),
        announce: opts.announce === true,
        upgrade: { upgrading: false, upgraded: null },
        standDowns: [],
      };
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.once(signal, () => {
          void Promise.all(shared.standDowns.map((down) => down())).finally(() =>
            process.exit(signal === "SIGINT" ? 130 : 143),
          );
        });
      }
      if (rooms.length > 1) console.log(`rc: answering on ${rooms.length} canvases — one process, one budget per agent`);
      // A room that fails ends the rc, as when every room was one `Promise.all`;
      // a room that is closed (below) just stops.
      let fail: (err: unknown) => void = () => {};
      const failed = new Promise<never>((_, reject) => {
        fail = reject;
      });
      const parked = new Map<string, () => Promise<void>>();
      const open = (p: Canvas) => {
        parked.set(p.id, async () => {});
        runRcRoom(ctx, p, shared, (close) => {
          if (parked.has(p.id)) parked.set(p.id, close);
        }).catch(fail);
      };
      for (const p of rooms) open(p);
      /**
       * **The rc hears invites** (pets phase 1). Only under `--all`: a plain
       * `rc` answers for one canvas, the directory's, and its room already
       * takes up whoever is brought there. Every `discoverEvery()` it looks
       * again; a canvas an agent it holds was brought to gets a room, said in
       * the words the start uses, and a room where nobody it holds stands any
       * more is closed — what a restart would do, since the room's own reap
       * took its rows. A look that fails is said and tried again next time.
       */
      if (opts.all) {
        void (async () => {
          for (;;) {
            await new Promise((resolve) => setTimeout(resolve, discoverEvery()));
            try {
              const found = await lookForInvites(ctx, await ctx.client.listCanvases(), look);
              const { open: opening, close } = decide(found, new Set(parked.keys()), bound?.id ?? null);
              for (const id of close) {
                const stop = parked.get(id);
                parked.delete(id);
                console.log(rcLine("", `no longer answering on "${found.get(id)!.canvas.title}" — nobody this machine holds stands there now`));
                await stop?.();
              }
              for (const p of opening) {
                shared.rooms += 1;
                open(p);
              }
            } catch (err) {
              console.log(rcLine("", `could not look for canvases to answer on — ${(err as Error).message} (trying again)`));
            }
          }
        })();
      }
      await failed;
    }),
  );

  /**
   * **What an unnamed harness means here, settled before anything parks**
   * (see `harnesses.ts`). The scan is narrated every start, in one line. A
   * decision is asked for only when one is NEEDED — an enrolled agent on one
   * of these canvases has no harness named — and only where somebody can
   * answer: a terminal asks; a launchd start refuses and names the flag,
   * because a guess in a log is the silent wrong harness with a different
   * face. `--harness` answers either way, and the answer is kept.
   */
  async function settleDefaultHarness(ctx: Ctx, rooms: Canvas[], flag: string | undefined): Promise<void> {
    let scan = await scanHarnesses(ctx.home);
    if (flag !== undefined) {
      const pick = scan.rows.find((r) => r.name === flag);
      if (!pick?.runnable) {
        const runnable = scan.rows.filter((r) => r.runnable).map((r) => r.name);
        throw new Error(
          `--default-harness ${flag}: ${pick ? "not runnable here" : "not a harness this machine knows"}` +
            (runnable.length > 0 ? ` — runnable: ${runnable.join(", ")}` : " — nothing is") +
            " (`isocan harness` lists them)",
        );
      }
      await setDefaultHarness(ctx.home, flag);
      scan = await scanHarnesses(ctx.home);
    }
    if (scan.default) {
      console.log(`rc: ${defaultLine(scan)}`);
      return;
    }
    // Nothing settled it. Is a decision needed — any agent here with no
    // harness named (a row saying null, or no row yet: the web's adds)?
    const rows = await readRcAgents(ctx.home);
    const unnamed: string[] = [];
    for (const p of rooms) {
      const roster = (await ctx.client.snapshot(p.id)).canvas.agents ?? {};
      for (const record of Object.values(roster)) {
        const row = rows.find((r) => r.canvasId === p.id && r.actorId === record.actor.id);
        if (!row || row.harness === null) unnamed.push(record.actor.name);
      }
    }
    if (unnamed.length === 0) {
      const runnable = scan.rows.filter((r) => r.runnable).length;
      if (runnable > 0) console.log(`rc: ${noNeedLine(scan)}`);
      else console.log(`rc: ${noDefaultLine(scan)}`);
      return;
    }
    const runnable = scan.rows.filter((r) => r.runnable).map((r) => r.name);
    const who = unnamed.length === 1 ? unnamed[0]! : `${unnamed.length} agents (${unnamed.join(", ")})`;
    if (runnable.length < 2 || !process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error(`${who} named no harness, and ${noDefaultLine(scan)}`);
    }
    console.log(`rc: ${who} named no harness, and ${runnable.length} are runnable here. Which should such agents run on?`);
    runnable.forEach((name, i) => console.log(`  ${i + 1}. ${name}`));
    const readline = await import("node:readline/promises");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      for (;;) {
        const answer = (await rl.question(`rc: harness [1-${runnable.length}]: `)).trim();
        const chosen = runnable[Number(answer) - 1] ?? runnable.find((n) => n === answer);
        if (chosen) {
          await setDefaultHarness(ctx.home, chosen);
          console.log(`rc: ${defaultLine(await scanHarnesses(ctx.home))}`);
          return;
        }
      }
    } finally {
      rl.close();
    }
  }

  /**
   * **One shape for every rc line** (#82). The log used to be prompts and raw
   * adapter lines side by side, every one prefixed `rc:` — a word that said
   * nothing, since nothing else writes to this terminal. Now: a clock, the
   * room when there is more than one, and `who · what` for anything an agent
   * did, so a turn's lines read as one story even when two agents interleave.
   */
  function rcLine(tag: string, text: string): string {
    return `${new Date().toTimeString().slice(0, 8)}  ${tag ? `${tag} ` : ""}${text}`;
  }

  /**
   * **The laptop's host of the room** (docs/projects/room/design.md). One
   * canvas's whole rc is `runRoom` in `@isocan/rc` now — holds, cursors,
   * dispatch, narration — and this builds what it runs over from `ctx`, sharing
   * with sibling rooms only what `RcShared` says. What stays here, by name: the
   * upgrade window, the sandbox fence, the harness scan, the session pointer
   * file loaned to the agent's own CLI, and the daemon restart. Never returns.
   */
  async function runRcRoom(
    ctx: Ctx,
    p: Canvas,
    shared: RcShared,
    opened?: (close: () => Promise<void>) => void,
  ): Promise<never> {
    const tag = shared.rooms > 1 ? `[${p.title}]` : "";
    const print = (line: string) => console.log(rcLine(tag, line));
    const rcCwd = process.cwd();
    /** The limits (on-demand phase 5): a ceiling on turns per agent per hour,
     * and a bound on agent-to-agent chains. `config.json`'s `rcLimits` hook
     * overrides either. */
    const limitsConfig = await readConfigFile<{
      rcLimits?: { turnsPerHour?: number; agentChain?: number };
      rcAnnounce?: boolean | string[];
    }>(ctx.home);
    const announce = announceRule(limitsConfig.rcAnnounce, shared.announce, p.id);
    const origin = (await ctx.homeOf(p.id).catch(() => null)) ?? ctx.client.base;

    /**
     * **The auto-upgrade window, restored** (the design's open question,
     * settled at on-demand phase 4's door): `considerUpgrade` lost its park when
     * summoned sessions stopped parking — but the rc IS the parked process
     * now, and its quiet laps are the idle point. Same machinery as `wait`'s:
     * concurrent, never blocking the poll. Considered as each lap's poll goes
     * out (`routes` below), and one upgrade per PROCESS, not per room: the
     * state is shared, so six rooms' quiet laps are one consideration.
     */
    const install = await whichInstall(path.resolve(myRoot()), ctx.home);
    const parkedOn = shaOfRoot(ctx.home, myRoot());
    const considerUpgrade = () => {
      const state = shared.upgrade;
      if (state.upgrading || state.upgraded) return;
      state.upgrading = true;
      void (async () => {
        const health = await ctx.client.healthz().catch(() => null);
        state.upgraded = await autoUpgrade({
          home: ctx.home,
          install,
          health,
          spec: INSTALL_SPEC,
          ...(parkedOn ? { protect: [parkedOn] } : {}),
        });
        if (state.upgraded) print(`${state.upgraded}`);
      })()
        .catch(() => {})
        .finally(() => {
          state.upgrading = false;
        });
    };
    /**
     * **The daemon restart.** The room retries a poll that lost its
     * connection; on this machine the daemon it lost is one we can start, so a
     * lap's poll that fails without an answer starts it — once at a time, in
     * the background, while the room says so and retries.
     */
    let restarting: Promise<void> | null = null;
    const restart = () => {
      restarting ??= ctx.client
        .ensureDaemon()
        .catch(() => {})
        .finally(() => {
          restarting = null;
        });
    };
    const routes = new Proxy(ctx.client, {
      get(target, prop) {
        if (prop === "watchLog") {
          return async (request: import("@isocan/core").WatchLogRequest, signal?: AbortSignal) => {
            if (request.cursors) considerUpgrade();
            try {
              return await target.watchLog(request, signal);
            } catch (err) {
              if (!(err instanceof ApiError) && !signal?.aborted) restart();
              throw err;
            }
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const room = runRoom({
      routes,
      canvas: p,
      owner: ctx.actor,
      origin,
      cwd: rcCwd,
      rows: fileRcRows(ctx.home),
      adapterFor: async (row) => {
        const spec = await adapterFor(ctx.home, row.harness, process.env, row.model);
        if (!spec) {
          throw new Error(
            row.harness === null
              ? `${row.name} named no harness, and ${noDefaultLine(await scanHarnesses(ctx.home))}`
              : `no ACP adapter for harness "${row.harness}" — config.json's acpAdapters hook declares one`,
          );
        }
        return { harness: spec.harness, open: (turn) => openAdapter(ctx, p, shared, spec, row, turn) };
      },
      enrol: async (ask) => {
        // A template ask (proposed: `templates`) prepares the agent's
        // directory first — a module loaded HERE answers to the id or the ask
        // is refused by name — and that directory is the cwd.
        const prepared = ask.template
          ? await prepareFromTemplate(ctx.home, p.id, ask.name, ask.template, ask.args ?? {})
          : null;
        // **A template ask for an agent already standing here, on this
        // machine, is a refresh** (critique phase 4): the directory was just
        // written afresh, so the row takes it and the template's budget, and
        // no op is sent — what `CliHost.enrol`'s `reuse` does. Only a template
        // ask: the web rings for a standing name only when a module said
        // `reuse`, and a bare add of a worn name still meets the claim's refusal.
        const standing = prepared
          ? Object.values((await ctx.client.snapshot(p.id)).canvas.agents ?? {}).find((a) => a.actor.name.toLowerCase() === ask.name.toLowerCase())
          : undefined;
        const row = standing ? (await readRcAgents(ctx.home)).find((r) => r.canvasId === p.id && r.actorId === standing.actor.id) : undefined;
        let actorId: string;
        if (prepared && standing && row) {
          await upsertRcAgent(ctx.home, { ...row, cwd: prepared.dir, ...(prepared.budget ? { budget: prepared.budget } : {}) });
          print(`${ask.name} stands here already — its directory is written afresh from ${ask.template}`);
          actorId = standing.actor.id;
        } else {
          actorId = (await mintAndEnrol(ctx, p.id, ask.name, { cwd: prepared?.dir ?? rcCwd, harness: prepared?.harness ?? null, say: print, ...(prepared?.budget ? { budget: prepared.budget } : {}) })).id;
        }
        // The face the template says it wears. This machine's badge holds the
        // agent's actor, which a browser's never does — so the colour is set
        // here or nowhere (`actor.setColor` repaints only actors a badge claims).
        if (prepared?.color) {
          await ctx.client.sendOp(null, ctx.actor, { type: "actor.setColor", actorId, color: prepared.color }).catch((err: unknown) => {
            print(`${ask.name}'s colour was not set — ${err instanceof Error ? err.message : String(err)}`);
          });
        }
      },
      agentKey: (name) => machineAgentKey(ctx.home, name),
      narrate: print,
      state: shared.state,
      ...(announce ? { announce } : {}),
      limits: {
        turnsPerHour: limitsConfig.rcLimits?.turnsPerHour ?? 12,
        agentChain: limitsConfig.rcLimits?.agentChain ?? 3,
      },
      clock: { now: () => Date.now() },
      sleep: (ms, signal) =>
        new Promise<void>((resolve) => {
          if (signal.aborted) return resolve();
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          };
          const timer = setTimeout(done, ms);
          signal.addEventListener("abort", done, { once: true });
        }),
    });
    const standDown = () => room.stop();
    shared.standDowns.push(standDown);
    // Closed by the host (pets phase 1): out of the Ctrl-C list, and stopped.
    opened?.(async () => {
      const at = shared.standDowns.indexOf(standDown);
      if (at >= 0) shared.standDowns.splice(at, 1);
      await room.stop();
    });
    await room.done;
    return new Promise<never>(() => {});
  }

  /**
   * **One turn's adapter, on this machine**: the session pointer loaned, the
   * fence applied, and the spawn — the laptop's half of `RoomHarness.open`.
   */
  async function openAdapter(
    ctx: Ctx,
    p: Canvas,
    shared: RcShared,
    spec: AdapterSpec,
    row: RcAgentRow,
    turn: RoomTurn,
  ): Promise<RoomAdapter> {
    const actorId = row.actorId;
    const reclaimLoan = async () => {
      const left = await readSessionFile(ctx.home, actorId);
      if (left && left.canvasId === p.id) {
        if (turn.face && left.sessionId !== turn.face) {
          await ctx.client.endSession(p.id, left.sessionId).catch(() => {});
        }
        await writeSessionFile(ctx.home, actorId, null).catch(() => {});
      }
    };
    if (turn.face) {
      // The face's id goes into the actor's session pointer file — the
      // loan that makes the agent's OWN CLI commands presence-visible
      // inside the turn: `narrate` finds a session and speaks, and every
      // op carries a clientId, so the cursor traces the real work. This
      // is the same wiring `session start` does for a direct agent; a
      // summoned one just has it done for it. Taken back in `close` below:
      // a dangling pointer would have the actor's NEXT direct command
      // revive a face nobody ended.
      const before = await readSessionFile(ctx.home, actorId);
      if (before && !(before.canvasId === p.id && before.sessionId === turn.face)) {
        await ctx.client.endSession(before.canvasId, before.sessionId).catch(() => {});
      }
      await writeSessionFile(ctx.home, actorId, {
        canvasId: p.id,
        sessionId: turn.face,
        ...(turn.threadId ? { onThread: turn.threadId, onThreadAt: new Date().toISOString() } : {}),
      }).catch(() => {});
    }
    let agent: AcpAgentProcess;
    try {
      // The fence, if the rc was started with one (`sandbox.ts`). The start
      // was already refused if it could not be built here, so this cannot
      // fail for want of `bwrap` at the doorbell.
      const fence = await fenceSpec(ctx, spec, row, shared.sandbox, shared.codexSandbox);
      turn.narrate(`${spec.harness}${fenceNote(fence)}`);
      agent = await AcpAgentProcess.spawn(fence.spec, {
        cwd: row.cwd,
        env: adapterEnv(p.id, agentSessionOf(await machineAgentKey(ctx.home, row.name)), { pass: await passedEnv(ctx.home), keys: await storedAgentKeys(ctx.home) }),
        narrate: turn.narrate,
      });
    } catch (err) {
      await reclaimLoan();
      throw err;
    }
    return {
      ensureSession: (cwd, stored) => agent.ensureSession(cwd, stored),
      prompt: (sessionId, text, onEvent) => agent.prompt(sessionId, text, onEvent),
      cancel: (sessionId) => agent.cancel(sessionId),
      close: async () => {
        agent.close();
        // The loan comes back: whatever session the pointer names on this
        // canvas ends with the turn (the CLI inside may have revived an
        // expired face under a NEW id — end that one too, not just ours),
        // and the pointer itself is removed so nothing dangles.
        await reclaimLoan();
      },
    };
  }
}
