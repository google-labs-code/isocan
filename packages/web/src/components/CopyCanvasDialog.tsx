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

import "./copy-canvas-dialog.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { CopyCanvasProgress, CopyCanvasResult } from "@isocan/api/canvas-copy";
import {
  canvasPath,
  defaultCanvasCopyTitle,
  formatCanvasCopySummary,
  ownsSpace,
  type Actor,
  type Space,
} from "@isocan/core";
import { listSpaces } from "../lib/api-access.ts";
import { copyCanvasInBrowser } from "../lib/canvascopy.ts";
import { flashNotice } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { Modal } from "./Modal.tsx";

/** Identifies which canvas the Copy Canvas dialog will duplicate. */
export interface CopyCanvasTarget {
  canvasId: string;
  title: string;
  sourceSpaceId?: string | null;
}

function progressLabel(progress: CopyCanvasProgress | null): string | null {
  if (!progress) return null;
  switch (progress.phase) {
    case "checking":
      return "Checking access…";
    case "reading":
      return progress.total > 0
        ? `Reading files (${progress.done}/${progress.total})…`
        : "Reading canvas…";
    case "creating":
      return "Creating new canvas…";
    case "uploading":
      return progress.total > 0
        ? `Copying files (${progress.done}/${progress.total})…`
        : "Preparing canvas…";
    case "writing":
      return progress.total > 0 ? "Copying items…" : "Finishing copy…";
  }
}

/** Store-driven mount for `CopyCanvasDialog` inside a canvas view. */
export function CopyCanvasHost({ actor }: { actor: Actor }) {
  const target = useUiStore((s) => s.copyCanvasTarget);
  if (!target) return null;
  return (
    <CopyCanvasDialog
      key={target.canvasId}
      target={target}
      actor={actor}
      onClose={() => useUiStore.getState().setCopyCanvasTarget(null)}
    />
  );
}

/**
 * Ask for a new name (and optional destination workspace) and create a copy of
 * any canvas the caller can read, carrying over every accessible item.
 */
export function CopyCanvasDialog({
  target,
  actor,
  spaces: providedSpaces,
  onClose,
  onCopied,
}: {
  target: CopyCanvasTarget;
  actor: Actor;
  spaces?: Space[];
  onClose: () => void;
  onCopied?: (result: CopyCanvasResult) => void | Promise<void>;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [title, setTitle] = useState(() => defaultCanvasCopyTitle(target.title));
  const [fetchedSpaces, setFetchedSpaces] = useState<Space[]>([]);
  const [spaceId, setSpaceId] = useState<string>("");
  const [spaceChosen, setSpaceChosen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<CopyCanvasProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.focus();
    field.select();
  }, []);

  useEffect(() => {
    if (providedSpaces !== undefined) return;
    let live = true;
    const controller = new AbortController();
    void listSpaces(controller.signal).then(
      (res) => {
        if (live) setFetchedSpaces(res.spaces);
      },
      () => {},
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [providedSpaces]);

  const allSpaces = providedSpaces ?? fetchedSpaces;
  const ownedSpaces = useMemo(
    () => allSpaces.filter((space) => ownsSpace(space, actor.id) || space.capability === "own"),
    [allSpaces, actor.id],
  );

  // Default to the source canvas's workspace when the caller owns it.
  useEffect(() => {
    if (spaceChosen) return;
    const inferredSourceSpaceId =
      target.sourceSpaceId ??
      allSpaces.find((space) => space.canvasIds.includes(target.canvasId))?.id ??
      null;
    if (inferredSourceSpaceId && ownedSpaces.some((space) => space.id === inferredSourceSpaceId)) {
      setSpaceId(inferredSourceSpaceId);
    }
  }, [allSpaces, ownedSpaces, spaceChosen, target.canvasId, target.sourceSpaceId]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const handleClose = useCallback(() => {
    abortRef.current?.abort();
    onClose();
  }, [onClose]);

  const trimmed = title.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setProgress({ phase: "checking", done: 0, total: 1 });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await copyCanvasInBrowser({
        sourceCanvasId: target.canvasId,
        title: trimmed,
        actor,
        ...(spaceId ? { spaceId } : {}),
        signal: controller.signal,
        onProgress: setProgress,
      });
      abortRef.current = null;
      if (controller.signal.aborted) return;
      if (result.skipped.length > 0 || result.groundSkipped) {
        flashNotice(formatCanvasCopySummary(result), 6000);
      } else {
        flashNotice(formatCanvasCopySummary(result));
      }
      if (onCopied) {
        await onCopied(result);
      } else {
        onClose();
        navigate(canvasPath(result.canvasId));
      }
    } catch (err) {
      abortRef.current = null;
      if (controller.signal.aborted) return;
      setError(err instanceof Error && err.message ? err.message : "That canvas could not be copied.");
      setBusy(false);
      setProgress(null);
    }
  }

  const statusText = busy ? progressLabel(progress) : null;

  return (
    <Modal label="Copy canvas" title="Copy canvas" onClose={handleClose}>
      <form className="copy-canvas-form" onSubmit={submit}>
        <p className="copy-canvas-source">From “{target.title || "Untitled"}”</p>
        <label className="copy-canvas-field">
          <span>New canvas name</span>
          <input
            ref={inputRef}
            className="text-input"
            aria-label="New canvas name"
            placeholder="Canvas name"
            value={title}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {ownedSpaces.length > 0 && (
          <label className="copy-canvas-field">
            <span>Workspace</span>
            <select
              className="text-input"
              aria-label="Destination workspace"
              value={spaceId}
              disabled={busy}
              onChange={(e) => {
                setSpaceChosen(true);
                setSpaceId(e.target.value);
              }}
            >
              <option value="">Personal</option>
              {ownedSpaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="copy-canvas-note">
          Copies items, groups, and background you have access to. Comments, sharing, and personal links stay on the original.
        </p>
        {statusText && (
          <p className="copy-canvas-status" aria-live="polite">
            {statusText}
          </p>
        )}
        {error && (
          <p className="copy-canvas-error" role="alert">
            {error}
          </p>
        )}
        <div className="copy-canvas-actions">
          <button className="btn" type="button" onClick={handleClose}>
            Cancel
          </button>
          <button className="btn primary" type="submit" disabled={!trimmed || busy}>
            {busy ? "Copying…" : "Copy canvas"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
