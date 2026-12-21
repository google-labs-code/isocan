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

import { waitForFeedback, type DaemonRoutes } from "@isocan/api";
import {
  ApiError,
  INSTRUCTIONS_PEOPLE_ONLY,
  buildContextGraph,
  computeSuggestedFreeRegions,
  createContextTurnDeduplicator,
  describeFailure,
  fallbackAutoTitleFromPrompt,
  groupDescendants,
  instructionsItem,
  isAgentStation,
  isGroupItem,
  isInstructionsItem,
  isTheme,
  isUntitledCanvasTitle,
  mainThread,
  makeCommentReceipt,
  modelFor,
  newCommentId,
  newItemId,
  newVersionId,
  noThemePatch,
  normalizeHandle,
  readStationMeta,
  renderContextGraph,
  stationProperties,
  stationTitle,
  summarizeOp,
  themePatch,
  titleSlug,
  type Actor,
  type CanvasContents,
  type CommentReceipt,
  type CommentThread,
  type ContextGraph,
  type ContextTurnDeduplicator,
  type ContextTurnDelta,
  type Item,
  type MetaPatch,
  type Operation,
  type PresenceSession,
  type ResolvedModel,
  type UserModelSettings,
} from "@isocan/core";
import { canAttachChatSearchGrounding } from "@isocan/core/careful";
import {
  HOUSE_HANDLE,
  HOUSE_ROLE,
  encodeHouseMeta,
  instantAck,
  type HouseCommentMeta,
  type HousePlanStepState,
} from "@isocan/core/house-agent";

/** One step in a model-proposed plan. */
export interface HouseModelPlanStep {
  id: string;
  label: string;
  state?: HousePlanStepState | undefined;
}

/** One canvas mutation requested by a {@link HouseModelAdapter}. */
export interface HouseModelOpRequest {
  kind:
    | "item.add"
    | "item.update"
    | "item.move"
    | "item.resize"
    | "item.delete"
    | "project.update"
    | "text";
  itemId?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  theme?: string | null | undefined;
  text?: string | undefined;
  x?: number | undefined;
  y?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  expectVersionId?: string | undefined;
}

/** Structured response returned by a {@link HouseModelAdapter}. */
export interface HouseModelResponse {
  reply: string;
  thoughtTrace?: string[] | undefined;
  plan?: { title: string; steps: HouseModelPlanStep[] } | undefined;
  ops?: HouseModelOpRequest[] | undefined;
}

/** Injectable model backend so tests can run deterministically without network. */
export interface HouseModelAdapter {
  generate(input: {
    prompt: string;
    graph: ContextGraph;
    model: ResolvedModel;
    contextDelta?: ContextTurnDelta | undefined;
    /** Opt-in Google Search grounding alongside tools (ADR 0371 G1; suppressed in Careful Mode). */
    searchGrounding?: boolean | undefined;
    /** When true, suppresses chat `google_search` grounding (OS1 `8a07de32`). */
    carefulMode?: boolean | undefined;
    signal?: AbortSignal | undefined;
  }): Promise<HouseModelResponse>;
}

/** Options for constructing a {@link HouseAgent}. */
export interface HouseAgentOptions {
  client: DaemonRoutes;
  canvasId: string;
  actor: Actor;
  modelAdapter?: HouseModelAdapter | undefined;
  env?: Record<string, string | undefined> | undefined;
  /** Optional per-account model preferences mirrored at `/api/me/model-settings` (OS1 ADR 0329). */
  userSettings?: UserModelSettings | null | undefined;
  /**
   * Place a `@house` station card on the canvas when claiming the role.
   * Defaults to `false` (OS1 decision 9 / `809be15e` + ADR 0334) so canvases
   * stay focused on deliverables; call `openStationOnCanvas()` on demand or
   * pass `stationOnCanvas: true` (`isocan house --station`) to opt in.
   */
  stationOnCanvas?: boolean | undefined;
  waitTimeoutMs?: number | undefined;
  /** Optional pre-turn Google Workspace freshness hook (OS1 ADR 0364 D11). */
  refreshWorkspaceDocs?:
    | ((input: {
        canvasId: string;
        items: readonly Item[];
        prompt: string;
        signal?: AbortSignal | undefined;
      }) => Promise<boolean | number | void>)
    | undefined;
  onLog?: ((message: string) => void) | undefined;
}

