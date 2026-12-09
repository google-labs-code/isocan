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

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  BAD_SPACE,
  SPACE_NAME_TAKEN,
  SPACES_ROUTE,
  atLeast,
  isSpaceLive,
  newId,
  sameSpaceName,
  spaceNameRefusal,
  type Actor,
  type ActorJoins,
  type CreateSpaceRequest,
  type RenameSpaceRequest,
  type Space,
  type SpaceCanvasResponse,
  type SpaceResponse,
  type SpacesResponse,
  type SweepReport,
} from "@isocan/core";
import type { Desk } from "./desk.ts";
import { heldRungOnSpace } from "./grants.ts";
import type { HomeLinks } from "./home-links.ts";
import { refuseAmbiguousHome } from "./route-helpers.ts";

/** Collaborators handed in from `registerRoutes` for space lifecycle handlers. */
export interface SpaceCoreRouteScope {
  desk: Desk;
  homes?: HomeLinks;
  actorJoins: () => Promise<ActorJoins>;
  actingActor: (req: FastifyRequest, said: unknown) => Promise<string | undefined>;
  actorNamed: (actorId: string | undefined) => Promise<Actor | undefined>;
  refuseAgentOwner: (reply: FastifyReply, what: "group" | "space", actorId: string | undefined) => Promise<boolean>;
  spaceNotFound: (reply: FastifyReply, spaceId: string) => FastifyReply;
  ownedSpace: (
    req: FastifyRequest,
    reply: FastifyReply,
    spaceId: string,
    actorId: string | undefined,
  ) => Promise<{ space: Space } | { refused: FastifyReply }>;
  sweepSpaceCanvases: (canvasIds: string[]) => Promise<{ expelled: number; rerooted: number; reached: number } & Partial<SweepReport>>;
}

