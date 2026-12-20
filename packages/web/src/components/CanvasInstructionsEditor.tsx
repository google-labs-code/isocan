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

import { useEffect, useRef, useState } from "react";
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
let pendingOpenCanvasId: string | null = null;

/** Ask the inline `INSTRUCTIONS.md` editor in `ContextPanel` to open (used by `/instructions`). */
export function openInstructionsEditor(canvasId?: string): void {
  pendingOpenCanvasId = canvasId ?? "*";
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { canvasId: pendingOpenCanvasId } }));
  }
}

const STARTER = "## Goals\n\n## Visual style\n\n## Constraints\n";

function consumePendingOpen(canvasId: string): boolean {
  if (pendingOpenCanvasId === canvasId || pendingOpenCanvasId === "*") {
    pendingOpenCanvasId = null;
    return true;
  }
  return false;
}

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
  const currentVersionId = inst?.currentVersionId ?? null;
  const backingPath = inst ? fileOf(inst) : null;
  const editable = canEdit && !past;

  const [expanded, setExpanded] = useState(() => consumePendingOpen(canvasId));
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadedVersionId, setLoadedVersionId] = useState<string | null>(null);
  const [savedText, setSavedText] = useState("");
  const [draft, setDraft] = useState(() => (!inst && expanded ? STARTER : ""));
  const [userEdited, setUserEdited] = useState(false);
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [loading, setLoading] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeCanvasRef = useRef(canvasId);
  const mountedRef = useRef(true);
  const userEditedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    userEditedRef.current = userEdited;
  }, [userEdited]);

  // Defensive reset if a parent ever reuses this instance across canvases.
  useEffect(() => {
    if (activeCanvasRef.current === canvasId) return;
    activeCanvasRef.current = canvasId;
    const shouldOpen = consumePendingOpen(canvasId);
    setExpanded(shouldOpen);
    setLoadedKey(null);
    setLoadedVersionId(null);
    setSavedText("");
    setDraft(shouldOpen && !blobHash ? STARTER : "");
    setUserEdited(false);
    setRemoteChanged(false);
    setLoading(false);
    setError(null);
  }, [canvasId, blobHash]);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const target = (ev as CustomEvent<{ canvasId?: string }>).detail?.canvasId;
      if (target && target !== "*" && target !== canvasId) return;
      pendingOpenCanvasId = null;
      setExpanded(true);
      setError(null);
      if (!blobHash && !userEditedRef.current) setDraft(STARTER);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [canvasId, blobHash]);

  const fetchKey = blobHash ? `${canvasId}:${blobHash}:${currentVersionId ?? ""}` : null;
  useEffect(() => {
    if (!fetchKey || !blobHash) {
      setLoadedKey(null);
      setLoadedVersionId(null);
      setSavedText("");
      setRemoteChanged(false);
      setLoading(false);
      if (!userEditedRef.current) setDraft(expanded ? STARTER : "");
      return;
    }
    if (loadedKey === fetchKey) return;
    const controller = new AbortController();
    setLoading(true);
    void readBlobText(canvasId, blobHash, controller.signal)
      .then((text) => {
        if (controller.signal.aborted || !mountedRef.current || activeCanvasRef.current !== canvasId) return;
        setLoadedKey(fetchKey);
        setSavedText(text);
        setLoading(false);
        if (userEditedRef.current) {
          setRemoteChanged(true);
        } else {
          setLoadedVersionId(currentVersionId);
          setDraft(text);
          setRemoteChanged(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || !mountedRef.current || activeCanvasRef.current !== canvasId) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : "Could not load INSTRUCTIONS.md");
      });
    return () => controller.abort();
  }, [canvasId, blobHash, currentVersionId, fetchKey, loadedKey, expanded, retryTick]);

  if (!inst && !editable) return null;

  const headings = parseInstructionHeadings(savedText);
  const bytes = new TextEncoder().encode(draft).byteLength;
  const sizeRefusal = instructionsSizeRefusal(draft);
  const waitingForLoad = Boolean(inst && loadedVersionId === null);
  const dirty = inst ? draft !== savedText : draft.trim().length > 0;

  async function handleSave(): Promise<void> {
    if (!editable || saving || waitingForLoad) return;
    if (sizeRefusal) {
      setError(sizeRefusal);
      return;
    }
    const saveCanvasId = canvasId;
    setSaving(true);
    setError(null);
    try {
      const blob = new Blob([draft], { type: "text/markdown" });
      const uploaded = await uploadBlob(saveCanvasId, blob, INSTRUCTIONS_FILENAME);
      if (!mountedRef.current || activeCanvasRef.current !== saveCanvasId) return;
      const versionId = newVersionId();
      if (inst) {
        await sendEchoed(saveCanvasId, actor, {
          type: "item.edit",
          itemId: inst.id,
          expectedVersionId: loadedVersionId ?? inst.currentVersionId,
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
        await sendEchoed(saveCanvasId, actor, {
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
      if (!mountedRef.current || activeCanvasRef.current !== saveCanvasId) return;
      setSavedText(draft);
      setLoadedVersionId(versionId);
      setLoadedKey(`${saveCanvasId}:${uploaded.blobHash}:${versionId}`);
      setUserEdited(false);
      setRemoteChanged(false);
      setExpanded(false);
      flashNotice(inst ? "Saved INSTRUCTIONS.md" : "Added INSTRUCTIONS.md");
    } catch (err) {
      if (mountedRef.current && activeCanvasRef.current === saveCanvasId) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current && activeCanvasRef.current === saveCanvasId) {
        setSaving(false);
      }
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
              setUserEdited(false);
              setRemoteChanged(false);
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
          {remoteChanged && (
            <div className="ctx-instructions-error" role="status">
              INSTRUCTIONS.md changed elsewhere — Cancel to load the latest version.
            </div>
          )}
          <textarea
            className="ctx-instructions-area"
            value={loading && waitingForLoad ? "" : draft}
            readOnly={!editable || waitingForLoad}
            rows={9}
            aria-label="INSTRUCTIONS.md markdown"
            placeholder={loading && waitingForLoad ? "Loading INSTRUCTIONS.md…" : STARTER}
            onChange={(e) => {
              setDraft(e.target.value);
              setUserEdited(true);
              if (error) setError(null);
            }}
          />
          {error && (
            <div className="ctx-instructions-error" role="alert">
              {error}{" "}
              {waitingForLoad && !loading && (
                <button
                  type="button"
                  className="btn ctx-instructions-btn"
                  onClick={() => {
                    setError(null);
                    setRetryTick((n) => n + 1);
                  }}
                >
                  Retry
                </button>
              )}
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
                  setLoadedVersionId(loadedKey === fetchKey ? currentVersionId : null);
                  setUserEdited(false);
                  setRemoteChanged(false);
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
                  disabled={saving || waitingForLoad || !dirty || Boolean(sizeRefusal)}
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