/** Result of one processed wake turn. */
export interface HouseAgentTurnResult {
  status: "completed" | "failed";
  threadId: string;
  ackCommentId: string;
  summary: string;
  receipts: CommentReceipt[];
}

/** Result of `HouseAgent.runOnce` or `HouseAgent.start`. */
export type HouseAgentRunResult =
  | { status: "yielded"; holderActorId: string; holderHandle: string }
  | { status: "timeout" }
  | { status: "cancelled" }
  | HouseAgentTurnResult;

/** Deterministic fake model adapter for tests and offline verification. */
export function createFakeModelAdapter(
  handler: (input: {
    prompt: string;
    graph: ContextGraph;
    model: ResolvedModel;
  }) => HouseModelResponse | Promise<HouseModelResponse>,
): HouseModelAdapter {
  return {
    async generate(input) {
      return await handler({
        prompt: input.prompt,
        graph: input.graph,
        model: input.model,
      });
    },
  };
}

class AdapterError extends Error {
  readonly kind?: string;
  readonly code?: string;
  readonly status?: number;
  readonly provider?: string;
  readonly model?: string;

  constructor(
    message: string,
    info: {
      kind?: string;
      code?: string;
      status?: number;
      provider?: string;
      model?: string;
    } = {},
  ) {
    super(message);
    this.name = "AdapterError";
    if (info.kind) this.kind = info.kind;
    if (info.code) this.code = info.code;
    if (info.status !== undefined) this.status = info.status;
    if (info.provider) this.provider = info.provider;
    if (info.model) this.model = info.model;
  }
}

function resolveApiKey(
  provider: ResolvedModel["provider"],
  env: Record<string, string | undefined>,
): string | undefined {
  if (provider === "gemini") return env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  if (provider === "anthropic") return env.ANTHROPIC_API_KEY || env.ISOCAN_TEXT_API_KEY;
  if (provider === "openai") return env.OPENAI_API_KEY || env.ISOCAN_TEXT_API_KEY;
  return undefined;
}

function parseModelJson(raw: string): HouseModelResponse {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && typeof parsed.reply === "string") {
      return {
        reply: parsed.reply,
        ...(Array.isArray(parsed.thoughtTrace)
          ? { thoughtTrace: parsed.thoughtTrace.filter((s): s is string => typeof s === "string") }
          : {}),
        ...(parsed.plan && typeof parsed.plan === "object"
          ? { plan: parsed.plan as HouseModelResponse["plan"] }
          : {}),
        ...(Array.isArray(parsed.ops)
          ? { ops: parsed.ops as HouseModelOpRequest[] }
          : {}),
      };
    }
  } catch {
    // Fall back to plain prose reply when the model did not emit JSON.
  }
  return { reply: trimmed || "Done." };
}

/**
 * Default {@link HouseModelAdapter} backed by `modelFor("chat")` and `fetch`
 * over Gemini, Anthropic, or OpenAI.
 */