/** Register `GET`, `POST`, `PATCH`, and `DELETE` lifecycle routes on `/api/spaces`. */
export function registerSpaceCoreRoutes(app: FastifyInstance, scope: SpaceCoreRouteScope): void {
  const { desk, homes, actorJoins, actingActor, actorNamed, refuseAgentOwner, spaceNotFound, ownedSpace, sweepSpaceCanvases } = scope;

  /** The spaces this badge may see, each with its canvases — the canvas
   * list joins these to `GET /api/projects`, which does not change. */
  app.get(SPACES_ROUTE, async (req, reply) => {
    const stuck = refuseAmbiguousHome(reply, homes, "list spaces");
    if (stuck) return stuck;
    const rawActorId = (req.query as { actorId?: unknown }).actorId;
    const asActor = typeof rawActorId === "string" && rawActorId.trim() !== "" ? rawActorId.trim() : null;
    const home = homes?.homeScoped() ?? null;
    if (home) return home.spaces(asActor ?? undefined);
    const joined = await actorJoins();
    const spaces: Space[] = [];
    for (const space of await desk.spacesFor(req.badge!)) {
      const visible = await heldRungOnSpace(desk, space, req.badge!, null, joined);
      if (visible === null) continue;
      const capability = asActor ? await heldRungOnSpace(desk, space, req.badge!, asActor, joined) : visible;
      spaces.push(capability ? { ...space, capability } : space);
    }
    return { spaces } satisfies SpacesResponse;
  });

  /** Make one. Any person actor may; the creator is the floor, and a space with
   * no rows is visible to nobody else. Name is unique among the ones THIS actor owns. */
  app.post(SPACES_ROUTE, async (req, reply) => {
    const body = (req.body ?? {}) as Partial<CreateSpaceRequest>;
    const refusal = spaceNameRefusal(body.name);
    if (refusal) return reply.status(400).send({ error: refusal, code: BAD_SPACE });
    const name = body.name!.trim();
    const stuck = refuseAmbiguousHome(reply, homes, "make a space");
    if (stuck) return stuck;
    const actorId = await actingActor(req, body.actorId);
    if (await refuseAgentOwner(reply, "space", actorId)) return;
    const home = homes?.homeScoped() ?? null;
    if (home) return home.createSpace(name, await actorNamed(actorId));
    if (!actorId) {
      return reply.status(400).send({
        error:
          "a space needs a maker, and this badge did not say who — claim an actor first, or name " +
          "one of this badge's actors as `actorId`",
        code: BAD_SPACE,
      });
    }
    const mine = await desk.spacesCreatedBy(actorId);
    const taken = mine.find((space) => sameSpaceName(space.name, name));
    if (taken) {
      return reply.status(409).send({
        error: `you already have a space called ${taken.name} (${taken.id}) — names are unique among the spaces you own`,
        code: SPACE_NAME_TAKEN,
      });
    }
    const space: Space = {
      id: newId("spc"),
      name,
      createdBy: actorId,
      canvasIds: [],
      at: new Date().toISOString(),
    };
    await desk.putSpace(space);
    return { space } satisfies SpaceResponse;
  });

  /** Rename one. Owner-only and person-only; keeps id, grants, and canvasIds intact. */
  app.patch(`${SPACES_ROUTE}/:id`, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as Partial<RenameSpaceRequest>;
    const refusal = spaceNameRefusal(body.name);
    if (refusal) return reply.status(400).send({ error: refusal, code: BAD_SPACE });
    const name = body.name!.trim();
    const stuck = refuseAmbiguousHome(reply, homes, "rename a space");
    if (stuck) return stuck;
    const actorId = await actingActor(req, body.actorId);
    if (await refuseAgentOwner(reply, "space", actorId)) return;
    const home = homes?.homeScoped() ?? null;
    if (home) return home.renameSpace(id, name, await actorNamed(actorId));
    const owned = await ownedSpace(req, reply, id, actorId);
    if ("refused" in owned) return owned.refused;
    if (owned.space.name === name) return { space: owned.space } satisfies SpaceResponse;
    const ownerSpaces = await desk.spacesCreatedBy(owned.space.createdBy);
    const actorSpaces =
      actorId !== undefined && actorId !== owned.space.createdBy
        ? await desk.spacesCreatedBy(actorId)
        : [];
    const taken = [...ownerSpaces, ...actorSpaces].find(
      (space) => space.id !== owned.space.id && isSpaceLive(space) && sameSpaceName(space.name, name),
    );
    if (taken) {
      const canSee = (await heldRungOnSpace(desk, taken, req.badge!)) !== null;
      return reply.status(409).send({
        error: canSee
          ? `you already have a space called ${taken.name} (${taken.id}) — names are unique among the spaces you own`
          : "that name is already used by another space owned by this space's owner — names are unique among the spaces an owner holds",
        code: SPACE_NAME_TAKEN,
      });
    }
    const renamed: Space = { ...owned.space, name };
    await desk.putSpace(renamed);
    return { space: renamed } satisfies SpaceResponse;
  });

  /** Delete one: a tombstone. Every canvas stays where it was with its own rows,
   * and each is swept. Idempotent on already-deleted spaces for owners. */
  app.delete(`${SPACES_ROUTE}/:id`, async (req, reply) => {
    const { id } = req.params as { id: string };
    const query = req.query as { actorId?: unknown };
    const stuck = refuseAmbiguousHome(reply, homes, "delete a space");
    if (stuck) return stuck;
    const actorId = await actingActor(req, query.actorId);
    const home = homes?.homeScoped() ?? null;
    if (home) return home.deleteSpace(id, await actorNamed(actorId));
    const existing = await desk.space(id);
    if (!existing) return spaceNotFound(reply, id);
    if (!isSpaceLive(existing)) {
      const held = await heldRungOnSpace(desk, existing, req.badge!, actorId ?? null, await actorJoins());
      if (held === null || !atLeast(held, "own")) return spaceNotFound(reply, id);
      return { space: existing, swept: { expelled: 0, rerooted: 0 }, reached: 0 } satisfies SpaceCanvasResponse;
    }
    const owned = await ownedSpace(req, reply, id, actorId);
    if ("refused" in owned) return owned.refused;
    const gone: Space = { ...owned.space, deletedAt: new Date().toISOString() };
    await desk.putSpace(gone);
    const { expelled, rerooted, reached } = await sweepSpaceCanvases(gone.canvasIds);
    return { space: gone, swept: { expelled, rerooted }, reached } satisfies SpaceCanvasResponse;
  });
}
