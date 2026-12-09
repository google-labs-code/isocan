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
import type { FastifyInstance } from "fastify";
import { type CanvasContents, type CanvasThumbBlock } from "../../core/src/index.js";
import { type Engine } from "./engine.js";
import type { Store } from "./store.js";
/**
 * Build normalized 16:10 miniature preview blocks from canvas contents.
 * Uses plain min/max loops (no argument spreads), pre-filters oversized
 * canvases before sorting, computes group depth once per kept group, and caps
 * image `blobHash` entries to avoid triggering dozens of blob fetches per card.
 */
export declare function buildThumbBlocks(canvas: CanvasContents): CanvasThumbBlock[];
/**
 * Register `GET /api/projects/:id/thumb`, serving cached miniature preview
 * blocks from either an already-warm runtime or `store.readCanvasSnapshot`
 * without hydrating the canvas into `engine`'s in-memory runtime map.
 */
export declare function registerThumbRoutes(app: FastifyInstance, engine: Engine, store: Store): void;