export function createDefaultModelAdapter(
  env: Record<string, string | undefined> = process.env,
): HouseModelAdapter {
  return {
    async generate({ prompt, graph, model, contextDelta, searchGrounding, carefulMode, signal }) {
      const apiKey = resolveApiKey(model.provider, env);
      if (!apiKey) {
        throw new AdapterError(
          `No API key configured for ${model.provider} (${model.id}).`,
          { kind: "missing-key", code: "missing-key", provider: model.provider, model: model.id },
        );
      }

      const systemPrompt =
        "You are @house, the helpful canvas collaborator. Follow `instructions` when present and never edit INSTRUCTIONS.md directly (suggest wording in your reply instead). Respond ONLY with a JSON object " +
        'matching {"reply": string, "thoughtTrace": string[], "plan": {"title": string, "steps": [{"id": string, "label": string, "state": "done"}]}, "ops": [{"kind": "item.add"|"item.update"|"item.move"|"item.resize"|"item.delete"|"project.update"|"text", "itemId"?: string, "title"?: string, "description"?: string, "theme"?: string|null, "text"?: string, "x"?: number, "y"?: number, "width"?: number, "height"?: number}]}.';
      const designItem = graph.items.find((i) => i.title === "DESIGN.md");
      const userContent = JSON.stringify(
        contextDelta?.omitted
          ? {
              prompt,
              canvasTitle: graph.canvas.title,
              contextUnchangedDigest: contextDelta.digest,
            }
          : {
              prompt,
              canvasTitle: graph.canvas.title,
              ...(graph.instructions ? { instructions: graph.instructions } : {}),
              ...(designItem ? { designSystemItemId: designItem.id } : {}),
              items: graph.items.slice(0, 40),
              suggestedFreeRegions: graph.suggestedFreeRegions,
            },
      );

      if (model.provider === "gemini") {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const attachSearch =
          searchGrounding === true &&
          canAttachChatSearchGrounding({ modelId: model.id, enabled: true, carefulMode });
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userContent }] }],
            ...(attachSearch ? { tools: [{ google_search: {} }] } : {}),
            generationConfig: { responseMimeType: "application/json" },
          }),
          ...(signal ? { signal } : {}),
        });
        const data = (await res.json().catch(() => null)) as any;
        if (!res.ok) {
          throw new AdapterError(data?.error?.message ?? `Gemini HTTP ${res.status}`, {
            status: res.status,
            provider: "gemini",
            model: model.id,
          });
        }
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        return parseModelJson(String(text));
      }

      if (model.provider === "anthropic") {
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: model.id,
            max_tokens: 1024,
            system: systemPrompt,
            messages: [{ role: "user", content: userContent }],
          }),
          ...(signal ? { signal } : {}),
        });
        const data = (await res.json().catch(() => null)) as any;
        if (!res.ok) {
          throw new AdapterError(data?.error?.message ?? `Anthropic HTTP ${res.status}`, {
            status: res.status,
            provider: "anthropic",
            model: model.id,
          });
        }
        const text = data?.content?.[0]?.text ?? "";
        return parseModelJson(String(text));
      }

      if (model.provider === "openai") {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model.id,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userContent },
            ],
            response_format: { type: "json_object" },
          }),
          ...(signal ? { signal } : {}),
        });
        const data = (await res.json().catch(() => null)) as any;
        if (!res.ok) {
          throw new AdapterError(data?.error?.message ?? `OpenAI HTTP ${res.status}`, {
            status: res.status,
            provider: "openai",
            model: model.id,
          });
        }
        const text = data?.choices?.[0]?.message?.content ?? "";
        return parseModelJson(String(text));
      }

      throw new AdapterError(`Unsupported provider "${model.provider}" for chat role.`, {
        kind: "validation",
        provider: model.provider,
        model: model.id,
      });
    },
  };
}

function isHouseSession(session: PresenceSession): boolean {
  if (normalizeHandle(session.handle ?? "") === HOUSE_HANDLE) return true;
  return normalizeHandle(session.actor.name) === HOUSE_HANDLE;
}

function findPendingThread(
  canvas: CanvasContents,
  selfActorId: string,
): { thread: CommentThread; prompt: string } | null {
  const main = mainThread(canvas);
  if (main && main.comments.length > 0) {
    const last = main.comments[main.comments.length - 1]!;
    if (last.author.id !== selfActorId && !last.record) {
      return { thread: main, prompt: last.body };
    }
  }
  for (const thread of Object.values(canvas.threads)) {
    if (thread.comments.length === 0) continue;
    const last = thread.comments[thread.comments.length - 1]!;
    if (last.author.id === selfActorId || last.record) continue;
    if (last.mentions?.includes(selfActorId) || /@house\b/i.test(last.body)) {
      return { thread, prompt: last.body };
    }
  }
  return null;
}

/**
 * The canonical `@house` agent runner: behaves like an ordinary isocan agent
 * over `DaemonRoutes`, yields cleanly if a BYO agent already holds `@house`,
 * and follows the Open Stitch Phase 2A/2B work-visible & metadata contracts.
 */
