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

import "./identity-menu.css";
import "./share-dialog.css";
import "./agent-invite-menu.css";
import { type ReactNode, Suspense, lazy, useEffect, useRef, useState } from "react";
import type { Actor, RowState } from "@isocan/core";
import { faceMark, roster, sameActor } from "@isocan/core";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useAnswerable, useRcPolicies } from "../lib/answerable.ts";
import { useActorColors } from "../lib/colors.ts";
import { faceMarkClass, faceMarkStyle } from "../lib/face.ts";
import { isHouseAgentSession } from "../lib/facepile.ts";
import { useActorMarks } from "../lib/marks.ts";
import { actorNameIn, useActorNames } from "../lib/names.ts";
import { embeddedNow, openPanel } from "../lib/panels.ts";
import { AddAgent } from "./AddAgent.tsx";
import { CloudAgentDialog } from "./CloudAgentDialog.tsx";
import { AgentsGlyph } from "./Glyphs.tsx";
import { TerminalDialog } from "./TerminalDialog.tsx";

const BenchJoin = lazy(() => import("./BenchJoin.tsx").then((m) => ({ default: m.BenchJoin })));
const YourBench = lazy(() => import("./YourBench.tsx").then((m) => ({ default: m.YourBench })));

type DialogMode = "menu" | "terminal" | "cloud" | "bench";

const STATE_LABEL: Record<Exclude<RowState, "away">, string> = {
  blocked: "needs you",
  working: "working",
  parked: "waiting",
  quiet: "quiet",
  here: "here",
  answerable: "standing by",
  enrolled: "offline",
};

/**
 * **Agents on this canvas** — opened directly from the facepile's adaptive
 * `+ Agent` / `+` slot (lazy-loaded on click so first paint pays nothing).
 *
 * Surfaces the existing canvas-scoped agent flows without burying them below
 * Rename / Switch / Settings in `IdentityMenu`, and honestly distinguishes a
 * host-framed pane (`?embed=1`, with its side conversation and `@house` relay)
 * from the standalone web site.
 */
