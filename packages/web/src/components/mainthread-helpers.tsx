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

import "./command-chip.css";
import { parseSlashCommand, type Comment } from "@isocan/core";
import { chatHiddenNow, openPanel } from "../lib/panels.ts";

/**
 * A message that asked for a known piece of work wears the command as a chip:
 * kept outside `MainThreadPanel.tsx` so lightweight surfaces like
 * `CommentPopovers` and `CommentToasts` do not pull the full chat panel chunk
 * onto the canvas while chat is closed.
 */
export function CommandChip({ body }: { body: string }) {
  const parsed = parseSlashCommand(body);
  if (!parsed) return null;
  return (
    <span className="command-chip" title={`Asks an agent to run /${parsed.name}`}>
      /{parsed.name}
    </span>
  );
}

/** The message without its command word — what they typed on top of it. */
export function withoutCommand(body: string): string {
  if (/^\/ask(?:\s|$)/.test(body)) return body; // Invalid legacy data remains readable text.
  const parsed = parseSlashCommand(body);
  return parsed ? body.slice(parsed.end).trimStart() : body;
}

/**
 * Is the last word in this thread yours, and unanswered? A `record` asked
 * nothing (a module act's account of what it made summons nobody), so it waits
 * on nobody either.
 */
export function awaitingReply(
  thread: { comments: { author: { id: string }; record?: Comment["record"] }[] },
  actorId: string,
): boolean {
  const last = thread.comments[thread.comments.length - 1];
  return last !== undefined && last.author.id === actorId && !last.record;
}

/** Open/close the main chat panel and remember the choice per canvas. */
export function openMainPanel(canvasId: string, open: boolean): void {
  if (open && chatHiddenNow()) return;
  openPanel(canvasId, open ? "main" : null);
}