export class HouseAgent {
  private readonly client: DaemonRoutes;
  private readonly canvasId: string;
  private readonly actor: Actor;
  private readonly modelAdapter: HouseModelAdapter;
  private readonly env: Record<string, string | undefined>;
  private readonly userSettings: UserModelSettings | null;
  private readonly stationOnCanvas: boolean;
  private readonly waitTimeoutMs: number;
  private readonly refreshWorkspaceDocs: HouseAgentOptions["refreshWorkspaceDocs"];
  private readonly onLog: (message: string) => void;
  private readonly contextDedup: ContextTurnDeduplicator = createContextTurnDeduplicator();
  private sessionId: string | null = null;
  private stopped = false;

  constructor(options: HouseAgentOptions) {
    this.client = options.client;
    this.canvasId = options.canvasId;
    this.actor = options.actor;
    this.env = options.env ?? process.env;
    this.userSettings = options.userSettings ?? null;
    this.stationOnCanvas = options.stationOnCanvas === true;
    this.modelAdapter = options.modelAdapter ?? createDefaultModelAdapter(this.env);
    this.waitTimeoutMs = options.waitTimeoutMs ?? 30_000;
    this.refreshWorkspaceDocs = options.refreshWorkspaceDocs;
    this.onLog = options.onLog ?? (() => {});
  }

  /**
   * Check live presence for `@house`: yield if another actor already holds
   * the role; otherwise open our presence session (and place a station card
   * on the canvas only when `stationOnCanvas` is explicitly opted in).
   */
  async claimOrYield(): Promise<
    | { claimed: true; sessionId: string }
    | { claimed: false; holderActorId: string; holderHandle: string }
  > {
    const sessions = await this.client.listSessions(this.canvasId);
    const holder = sessions.find(
      (s) => s.actor.id !== this.actor.id && isHouseSession(s),
    );
    if (holder) {
      const holderHandle = normalizeHandle(holder.handle ?? holder.actor.name) ?? HOUSE_HANDLE;
      this.onLog(`@house already held by ${holder.actor.name} (${holder.actor.id}); yielding.`);
      return {
        claimed: false,
        holderActorId: holder.actor.id,
        holderHandle,
      };
    }

    if (!this.sessionId) {
      const created = await this.client.createSession(
        this.canvasId,
        this.actor,
        `@${HOUSE_HANDLE} · ${HOUSE_ROLE}`,
        HOUSE_HANDLE,
        "cli",
        HOUSE_HANDLE,
      );
      this.sessionId = created.sessionId;
      await this.client.updateSession(this.canvasId, this.sessionId, {
        action: "idle",
        handle: HOUSE_HANDLE,
      });
    }

    if (this.stationOnCanvas) {
      await this.openStationOnCanvas();
    }
    return { claimed: true, sessionId: this.sessionId };
  }

  /**
   * On-demand station placement (OS1 `7c40ac36` `openHelperOnCanvas`): creates
   * the `@house` station card at a collision-free position once and returns the
   * existing item id on repeat calls without duplicating it.
   */
  async openStationOnCanvas(): Promise<{ itemId: string; created: boolean }> {
    const snap = await this.client.snapshot(this.canvasId);
    const existing = Object.values(snap.canvas.items).find(
      (item) => isAgentStation(item) && readStationMeta(item)?.handle === HOUSE_HANDLE,
    );
    if (existing) return { itemId: existing.id, created: false };

    const free = computeSuggestedFreeRegions(Object.values(snap.canvas.items), 320, 180)[0];
    const title = stationTitle(HOUSE_HANDLE, HOUSE_ROLE);
    const props = stationProperties({
      handle: HOUSE_HANDLE,
      role: HOUSE_ROLE,
      phase: "waiting",
      goal: "Ready for canvas requests",
    });
    const text = "Waiting for requests…";
    const bytes = new TextEncoder().encode(text);
    const uploaded = await this.client.uploadBlob(
      this.canvasId,
      bytes,
      "text/markdown",
      "house-station.md",
    );
    const itemId = newItemId();
    await this.client.sendOp(this.canvasId, this.actor, {
      type: "item.add",
      itemId,
      title,
      width: 320,
      height: 180,
      placement: { x: free?.x ?? 40, y: free?.y ?? 40 },
      properties: props,
      version: {
        id: newVersionId(),
        blobHash: uploaded.blobHash,
        mimeType: "text/markdown",
        filename: "house-station.md",
        size: uploaded.size,
      },
    });
    return { itemId, created: true };
  }