export function AgentInviteMenu({
  actor,
  canvasId,
  onClose,
}: {
  actor: Actor;
  canvasId: string;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<DialogMode>("menu");
  const rootRef = useRef<HTMLDivElement>(null);
  const canvas = useCanvasStore((s) => s.canvas);
  const sessions = useCanvasStore((s) => s.sessions);
  const joined = useCanvasStore((s) => s.actorJoins);
  const answerable = useAnswerable(canvasId);
  const policies = useRcPolicies(canvasId);
  const colors = useActorColors();
  const marks = useActorMarks();
  const names = useActorNames();

  useEffect(() => {
    if (mode === "menu") rootRef.current?.focus();
  }, [mode]);

  if (mode === "terminal") {
    return <TerminalDialog actor={actor} canvasId={canvasId} onClose={onClose} />;
  }
  if (mode === "cloud") {
    return <CloudAgentDialog actor={actor} canvasId={canvasId} onClose={onClose} />;
  }
  if (mode === "bench") {
    return (
      <Suspense fallback={null}>
        <YourBench actor={actor} onClose={onClose} />
      </Suspense>
    );
  }

  const embedded = embeddedNow();
  const houseSession = sessions.find(isHouseAgentSession) ?? null;
  const rows = roster(sessions, canvas, Date.now(), answerable).filter(
    (row): row is typeof row & { state: Exclude<RowState, "away"> } =>
      row.state !== "away" &&
      !sameActor(joined, row.actorId, actor.id) &&
      (!houseSession || !sameActor(joined, row.actorId, houseSession.actor.id)),
  );
  const totalCount = rows.length + (houseSession ? 1 : 0);

  return (
    <div
      ref={rootRef}
      className="agent-invite-menu"
      role="dialog"
      aria-label="Agents on this canvas"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="agent-invite-head">
        <span>Agents</span>
        {totalCount > 0 && <span className="agent-invite-count">{totalCount}</span>}
      </div>

      {houseSession ? (
        <div className="agent-invite-banner" data-house-state="live">
          <span className="agent-invite-dot live" aria-hidden="true" />
          <span className="agent-invite-banner-words">
            <b>@house is ready</b>
            <span className="agent-invite-banner-note">
              {embedded ? "Connected via your host pane" : "Listening on this canvas"}
              {houseSession.harness ? ` · ${houseSession.harness}` : ""}
            </span>
          </span>
        </div>
      ) : embedded ? (
        <div className="agent-invite-banner" data-house-state="host">
          <span className="agent-invite-dot host" aria-hidden="true" />
          <span className="agent-invite-banner-words">
            <b>Host pane connected</b>
            <span className="agent-invite-banner-note">
              Your side conversation can already work here. Turn on @house in the pane header to
              route canvas prompts, or invite another agent below.
            </span>
          </span>
        </div>
      ) : null}

      {rows.length > 0 && (
        <div className="agent-invite-list" aria-label="Active and enrolled agents">
          {rows.map((row) => {
            const rowActor = { id: row.actorId, name: row.name };
            const label = actorNameIn(names, rowActor);
            const meta = [row.harness, STATE_LABEL[row.state]].filter(Boolean).join(" · ");
            const owner = policies[row.actorId]?.owner ?? canvas?.agents?.[row.actorId]?.writtenBy ?? null;
            return (
              <button
                key={row.actorId}
                type="button"
                className="agent-invite-row"
                title={`Inspect ${label} in the agents panel`}
                onClick={() => {
                  openPanel(canvasId, "agents");
                  onClose();
                }}
              >
                <span
                  className={faceMarkClass(marks, rowActor, undefined, true)}
                  style={faceMarkStyle(colors, rowActor, owner)}
                >
                  {faceMark(marks, rowActor, label)}
                </span>
                <span className="agent-invite-row-name">{label}</span>
                <span className="agent-invite-row-meta">{meta}</span>
              </button>
            );
          })}
        </div>
      )}

      {!houseSession && !embedded && rows.length === 0 && (
        <p className="agent-invite-empty">
          No agents on this canvas yet. Invite one from your machine, run one in the cloud, or add
          one from your bench.
        </p>
      )}

      <Suspense fallback={null}>
        <BenchJoin canvasId={canvasId} actor={actor} />
      </Suspense>
      <AddAgent canvasId={canvasId} actor={actor} />

      <div className="identity-menu-head">
        {totalCount > 0 || embedded ? "Invite another agent" : "Invite an agent"}
      </div>
      <div className="identity-actions">
        <InviteDoor
          icon={<MachineMark />}
          label="Bring your own agent…"
          note="Hand an agent on your machine a pass to this canvas."
          onClick={() => setMode("terminal")}
        />
        <InviteDoor
          icon={<CloudMark />}
          label="Run an agent in the cloud…"
          note="Start one that runs without your machine."
          onClick={() => setMode("cloud")}
        />
        <InviteDoor
          icon={<AgentsGlyph size={14} />}
          label="Your bench…"
          note="Agents you have, and which ones follow you."
          onClick={() => setMode("bench")}
        />
      </div>

      {totalCount > 0 && (
        <div className="agent-invite-foot">
          <button
            type="button"
            className="context-item agent-invite-tray-btn"
            onClick={() => {
              openPanel(canvasId, "agents");
              onClose();
            }}
          >
            <span>Open agents panel</span>
            <span className="menu-more" aria-hidden="true">
              ›
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

function InviteDoor({
  icon,
  label,
  note,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  note: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="context-item identity-action" onClick={onClick}>
      <span className="menu-icon">{icon}</span>
      <span className="identity-action-words">
        {label}
        <span className="share-link-note">{note}</span>
      </span>
      <span className="menu-more" aria-hidden="true">
        ›
      </span>
    </button>
  );
}

function Mark({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={14}
      height={14}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {children}
    </svg>
  );
}

const MachineMark = () => (
  <Mark>
    <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="1.4" />
    <path d="M4.6 6.2 6.8 8.2 4.6 10.2M8.6 10.2h2.8" />
  </Mark>
);

const CloudMark = () => (
  <Mark>
    <path d="M4.5 12.4h7a2.8 2.8 0 0 0 .3-5.6 3.9 3.9 0 0 0-7.5-.7 3.2 3.2 0 0 0 .2 6.3z" />
  </Mark>
);
