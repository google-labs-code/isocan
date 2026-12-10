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
import type { Ctx } from "./ctx.js";
import { type CanvasCopyPort, type CopyCanvasRequest, type CopyCanvasResult } from "./canvas-copy.js";
/** Node transport adapter for `copyCanvas`, sharing the browser's portable workflow. */
export declare function nodeCanvasCopyPort(ctx: Ctx, options?: {
    clientId?: string;
}): CanvasCopyPort;
/** Copy a canvas using a Node `Ctx` (CLI and `@isocan/api` callers). */
export declare function copyCanvasWithCtx(ctx: Ctx, request: Omit<CopyCanvasRequest, "actor"> & {
    actor?: CopyCanvasRequest["actor"];
}): Promise<CopyCanvasResult>;