  /** Process one pending wake or wait for the next wake once. */
  async runOnce(signal?: AbortSignal): Promise<HouseAgentRunResult> {
    const claim = await this.claimOrYield();
    if (!claim.claimed) {
      return {
        status: "yielded",
        holderActorId: claim.holderActorId,
        holderHandle: claim.holderHandle,
      };
    }

    const snap = await this.client.snapshot(this.canvasId, signal);
    const pending = findPendingThread(snap.canvas, this.actor.id);
    if (pending) {
      return await this.processTurn(pending.thread.id, pending.prompt, signal);
    }

    const wake = await waitForFeedback(this.client, this.canvasId, this.actor, {
      since: snap.lastSeq,
      timeoutMs: this.waitTimeoutMs,
      ...(signal ? { signal } : {}),
    });

    if (wake.status === "cancelled") return { status: "cancelled" };
    if (wake.status === "timeout" || wake.entries.length === 0) return { status: "timeout" };

    const entry = wake.entries[wake.entries.length - 1]!;
    const op = entry.envelope.op;
    const threadId =
      op.type === "thread.create"
        ? op.threadId
        : op.type === "thread.reply"
          ? op.threadId
          : mainThread(snap.canvas)?.id;
    const prompt =
      op.type === "thread.create" || op.type === "thread.reply"
        ? op.comment.body
        : "Follow up on the latest canvas activity.";

    if (!threadId) return { status: "timeout" };
    return await this.processTurn(threadId, prompt, signal);
  }

  /** Run the continuous wake loop until `stop()` or `signal` aborts. */
  async start(signal?: AbortSignal): Promise<HouseAgentRunResult> {
    this.stopped = false;
    while (!this.stopped && !signal?.aborted) {
      const result = await this.runOnce(signal);
      if (result.status === "yielded" || result.status === "cancelled") {
        return result;
      }
    }
    return { status: "cancelled" };
  }

