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

import { useEffect, useState } from "react";
import {
  INSTRUCTIONS_FILENAME,
  INSTRUCTIONS_MAX_BYTES,
  INSTRUCTIONS_TITLE,
  fileOf,
  instructionsItem,
  instructionsProperties,
  instructionsSizeRefusal,
  newItemId,
  newVersionId,
  parseInstructionHeadings,
  type Actor,
  type CanvasContents,
} from "@isocan/core";
import { flashNotice, sendEchoed } from "../stores/canvasStore.ts";
import { readBlobText, uploadBlob } from "../lib/api.ts";

const OPEN_EVENT = "isocan:open-instructions";
let pendingOpen = false;

/** Ask the inline `INSTRUCTIONS.md` editor in `ContextPanel` to open (used by `/instructions`). */
export function openInstructionsEditor(): void {
  pendingOpen = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_EVENT));
  }
}

const STARTER = "## Goals\n\n## Visual style\n\n## Constraints\n";

/** Inline `INSTRUCTIONS.md` editor rendered at the top of `ContextPanel`. */
export function CanvasInstructionsEditor({
  canvasId,
  actor,
  canvas,
  canEdit,
  past,
}: {
  canvasId: string;
  actor: Actor;
  canvas: CanvasContents;
  canEdit: boolean;
  past: boolean;
}) {
  const inst = instructionsItem(canvas);
  const currentVer = inst?.versions.find((v) => v.id === inst.currentVersionId);
  const blobHash = currentVer?.blobHash ?? null;
  const backingPath = inst ? fileOf(inst) : null;
  const editable = canEdit && !past;

  const [expanded, setExpanded] = useState(() => {
    if (!pendingOpen) return false;
    pendingOpen = false;
    return true;
  });
  const [loadedHash, setLoadedHash] = useState<string | null>(null);
  const [savedText, setSavedText] = useState("");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onOpen = () => {
      pendingOpen = false;
      setExpanded(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!blobHash) {
      setLoadedHash(null);
      setSavedText("");
      if (!expanded) setDraft("");
      return;
    }
    if (loadedHash === blobHash) return;
    const controller = new AbortController();
    void readBlobText(canvasId, blobHash, controller.signal)
      .then((text) => {
        if (controller.signal.aborted) return;
        setLoadedHash(blobHash);
        setSavedText(text);
        setDraft(text);
      })
      .catch(() => {
        /* ignore transient fetch failures until retry */
      });
    return () => controller.abort();
  }, [canvasId, blobHash, loadedHash, expanded]);

  if (!inst && !editable) return null;

  const headings = parseInstructionHeadings(savedText);
  const bytes = new TextEncoder().encode(draft).byteLength;
  const sizeRefusal = instructionsSizeRefusal(draft);
  const dirty = inst ? draft !== savedText : draft.trim().length > 0;

  async function handleSave(): Promise<void> {
    if (!editable || saving) return;
    if (sizeRefusal) {
      setError(sizeRefusal);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const blob = new Blob([draft], { type: "text/markdown" });
      const uploaded = await uploadBlob(canvasId, blob, INSTRUCTIONS_FILENAME);
      const versionId = newVersionId();
      if (inst) {
        await sendEchoed(canvasId, actor, {
          type: "item.edit",
          itemId: inst.id,
          expectedVersionId: inst.currentVersionId,
          patch: {},
          version: {
            id: versionId,
            blobHash: uploaded.blobHash,
            mimeType: "text/markdown",
            filename: INSTRUCTIONS_FILENAME,
            size: uploaded.size,
          },
        });
      } else {
        await sendEchoed(canvasId, actor, {
          type: "item.add",
          itemId: newItemId(),
          title: INSTRUCTIONS_TITLE,
          width: 420,
          height: 320,
          // not chosen: server collision search resolves an open spot beside existing work.
          placement: { x: 80, y: 80 },
          properties: instructionsProperties(),
          version: {
            id: versionId,
            blobHash: uploaded.blobHash,
            mimeType: "text/markdown",
            filename: INSTRUCTIONS_FILENAME,
            size: uploaded.size,
          },
        });
      }
      setSavedText(draft);
      setLoadedHash(uploaded.blobHash);
      setExpanded(false);
      flashNotice(inst ? "Saved INSTRUCTIONS.md" : "Added INSTRUCTIONS.md");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="ctx-instructions" aria-label="Canvas instructions">
      <div className="ctx-instructions-head">
        <div className="ctx-instructions-title-wrap">
          <span className="ctx-name">Canvas instructions</span>
          {inst && (
            <span className="ctx-size">
              v{inst.versions.length}
              {headings.length > 0
                ? ` · ${headings.length} section${headings.length === 1 ? "" : "s"}`
                : ""}
            </span>
          )}
        </div>
        {!expanded && (
          <button
            type="button"
            className="btn ctx-instructions-btn"
            onClick={() => {
              setDraft(inst ? savedText : STARTER);
              setError(null);
              setExpanded(true);
            }}
          >
            {inst ? (editable ? "Edit" : "View") : "Add…"}
          </button>
        )}
      </div>
      {!expanded && (
        <div className="ctx-why">
          {inst
            ? backingPath
              ? `INSTRUCTIONS.md · linked to ${backingPath}`
              : "INSTRUCTIONS.md · plain-language guidance every agent reads first"
            : "Plain-language rules every agent reads first (tone, constraints, norms)."}
        </div>
      )}
      {expanded && (
        <div className="ctx-instructions-editor">
          {backingPath && (
            <div className="ctx-why">
              Linked to <code>{backingPath}</code> · sync via <code>isocan instructions sync</code>
            </div>
          )}
          <textarea
            className="ctx-instructions-area"
            value={draft}
            readOnly={!editable}
            rows={9}
            aria-label="INSTRUCTIONS.md markdown"
            placeholder={STARTER}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error) setError(null);
            }}
          />
          {error && (
            <div className="ctx-instructions-error" role="alert">
              {error}
            </div>
          )}
          <div className="ctx-instructions-foot">
            <span
              className={`ctx-instructions-bytes${sizeRefusal ? " over" : ""}`}
            >
              {bytes.toLocaleString()} / {INSTRUCTIONS_MAX_BYTES.toLocaleString()} B
            </span>
            <div className="ctx-instructions-actions">
              <button
                type="button"
                className="btn ctx-instructions-btn"
                disabled={saving}
                onClick={() => {
                  setDraft(savedText);
                  setError(null);
                  setExpanded(false);
                }}
              >
                {editable ? "Cancel" : "Close"}
              </button>
              {editable && (
                <button
                  type="button"
                  className="btn ctx-instructions-btn primary"
                  disabled={saving || !dirty || Boolean(sizeRefusal)}
                  onClick={() => void handleSave()}
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
