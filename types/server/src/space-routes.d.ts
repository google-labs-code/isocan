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
import { type Actor, type ActorJoins, type Space, type SweepReport } from "../../core/src/index.js";
import type { Desk } from "./desk.js";
import type { HomeLinks } from "./home-links.js";
/** Collaborators handed in from `registerRoutes` for space lifecycle handlers. */
export interface SpaceCoreRouteScope {
    desk: Desk;
    homes?: HomeLinks;
    actorJoins: () => Promise<ActorJoins>;
    actingActor: (req: FastifyRequest, said: unknown) => Promise<string | undefined>;
    actorNamed: (actorId: string | undefined) => Promise<Actor | undefined>;
    refuseAgentOwner: (reply: FastifyReply, what: "group" | "space", actorId: string | undefined) => Promise<boolean>;
    spaceNotFound: (reply: FastifyReply, spaceId: string) => FastifyReply;
    ownedSpace: (req: FastifyRequest, reply: FastifyReply, spaceId: string, actorId: string | undefined) => Promise<{
        space: Space;
    } | {
        refused: FastifyReply;
    }>;
    sweepSpaceCanvases: (canvasIds: string[]) => Promise<{
        expelled: number;
        rerooted: number;
        reached: number;
    } & Partial<SweepReport>>;
}
/** Register `GET`, `POST`, `PATCH`, and `DELETE` lifecycle routes on `/api/spaces`. */
export declare function registerSpaceCoreRoutes(app: FastifyInstance, scope: SpaceCoreRouteScope): void;