  /** End the presence session cleanly. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.sessionId) {
      const id = this.sessionId;
      this.sessionId = null;
      await this.client.endSession(this.canvasId, id).catch(() => {});
    }
  }

  /** Execute one full turn on `threadId` for `prompt`. */
  async processTurn(
    threadId: string,
    prompt: string,
    signal?: AbortSignal,
  ): Promise<HouseAgentTurnResult> {
    const ackText = instantAck(prompt);
    const ackCommentId = newCommentId();
    const initialMeta: HouseCommentMeta = {
      ack: ackText,
      goal: { state: "running", wave: 1 },
    };

    await this.client.sendOp(this.canvasId, this.actor, {
      type: "thread.reply",
      threadId,
      comment: {
        id: ackCommentId,
        body: encodeHouseMeta(ackText, initialMeta),
      },
    });

    const resolvedModel = modelFor("chat", { env: this.env, userSettings: this.userSettings });

    try {
      if (this.sessionId) {
        await this.client.updateSession(this.canvasId, this.sessionId, {
          action: "reading",
          status: "Reading context graph",
        });
      }

      let [snap, sessions, leasesRes] = await Promise.all([
        this.client.snapshot(this.canvasId, signal),
        this.client.listSessions(this.canvasId),
        this.client.leases(this.canvasId).catch(() => ({ leases: [] })),
      ]);

      // Pre-turn Workspace doc freshness check (OS1 ADR 0364 D11): refresh
      // stale Google Workspace docs before building the turn's context graph.
      if (this.refreshWorkspaceDocs) {
        const workspaceItems = Object.values(snap.canvas.items).filter((item) =>
          Boolean(item.properties?.["workspace.url"] && item.properties?.["workspace.docId"]),
        );
        if (workspaceItems.length > 0) {
          const refreshed = await this.refreshWorkspaceDocs({
            canvasId: this.canvasId,
            items: workspaceItems,
            prompt,
            ...(signal ? { signal } : {}),
          }).catch(() => false);
          if (refreshed === true || (typeof refreshed === "number" && refreshed > 0)) {
            snap = await this.client.snapshot(this.canvasId, signal);
          }
        }
      }

      // Auto-name "Untitled" canvases from the first user request (OS1 ADR 0333).
      if (isUntitledCanvasTitle(snap.project.title)) {
        const candidateTitle = fallbackAutoTitleFromPrompt(prompt);
        if (!isUntitledCanvasTitle(candidateTitle)) {
          await this.client
            .sendOp(this.canvasId, this.actor, {
              type: "project.update",
              patch: { title: candidateTitle },
            })
            .catch(() => {});
        }
      }

      let instructionsText: string | undefined;
      const inst = instructionsItem(snap.canvas);
      const instVer = inst?.versions.find((v) => v.id === inst.currentVersionId);
      if (inst && instVer && typeof this.client.downloadBlob === "function") {
        const bytes = await this.client
          .downloadBlob(this.canvasId, instVer.blobHash, signal)
          .catch(() => null);
        if (bytes) instructionsText = new TextDecoder().decode(bytes);
      }

      const graph = buildContextGraph(snap, {
        presence: sessions,
        leases: leasesRes.leases,
        mode: "full",
        ...(instructionsText !== undefined ? { instructionsText } : {}),
      });

      const dedupSessionKey = this.sessionId ?? this.actor.id;
      const contextDelta = this.contextDedup.prepare(
        dedupSessionKey,
        this.canvasId,
        renderContextGraph(graph),
      );

      const response = await this.modelAdapter.generate({
        prompt,
        graph,
        model: resolvedModel,
        contextDelta,
        signal,
      });

      this.contextDedup.commit(dedupSessionKey, this.canvasId, contextDelta.digest);

      const receipts: CommentReceipt[] = [];
      const opSummaries: string[] = [];

      if (response.ops && response.ops.length > 0) {
        if (this.sessionId) {
          await this.client.updateSession(this.canvasId, this.sessionId, {
            action: "writing",
            status: "Applying canvas changes",
          });
        }

        let currentCanvas = snap.canvas;
        for (const req of response.ops) {
          try {
            const applied = await this.applyModelOp(currentCanvas, req);
            if (applied) {
              opSummaries.push(applied.summary);
              if (applied.receipt) receipts.push(applied.receipt);
              const refreshed = await this.client.snapshot(this.canvasId, signal);
              currentCanvas = refreshed.canvas;
            }
          } catch (err) {
            if (err instanceof ApiError && err.code === INSTRUCTIONS_PEOPLE_ONLY) {
              opSummaries.push(
                "Skipped editing INSTRUCTIONS.md directly (people only — suggest changes in a comment instead).",
              );
              continue;
            }
            throw err;
          }
        }
      }

      if (this.sessionId) {
        await this.client.updateSession(this.canvasId, this.sessionId, {
          action: "done",
          status: "Completed turn",
        });
      }

      const summaryLines = [
        ...opSummaries,
        response.reply.trim(),
      ].filter(Boolean);
      const finalBody = summaryLines.join("\n\n") || "Done.";

      const finalMeta: HouseCommentMeta = {
        ack: ackText,
        ...(response.thoughtTrace?.length ? { thoughtTrace: response.thoughtTrace } : {}),
        ...(response.plan
          ? {
              plan: {
                title: response.plan.title,
                steps: response.plan.steps.map((s) => ({
                  id: s.id,
                  label: s.label,
                  state: s.state ?? "done",
                })),
              },
            }
          : {}),
        goal: { state: "done", wave: 1 },
      };

      await this.client.sendOp(this.canvasId, this.actor, {
        type: "comment.update",
        threadId,
        commentId: ackCommentId,
        body: encodeHouseMeta(finalBody, finalMeta),
      });

      for (const receipt of receipts) {
        await this.client.sendOp(this.canvasId, this.actor, {
          type: "thread.reply",
          threadId,
          comment: {
            id: newCommentId(),
            body: `Receipt for #${receipt.itemId}: ${receipt.summary}`,
            items: [receipt.itemId],
            receipt,
          },
        });
      }

      return {
        status: "completed",
        threadId,
        ackCommentId,
        summary: finalBody,
        receipts,
      };
    } catch (err) {
      const errObj = err as Partial<AdapterError> & { message?: string };
      const failure = describeFailure({
        kind: errObj.kind,
        code: errObj.code,
        status: errObj.status,
        message: err instanceof Error ? err.message : String(err),
        provider: errObj.provider ?? resolvedModel.provider,
        model: errObj.model ?? resolvedModel.id,
      });

      const failureBody = `${failure.headline}: ${failure.why}\n\nNext: ${failure.next}`;
      await this.client
        .sendOp(this.canvasId, this.actor, {
          type: "comment.update",
          threadId,
          commentId: ackCommentId,
          body: encodeHouseMeta(failureBody, {
            ack: ackText,
            goal: { state: "stalled" },
          }),
        })
        .catch(() => {});

      if (this.sessionId) {
        await this.client
          .updateSession(this.canvasId, this.sessionId, {
            action: "idle",
            status: failure.headline,
          })
          .catch(() => {});
      }

      return {
        status: "failed",
        threadId,
        ackCommentId,
        summary: failureBody,
        receipts: [],
      };
    }
  }

  private async applyModelOp(
    canvas: CanvasContents,
    req: HouseModelOpRequest,
  ): Promise<{ summary: string; receipt?: CommentReceipt } | null> {
    if (!req || typeof req !== "object") return null;
    const finite = (v: unknown): number | undefined =>
      typeof v === "number" && Number.isFinite(v) ? v : undefined;
    const str = (v: unknown): string | undefined =>
      typeof v === "string" ? v : undefined;

    const reqItemId = str(req.itemId);
    const reqTitle = str(req.title);
    const reqText = str(req.text);
    const reqDescription = str(req.description);
    const reqExpect = str(req.expectVersionId);
    const reqX = finite(req.x);
    const reqY = finite(req.y);
    const reqWidth = finite(req.width);
    const reqHeight = finite(req.height);

    if (req.kind === "item.add" || (req.kind === "text" && !reqItemId)) {
      const itemId = newItemId();
      const versionId = newVersionId();
      const title = reqTitle?.trim() || "Note";
      const text = reqText ?? title;
      const width = Math.max(40, reqWidth ?? 280);
      const height = Math.max(40, reqHeight ?? 160);
      const free = computeSuggestedFreeRegions(Object.values(canvas.items), width, height)[0];
      const filename = `${titleSlug(title, { ascii: true }) || "note"}.md`;
      const uploaded = await this.client.uploadBlob(
        this.canvasId,
        new TextEncoder().encode(text),
        "text/markdown",
        filename,
      );
      const op: Operation = {
        type: "item.add",
        itemId,
        title,
        width,
        height,
        placement: { x: reqX ?? free?.x ?? 80, y: reqY ?? free?.y ?? 80 },
        version: {
          id: versionId,
          blobHash: uploaded.blobHash,
          mimeType: "text/markdown",
          filename,
          size: uploaded.size,
        },
      };
      await this.client.sendOp(this.canvasId, this.actor, op);
      const summary = summarizeOp(op, { canvas, itemTitle: title });
      const receipt = makeCommentReceipt(
        {
          id: itemId,
          title,
          currentVersionId: versionId,
          versions: [
            {
              id: versionId,
              blobHash: uploaded.blobHash,
              mimeType: "text/markdown",
              filename,
              size: uploaded.size,
              createdAt: new Date().toISOString(),
              createdBy: this.actor,
            },
          ],
        },
        summary,
      );
      return { summary, receipt };
    }

    if ((req.kind === "item.update" || req.kind === "text") && reqItemId) {
      const existing = Object.hasOwn(canvas.items, reqItemId) ? canvas.items[reqItemId] : undefined;
      if (!existing) return null;
      if (isInstructionsItem(existing)) {
        return {
          summary:
            "Skipped editing INSTRUCTIONS.md directly (people only — suggest changes in a comment instead).",
        };
      }
      const expectVersionId = reqExpect ?? existing.currentVersionId;
      if (reqText !== undefined) {
        const versionId = newVersionId();
        const currentVer = existing.versions.find((v) => v.id === existing.currentVersionId);
        const filename = currentVer?.filename || "note.md";
        const uploaded = await this.client.uploadBlob(
          this.canvasId,
          new TextEncoder().encode(reqText),
          "text/markdown",
          filename,
        );
        const op: Operation = {
          type: "item.edit",
          itemId: existing.id,
          expectedVersionId: expectVersionId,
          patch: reqTitle ? { title: reqTitle } : {},
          version: {
            id: versionId,
            blobHash: uploaded.blobHash,
            mimeType: "text/markdown",
            filename,
            size: uploaded.size,
          },
        };
        await this.client.sendOp(this.canvasId, this.actor, op);
        const summary = summarizeOp(op, { canvas, itemTitle: reqTitle ?? existing.title });
        const receipt = makeCommentReceipt(
          {
            id: existing.id,
            title: reqTitle ?? existing.title,
            currentVersionId: versionId,
            versions: [
              ...existing.versions,
              {
                id: versionId,
                blobHash: uploaded.blobHash,
                mimeType: "text/markdown",
                filename,
                size: uploaded.size,
                createdAt: new Date().toISOString(),
                createdBy: this.actor,
              },
            ],
          },
          summary,
          existing.currentVersionId,
        );
        return { summary, receipt };
      }

      if (reqTitle) {
        const op: Operation = {
          type: "item.update",
          itemId: existing.id,
          patch: { title: reqTitle },
          expect: { versionId: expectVersionId },
        };
        await this.client.sendOp(this.canvasId, this.actor, op);
        const summary = summarizeOp(op, { canvas });
        return { summary };
      }
    }

    if (req.kind === "item.move" && reqItemId) {
      const existing = Object.hasOwn(canvas.items, reqItemId) ? canvas.items[reqItemId] : undefined;
      if (!existing || (reqX === undefined && reqY === undefined)) return null;
      const op: Operation = {
        type: "item.move",
        itemId: existing.id,
        x: reqX ?? existing.x,
        y: reqY ?? existing.y,
        ...(reqExpect ? { expect: { versionId: reqExpect } } : {}),
      };
      await this.client.sendOp(this.canvasId, this.actor, op);
      return { summary: summarizeOp(op, { canvas }) };
    }

    if (req.kind === "item.resize" && reqItemId) {
      const existing = Object.hasOwn(canvas.items, reqItemId) ? canvas.items[reqItemId] : undefined;
      if (!existing || (reqWidth === undefined && reqHeight === undefined)) return null;
      const op: Operation = {
        type: "item.resize",
        itemId: existing.id,
        width: Math.max(40, reqWidth ?? existing.width),
        height: Math.max(40, reqHeight ?? existing.height),
        ...(reqExpect ? { expect: { versionId: reqExpect } } : {}),
      };
      await this.client.sendOp(this.canvasId, this.actor, op);
      return { summary: summarizeOp(op, { canvas }) };
    }

    if (req.kind === "item.delete" && reqItemId) {
      const existing = Object.hasOwn(canvas.items, reqItemId) ? canvas.items[reqItemId] : undefined;
      if (!existing) return null;
      const containsInstructions =
        isInstructionsItem(existing) ||
        (isGroupItem(existing) && groupDescendants(canvas, existing.id).some(isInstructionsItem));
      if (containsInstructions) {
        return {
          summary:
            "Skipped deleting INSTRUCTIONS.md (people only — suggest removal in a comment instead).",
        };
      }
      const op: Operation = {
        type: "item.delete",
        itemId: existing.id,
        ...(reqExpect ? { expect: { versionId: reqExpect } } : {}),
      };
      await this.client.sendOp(this.canvasId, this.actor, op);
      return { summary: summarizeOp(op, { canvas }) };
    }

    if (req.kind === "project.update") {
      let patch: MetaPatch = {};
      if (reqTitle !== undefined && reqTitle.trim()) patch = { ...patch, title: reqTitle.trim() };
      if (reqDescription !== undefined) patch = { ...patch, description: reqDescription };
      if (req.theme === null || (typeof req.theme === "string" && (req.theme === "" || req.theme === "none"))) {
        patch = { ...patch, ...noThemePatch() };
      } else if (typeof req.theme === "string" && isTheme(req.theme)) {
        patch = { ...patch, ...themePatch(req.theme) };
      }
      if (Object.keys(patch).length === 0) return null;
      const op: Operation = { type: "project.update", patch };
      await this.client.sendOp(this.canvasId, this.actor, op);
      return { summary: summarizeOp(op, { canvas }) };
    }

    return null;
  }
}
